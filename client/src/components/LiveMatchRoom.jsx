import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

const BATTING_ACTIONS = [
  { id: 'defensive', label: 'Defensive' },
  { id: 'normal', label: 'Normal' },
  { id: 'aggressive', label: 'Aggressive' },
  { id: 'lofted', label: 'Lofted' },
  { id: 'sweep', label: 'Sweep' },
  { id: 'drive', label: 'Drive' },
];
const BOWLING_TYPES = ['fast', 'swing', 'spin'];
const BOWLING_LINES = ['outside_off', 'off_stump', 'middle_stump', 'leg_stump'];
const BOWLING_LENGTHS = ['yorker', 'good_length', 'short_ball', 'full_length'];

export default function LiveMatchRoom({ matchId, session, tick, onBack }) {
  const isAdmin = session?.role === 'admin';
  const [matchState, setMatchState] = useState(null);
  const [scorecard, setScorecard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [bowlType, setBowlType] = useState('fast');
  const [bowlLine, setBowlLine] = useState('outside_off');
  const [bowlLength, setBowlLength] = useState('good_length');
  const [activeTab, setActiveTab] = useState('live');
  const [autoplayActive, setAutoplayActive] = useState(false);

  const fetchState = useCallback(async () => {
    try {
      const [st, sc] = await Promise.all([
        api(`/matches/${matchId}/state`),
        api(`/matches/${matchId}/scorecard`),
      ]);
      setMatchState(st.engineState);
      setAutoplayActive(Boolean(st.autoplayActive || st.engineState?.autoplayActive));
      setScorecard(sc);
      if (st.engineState?.status === 'completed' || st.engineState?.status === 'admin_ended') {
        setActiveTab((prev) => (prev === 'live' ? 'scorecard' : prev));
      }
      setError('');
    } catch (e) {
      setError(e.message || 'Failed to load match state');
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    fetchState();
  }, [fetchState, tick]);

  const submitBatting = async (action) => {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api(`/matches/${matchId}/decision/batting`, {
        method: 'POST',
        body: { action },
      });
      setMatchState(res.engineState);
      if (res.resolved) {
        const sc = await api(`/matches/${matchId}/scorecard`);
        setScorecard(sc);
      }
    } catch (e) {
      setError(e.message || 'Failed to submit batting action');
      await fetchState();
    } finally {
      setSubmitting(false);
    }
  };

  const submitBowling = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api(`/matches/${matchId}/decision/bowling`, {
        method: 'POST',
        body: { type: bowlType, line: bowlLine, length: bowlLength },
      });
      setMatchState(res.engineState);
      if (res.resolved) {
        const sc = await api(`/matches/${matchId}/scorecard`);
        setScorecard(sc);
      }
    } catch (e) {
      setError(e.message || 'Failed to submit bowling plan');
      await fetchState();
    } finally {
      setSubmitting(false);
    }
  };

  const togglePause = async () => {
    if (!isAdmin || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const endpoint = matchState.status === 'paused' ? 'resume' : 'pause';
      const res = await api(`/matches/${matchId}/${endpoint}`, { method: 'POST' });
      setMatchState(res.engineState);
    } catch (e) {
      setError(e.message || 'Failed to update match status');
    } finally {
      setSubmitting(false);
    }
  };

  const startAutoplay = async () => {
    if (!isAdmin || submitting || autoplayActive) return;
    setSubmitting(true);
    setError('');
    try {
      await api(`/matches/${matchId}/autoplay`, { method: 'POST' });
      setAutoplayActive(true);
      await fetchState();
    } catch (e) {
      setError(e.message || 'Failed to start autoplay');
    } finally {
      setSubmitting(false);
    }
  };

  const endMatch = async () => {
    if (!isAdmin || submitting) return;
    if (!window.confirm('End this match now? This will stop play and cannot be undone.')) {
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await api(`/matches/${matchId}/end`, { method: 'POST' });
      setMatchState(res.engineState);
      setAutoplayActive(false);
      const sc = await api(`/matches/${matchId}/scorecard`);
      setScorecard(sc);
    } catch (e) {
      setError(e.message || 'Failed to end match');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectBatter = async (batterId) => {
    if (!isBattingRep || submitting || !batterId) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api(`/matches/${matchId}/batter`, {
        method: 'POST',
        body: { batterId },
      });
      setMatchState(res.engineState);
    } catch (e) {
      setError(e.message || 'Failed to select batter');
      await fetchState();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectBowler = async (bowlerId) => {
    if (!isBowlingRep || submitting || !bowlerId) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api(`/matches/${matchId}/bowler`, {
        method: 'POST',
        body: { bowlerId },
      });
      setMatchState(res.engineState);
    } catch (e) {
      setError(e.message || 'Failed to select bowler');
      await fetchState();
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="lmr-shell"><p className="lmr-muted">Loading Live Match Room...</p></div>;
  }

  if (!matchState) {
    return (
      <div className="lmr-shell">
        <button type="button" className="lmr-back-btn" onClick={onBack}>← Back to Matches</button>
        <p className="lmr-error">{error || 'Live match state not found.'}</p>
      </div>
    );
  }

  const innIdx = matchState.currentInnings - 1;
  const inn = matchState.innings[innIdx];
  const battingSide =
    matchState.currentInnings === 1 ? matchState.batFirst : matchState.batFirst === 'A' ? 'B' : 'A';
  const bowlingSide = battingSide === 'A' ? 'B' : 'A';
  const battingTeam = matchState.teams[battingSide];
  const bowlingTeam = matchState.teams[bowlingSide];

  const striker = inn.strikerId ? inn.batters[inn.strikerId] : null;
  const nonStriker = inn.nonStrikerId ? inn.batters[inn.nonStrikerId] : null;
  const bowler = inn.currentBowlerId ? inn.bowlers[inn.currentBowlerId] : null;

  const totalOvers = matchState.totalOvers || 20;
  const maxLegalBalls = totalOvers * 6;
  const maxBowlerBalls = Math.ceil(totalOvers / 5) * 6;
  const crr = inn.legalBalls > 0 ? ((inn.runs / inn.legalBalls) * 6).toFixed(2) : '0.00';
  const ballsRemaining = Math.max(0, maxLegalBalls - inn.legalBalls);
  const runsNeeded = matchState.target ? Math.max(0, matchState.target - inn.runs) : null;
  const rrr =
    matchState.currentInnings === 2 && ballsRemaining > 0 && runsNeeded !== null
      ? ((runsNeeded / ballsRemaining) * 6).toFixed(2)
      : '0.00';

  const lastSixLegal = inn.deliveries.filter((d) => d.legalBall).slice(-6);
  const availableBatters = Object.values(inn.batters).filter(
    (b) => !b.out && b.playerId !== inn.strikerId && b.playerId !== inn.nonStrikerId
  );
  const availableBowlers = Object.values(inn.bowlers).filter(
    (b) => b.playerId !== inn.lastBowlerId && b.legalBalls < maxBowlerBalls
  );

  const isBattingRep = session?.role === 'team' && String(session?.team) === String(battingTeam.id);
  const isBowlingRep = session?.role === 'team' && String(session?.team) === String(bowlingTeam.id);
  const pending = matchState.pendingDelivery;
  const controlsLocked =
    submitting || matchState.status !== 'live' || inn.needsBatter || inn.needsBowler;

  return (
    <div className="lmr-shell">
      <div className="lmr-topbar">
        <button type="button" className="lmr-back-btn" onClick={onBack}>
          ← Back to Matches
        </button>
        <div className="lmr-tabs">
          <button
            type="button"
            className={`lmr-tab ${activeTab === 'live' ? 'active' : ''}`}
            onClick={() => setActiveTab('live')}
          >
            Live Room
          </button>
          <button
            type="button"
            className={`lmr-tab ${activeTab === 'scorecard' ? 'active' : ''}`}
            onClick={() => setActiveTab('scorecard')}
          >
            Scorecard
          </button>
        </div>
      </div>

      {/* A. Match Header */}
      <header className="lmr-header">
        <div>
          <span className="lmr-badge">{totalOvers} OVERS • INNINGS {matchState.currentInnings}</span>
          <h2>
            {battingTeam.name} ({battingTeam.shortName}) vs {bowlingTeam.name} ({bowlingTeam.shortName})
          </h2>
          {matchState.summary && <p className="lmr-result">{matchState.summary}</p>}
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          {isAdmin && matchState.status !== 'completed' && matchState.status !== 'admin_ended' && (
            <>
              <button
                type="button"
                className="lmr-back-btn"
                disabled={submitting || autoplayActive}
                onClick={startAutoplay}
              >
                {autoplayActive ? 'Autoplay Running...' : 'Autoplay Match'}
              </button>
              <button
                type="button"
                className="lmr-wicket-btn"
                disabled={submitting}
                onClick={endMatch}
              >
                End Match
              </button>
            </>
          )}
          {isAdmin && (matchState.status === 'live' || matchState.status === 'paused') && !autoplayActive && (
            <button type="button" className="lmr-back-btn" disabled={submitting} onClick={togglePause}>
              {matchState.status === 'paused' ? 'Resume Match' : 'Pause Match'}
            </button>
          )}
          <div className="lmr-status-pill" data-status={matchState.status}>
            {autoplayActive ? 'AUTOPLAY IN PROGRESS' : matchState.status.replace(/_/g, ' ').toUpperCase()}
          </div>
        </div>
      </header>

      {matchState.representatives && (
        <div className="lmr-card" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <span>
            <strong>Batting Rep:</strong>{' '}
            {battingSide === 'A' ? matchState.representatives.teamA?.username : matchState.representatives.teamB?.username}
            {pending?.battingSubmitted ? ' (Submitted ✓)' : ' (Waiting...)'}
          </span>
          <span>
            <strong>Bowling Rep:</strong>{' '}
            {bowlingSide === 'A' ? matchState.representatives.teamA?.username : matchState.representatives.teamB?.username}
            {pending?.bowlingSubmitted ? ' (Submitted ✓)' : ' (Waiting...)'}
          </span>
        </div>
      )}

      {error && <div className="lmr-error" role="alert">{error}</div>}

      {activeTab === 'live' ? (
        <>
          {/* B. Main Scoreboard */}
          <section className="lmr-scoreboard">
            <div className="lmr-score-main">
              <div className="lmr-score-big">
                {inn.runs}/{inn.wickets}
              </div>
              <div className="lmr-overs">
                {inn.overs} Overs ({inn.legalBalls} balls)
              </div>
            </div>
            <div className="lmr-score-meta">
              <div><span>CRR</span><strong>{crr}</strong></div>
              {matchState.target !== null && (
                <>
                  <div><span>TARGET</span><strong>{matchState.target}</strong></div>
                  <div><span>NEED</span><strong>{runsNeeded} ({ballsRemaining}b)</strong></div>
                  <div><span>RRR</span><strong>{rrr}</strong></div>
                </>
              )}
            </div>
            <div className="lmr-last-six">
              <span>LAST 6 BALLS</span>
              <div className="lmr-ball-row">
                {lastSixLegal.length === 0 ? (
                  <span className="lmr-muted">No legal deliveries yet</span>
                ) : (
                  lastSixLegal.map((d) => (
                    <span
                      key={d.deliveryId}
                      className={`lmr-ball-chip ${d.dismissal ? 'is-wicket' : d.runs >= 4 ? 'is-boundary' : ''}`}
                    >
                      {d.dismissal ? 'W' : d.runs}
                    </span>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* C & D. Batting and Bowling */}
          <div className="lmr-grid">
            <section className="lmr-card">
              <h3>BATTING</h3>
              <table className="lmr-table">
                <thead>
                  <tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>
                </thead>
                <tbody>
                  {[striker, nonStriker].filter(Boolean).map((b) => {
                    const isStriker = b.playerId === inn.strikerId;
                    const sr = b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0';
                    return (
                      <tr key={b.playerId} className={isStriker ? 'is-striker' : ''}>
                        <td>{b.name}{isStriker ? ' *' : ''}</td>
                        <td><strong>{b.runs}</strong></td>
                        <td>{b.balls}</td>
                        <td>{b.fours}</td>
                        <td>{b.sixes}</td>
                        <td>{sr}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section className="lmr-card">
              <h3>BOWLING</h3>
              {bowler ? (
                <table className="lmr-table">
                  <thead>
                    <tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>ECON</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{bowler.name}</td>
                      <td>{bowler.overs}</td>
                      <td>{bowler.maidens}</td>
                      <td>{bowler.runsConceded}</td>
                      <td><strong>{bowler.wickets}</strong></td>
                      <td>
                        {bowler.legalBalls > 0
                          ? ((bowler.runsConceded / bowler.legalBalls) * 6).toFixed(2)
                          : '0.00'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <p className="lmr-muted">Waiting for next bowler selection.</p>
              )}
            </section>
          </div>

          {/* F. Role-Based Batsman & Bowler Selection */}
          {(inn.needsBatter || inn.needsBowler) && matchState.status !== 'completed' && (
            <section className="lmr-card lmr-selection">
              {inn.needsBatter && isBattingRep && (
                <div className="lmr-select-row">
                  <label>
                    {!inn.strikerId ? 'Select Striker (Saved XI):' : 'Select Non-Striker (Saved XI):'}
                  </label>
                  <select
                    value=""
                    disabled={submitting}
                    onChange={(e) => handleSelectBatter(e.target.value)}
                  >
                    <option value="" disabled>Choose batter...</option>
                    {availableBatters.map((b) => (
                      <option key={b.playerId} value={b.playerId}>{b.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {inn.needsBatter && !isBattingRep && (
                <p className="lmr-muted">
                  Waiting for {battingTeam.name} representative to select batter...
                </p>
              )}

              {inn.needsBowler && isBowlingRep && (
                <div className="lmr-select-row">
                  <label>Select Bowler (Saved XI):</label>
                  <select
                    value=""
                    disabled={submitting}
                    onChange={(e) => handleSelectBowler(e.target.value)}
                  >
                    <option value="" disabled>Choose bowler...</option>
                    {availableBowlers.map((b) => (
                      <option key={b.playerId} value={b.playerId}>{b.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {inn.needsBowler && !isBowlingRep && (
                <p className="lmr-muted">
                  Waiting for {bowlingTeam.name} representative to select bowler...
                </p>
              )}
            </section>
          )}

          {/* E. Role-Based Competitive Decision Controls */}
          {isBattingRep && matchState.status === 'live' && (
            <section className="lmr-card lmr-controls">
              <h3>BATTING ACTION ({battingTeam.shortName})</h3>
              {pending?.battingSubmitted ? (
                <p className="lmr-result">Shot submitted. Waiting for bowling team...</p>
              ) : (
                <div className="lmr-btn-group">
                  {BATTING_ACTIONS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="lmr-run-btn"
                      disabled={controlsLocked}
                      onClick={() => submitBatting(a.id)}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {isBowlingRep && matchState.status === 'live' && (
            <section className="lmr-card lmr-controls">
              <h3>BOWLING PLAN ({bowlingTeam.shortName})</h3>
              {pending?.bowlingSubmitted ? (
                <p className="lmr-result">Bowling plan submitted. Waiting for batting team...</p>
              ) : (
                <div className="lmr-select-row">
                  <select value={bowlType} onChange={(e) => setBowlType(e.target.value)} disabled={controlsLocked}>
                    {BOWLING_TYPES.map((t) => (
                      <option key={t} value={t}>{t.toUpperCase()}</option>
                    ))}
                  </select>
                  <select value={bowlLine} onChange={(e) => setBowlLine(e.target.value)} disabled={controlsLocked}>
                    {BOWLING_LINES.map((l) => (
                      <option key={l} value={l}>{l.replace('_', ' ').toUpperCase()}</option>
                    ))}
                  </select>
                  <select value={bowlLength} onChange={(e) => setBowlLength(e.target.value)} disabled={controlsLocked}>
                    {BOWLING_LENGTHS.map((len) => (
                      <option key={len} value={len}>{len.replace('_', ' ').toUpperCase()}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="lmr-run-btn is-boundary"
                    disabled={controlsLocked}
                    onClick={submitBowling}
                  >
                    Submit Bowling Plan
                  </button>
                </div>
              )}
            </section>
          )}

          {/* G. Ball-by-Ball Commentary */}
          <section className="lmr-card">
            <h3>BALL-BY-BALL COMMENTARY</h3>
            <ul className="lmr-comm-list">
              {[...inn.deliveries].reverse().map((d) => (
                <li key={d.deliveryId} className="lmr-comm-item">
                  <span className="lmr-comm-over">{d.over}.{d.ballInOver}</span>
                  <span className="lmr-comm-text">{d.commentary}</span>
                </li>
              ))}
              {inn.deliveries.length === 0 && (
                <li className="lmr-muted">No deliveries bowled yet.</li>
              )}
            </ul>
          </section>
        </>
      ) : (
        /* I. Scorecard */
        <section className="lmr-card">
          <h3>FULL SCORECARD</h3>
          {(scorecard?.innings || matchState.innings).map((inning, idx) => (
            <div key={idx} className="lmr-scorecard-inn">
              <h4>
                Innings {idx + 1}: {inning.runs}/{inning.wickets} ({inning.overs} ov) • Extras: {inning.extras?.total || 0}
              </h4>
              <table className="lmr-table">
                <thead>
                  <tr><th>Batter</th><th>Status</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>
                </thead>
                <tbody>
                  {Object.values(inning.batters || {})
                    .filter((b) => b.balls > 0 || b.out)
                    .map((b) => (
                      <tr key={b.playerId}>
                        <td>{b.name}</td>
                        <td className="lmr-muted">{b.out ? b.dismissalText : 'not out'}</td>
                        <td><strong>{b.runs}</strong></td>
                        <td>{b.balls}</td>
                        <td>{b.fours}</td>
                        <td>{b.sixes}</td>
                        <td>{b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>

              <h4 style={{ marginTop: '14px' }}>Bowling</h4>
              <table className="lmr-table">
                <thead>
                  <tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>WD</th><th>NB</th><th>ECON</th></tr>
                </thead>
                <tbody>
                  {Object.values(inning.bowlers || {})
                    .filter((bw) => bw.legalBalls > 0 || bw.wides > 0 || bw.noBalls > 0)
                    .map((bw) => (
                      <tr key={bw.playerId}>
                        <td>{bw.name}</td>
                        <td>{bw.overs}</td>
                        <td>{bw.maidens}</td>
                        <td>{bw.runsConceded}</td>
                        <td><strong>{bw.wickets}</strong></td>
                        <td>{bw.wides}</td>
                        <td>{bw.noBalls}</td>
                        <td>{bw.legalBalls > 0 ? ((bw.runsConceded / bw.legalBalls) * 6).toFixed(2) : '0.00'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>

              <p className="lmr-fow">
                <strong>Extras:</strong> {inning.extras?.total || 0} (w {inning.extras?.wides || 0}, nb {inning.extras?.noBalls || 0}, b {inning.extras?.byes || 0}, lb {inning.extras?.legByes || 0})
              </p>
              {inning.fallOfWickets?.length > 0 && (
                <p className="lmr-fow">
                  <strong>Fall of Wickets:</strong>{' '}
                  {inning.fallOfWickets
                    .map((f) => `${f.wicketNumber}-${f.runs} (${f.batterName}, ${f.overs} ov)`)
                    .join(' • ')}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
