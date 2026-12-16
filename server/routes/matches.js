
const express = require('express');
const Team = require('../models/Team');
const User = require('../models/User');
const Lineup = require('../models/Lineup');
const Match = require('../models/Match');
const {
  MatchEngineError,
  createInitialMatchState,
  selectIncomingBatter,
  selectNextBowler,
  sanitizeEngineStateForClient,
  submitBattingDecision,
  submitBowlingDecision,
  authorizeDecision,
  stepAutonomousMatch,
  computePotm,
  endMatchByAdmin,
} = require('../services/matchEngine');
const { playMatch, UserError } = require('../services/playMatch');

const activeAutoplayJobs = new Set();
const { emitRefresh } = require('../auction');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/matches -> latest results
router.get('/', requireAuth, async (req, res) => {
  try {
    const matches = await Match.find()
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('teamA teamB', 'name shortName status');

    res.json(matches);
  } catch (error) {
    console.error('Fetch matches error:', error);
    res.status(500).json({ message: 'Failed to fetch matches' });
  }
});

// POST /api/matches { teamA, teamB } -> admin simulates a match
router.post('/', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { teamA, teamB } = req.body;

    if (!teamA || !teamB || teamA === teamB) {
      return res.status(400).json({
        message: 'Pick two different teams',
      });
    }

    const [tA, tB] = await Promise.all([
      Team.findById(teamA),
      Team.findById(teamB),
    ]);

    if (!tA || !tB) {
      return res.status(404).json({ message: 'Team not found' });
    }

    // Block disqualified teams from new matches.
    if (tA.status === 'disqualified') {
      return res.status(403).json({
        message: `${tA.name} is disqualified and cannot participate in matches`,
      });
    }

    if (tB.status === 'disqualified') {
      return res.status(403).json({
        message: `${tB.name} is disqualified and cannot participate in matches`,
      });
    }

    const match = await playMatch(teamA, teamB);
    emitRefresh();
    res.status(201).json(match);
  } catch (error) {
    if (error instanceof UserError) {
      return res.status(400).json({ message: error.message });
    }
    console.error('Create match error:', error);
    res.status(500).json({ message: 'Failed to simulate match' });
  }
});

// Helper to sync top-level Match fields from engineState
function buildMatchUpdate(engineState, match) {
  const inn1 = engineState.innings[0];
  const inn2 = engineState.innings[1];
  const scoreFirst = { runs: inn1.runs, wkts: inn1.wickets, overs: inn1.overs };
  const scoreSecond = { runs: inn2.runs, wkts: inn2.wickets, overs: inn2.overs };
  const scoreA = engineState.batFirst === 'A' ? scoreFirst : scoreSecond;
  const scoreB = engineState.batFirst === 'B' ? scoreFirst : scoreSecond;

  const update = {
    status: engineState.status,
    currentInnings: engineState.currentInnings,
    target: engineState.target,
    scoreA,
    scoreB,
    summary: engineState.summary,
    engineState,
  };

  if (engineState.status === 'completed' && engineState.winnerSide) {
    update.winner = engineState.winnerSide === 'A' ? match.teamA : match.teamB;
  }
  return update;
}

// POST /api/matches/init -> initialize a live ball-by-ball T20 match
router.post('/init', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      teamA,
      teamB,
      tossWinner,
      tossDecision,
      totalOvers = 20,
      repAId,
      repBId,
    } = req.body;

    if (!teamA || !teamB || teamA === teamB) {
      return res.status(400).json({ message: 'Pick two different teams' });
    }

    const [tA, tB] = await Promise.all([Team.findById(teamA), Team.findById(teamB)]);
    if (!tA || !tB) return res.status(404).json({ message: 'Team not found' });
    if (tA.status === 'disqualified' || tB.status === 'disqualified') {
      return res.status(403).json({ message: 'Disqualified teams cannot participate in matches' });
    }

    const [lA, lB] = await Promise.all([
      Lineup.findOne({ team: teamA }).populate('players bowlers'),
      Lineup.findOne({ team: teamB }).populate('players bowlers'),
    ]);
    if (!lA || lA.players.length < 11) {
      return res.status(400).json({ message: `${tA.name} must have a saved 11-player lineup` });
    }
    if (!lB || lB.players.length < 11) {
      return res.status(400).json({ message: `${tB.name} must have a saved 11-player lineup` });
    }

    const [repA, repB] = await Promise.all([
      repAId ? User.findById(repAId) : User.findOne({ role: 'team', team: teamA }),
      repBId ? User.findById(repBId) : User.findOne({ role: 'team', team: teamB }),
    ]);

    if (!repA || repA.role !== 'team' || String(repA.team) !== String(teamA)) {
      return res.status(400).json({ message: `${tA.name} must have a valid team representative account` });
    }
    if (!repB || repB.role !== 'team' || String(repB.team) !== String(teamB)) {
      return res.status(400).json({ message: `${tB.name} must have a valid team representative account` });
    }
    if (String(repA._id) === String(repB._id)) {
      return res.status(400).json({ message: 'The two team representatives must be different accounts' });
    }

    const engineState = createInitialMatchState({
      teamA: tA,
      teamB: tB,
      lineupA: lA,
      lineupB: lB,
      tossWinnerId: tossWinner,
      tossDecision,
      totalOvers,
    });

    const representatives = {
      teamA: { userId: String(repA._id), username: repA.username },
      teamB: { userId: String(repB._id), username: repB.username },
    };
    engineState.representatives = representatives;

    const match = await Match.create({
      teamA,
      teamB,
      status: engineState.status,
      representatives,
      tossWinner,
      tossDecision,
      currentInnings: 1,
      totalOvers: engineState.totalOvers,
      batFirst: engineState.batFirst,
      scoreA: { runs: 0, wkts: 0, overs: '0.0' },
      scoreB: { runs: 0, wkts: 0, overs: '0.0' },
      engineState,
    });

    emitRefresh();
    res.status(201).json(match);
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error('Init match error:', error);
    res.status(500).json({ message: 'Failed to initialize match' });
  }
});

// GET /api/matches/:id/state -> fetch current match state (sanitized)
router.get('/:id/state', requireAuth, async (req, res) => {
  const match = await Match.findById(req.params.id).populate('teamA teamB', 'name shortName');
  if (!match || !match.engineState) {
    return res.status(404).json({ message: 'Live match state not found' });
  }
  res.json({
    matchId: match._id,
    status: match.status,
    currentInnings: match.currentInnings,
    target: match.target,
    representatives: match.representatives,
    engineState: sanitizeEngineStateForClient(match.engineState),
  });
});

// Disabled for normal competitive gameplay
router.post('/:id/delivery', requireAuth, requireAdmin, (req, res) => {
  res.status(403).json({
    message: 'Manual delivery outcomes are disabled in competitive play. Use representative decision endpoints.',
  });
});

// POST /api/matches/:id/pause -> admin pauses match
router.post('/:id/pause', requireAuth, requireAdmin, async (req, res) => {
  const match = await Match.findById(req.params.id);
  if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });
  if (match.status !== 'live') return res.status(400).json({ message: 'Only live matches can be paused' });
  match.status = 'paused';
  match.engineState.status = 'paused';
  match.engineState.version += 1;
  match.markModified('engineState');
  await match.save();
  emitRefresh();
  res.json({ matchId: match._id, status: match.status, engineState: sanitizeEngineStateForClient(match.engineState) });
});

// POST /api/matches/:id/resume -> admin resumes match
router.post('/:id/resume', requireAuth, requireAdmin, async (req, res) => {
  const match = await Match.findById(req.params.id);
  if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });
  if (match.status !== 'paused') return res.status(400).json({ message: 'Only paused matches can be resumed' });
  match.status = 'live';
  match.engineState.status = 'live';
  match.engineState.version += 1;
  match.markModified('engineState');
  await match.save();
  emitRefresh();
  res.json({ matchId: match._id, status: match.status, engineState: sanitizeEngineStateForClient(match.engineState) });
});

// GET /api/matches/:id/decision -> current pending delivery status
router.get('/:id/decision', requireAuth, async (req, res) => {
  const match = await Match.findById(req.params.id);
  if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });
  const sanitized = sanitizeEngineStateForClient(match.engineState);
  res.json({
    matchId: match._id,
    status: match.status,
    pendingDelivery: sanitized.pendingDelivery,
    representatives: match.representatives,
  });
});

// POST /api/matches/:id/decision/batting -> batting representative submits shot
router.post('/:id/decision/batting', requireAuth, async (req, res) => {
  try {
    const match = await Match.findById(req.params.id);
    if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });
    if (match.autoplayActive) return res.status(409).json({ message: 'Autoplay is active; manual decisions are disabled' });
    if (match.status === 'admin_ended') return res.status(400).json({ message: 'Match was ended by admin' });

    authorizeDecision(match, req.user, 'batting');

    const prevVersion = match.engineState.version;
    const { resolved, state: nextState } = submitBattingDecision(
      match.engineState,
      req.user.id,
      req.body.action
    );

    const updated = await Match.findOneAndUpdate(
      { _id: match._id, 'engineState.version': prevVersion },
      { $set: buildMatchUpdate(nextState, match) },
      { new: true }
    );
    if (!updated) return res.status(409).json({ message: 'Concurrent decision conflict; please retry' });

    emitRefresh();
    res.json({
      resolved,
      matchId: updated._id,
      engineState: sanitizeEngineStateForClient(updated.engineState),
    });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to submit batting decision' });
  }
});

// POST /api/matches/:id/decision/bowling -> bowling representative submits delivery plan
router.post('/:id/decision/bowling', requireAuth, async (req, res) => {
  try {
    const match = await Match.findById(req.params.id);
    if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });
    if (match.autoplayActive) return res.status(409).json({ message: 'Autoplay is active; manual decisions are disabled' });
    if (match.status === 'admin_ended') return res.status(400).json({ message: 'Match was ended by admin' });

    authorizeDecision(match, req.user, 'bowling');

    const prevVersion = match.engineState.version;
    const { resolved, state: nextState } = submitBowlingDecision(
      match.engineState,
      req.user.id,
      req.body
    );

    const updated = await Match.findOneAndUpdate(
      { _id: match._id, 'engineState.version': prevVersion },
      { $set: buildMatchUpdate(nextState, match) },
      { new: true }
    );
    if (!updated) return res.status(409).json({ message: 'Concurrent decision conflict; please retry' });

    emitRefresh();
    res.json({
      resolved,
      matchId: updated._id,
      engineState: sanitizeEngineStateForClient(updated.engineState),
    });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to submit bowling decision' });
  }
});

// POST /api/matches/:id/batter -> batting representative selects incoming batsman
router.post('/:id/batter', requireAuth, async (req, res) => {
  try {
    const match = await Match.findById(req.params.id);
    if (!match || !match.engineState) {
      return res.status(404).json({ message: 'Live match not found' });
    }
    if (match.autoplayActive) return res.status(409).json({ message: 'Autoplay is active; manual selection is disabled' });
    if (match.status === 'admin_ended') return res.status(400).json({ message: 'Match was ended by admin' });
    authorizeDecision(match, req.user, 'batting');
    const prevVersion = match.engineState.version;
    const nextState = selectIncomingBatter(match.engineState, req.body.batterId);

    const updated = await Match.findOneAndUpdate(
      { _id: match._id, 'engineState.version': prevVersion },
      { $set: buildMatchUpdate(nextState, match) },
      { new: true }
    );
    if (!updated) return res.status(409).json({ message: 'Concurrent update conflict' });

    emitRefresh();
    res.json({ matchId: updated._id, engineState: sanitizeEngineStateForClient(updated.engineState) });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to select batter' });
  }
});

// POST /api/matches/:id/bowler -> bowling representative selects next bowler
router.post('/:id/bowler', requireAuth, async (req, res) => {
  try {
    const match = await Match.findById(req.params.id);
    if (!match || !match.engineState) {
      return res.status(404).json({ message: 'Live match not found' });
    }
    if (match.autoplayActive) return res.status(409).json({ message: 'Autoplay is active; manual selection is disabled' });
    if (match.status === 'admin_ended') return res.status(400).json({ message: 'Match was ended by admin' });
    authorizeDecision(match, req.user, 'bowling');
    const prevVersion = match.engineState.version;
    const nextState = selectNextBowler(match.engineState, req.body.bowlerId);

    const updated = await Match.findOneAndUpdate(
      { _id: match._id, 'engineState.version': prevVersion },
      { $set: buildMatchUpdate(nextState, match) },
      { new: true }
    );
    if (!updated) return res.status(409).json({ message: 'Concurrent update conflict' });

    emitRefresh();
    res.json({ matchId: updated._id, engineState: sanitizeEngineStateForClient(updated.engineState) });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to select bowler' });
  }
});

function startAutoplayLoop(matchId) {
  if (activeAutoplayJobs.has(matchId)) return false;
  activeAutoplayJobs.add(matchId);

  (async () => {
    try {
      let current = await Match.findById(matchId);
      while (
        activeAutoplayJobs.has(matchId) &&
        current &&
        current.engineState &&
        current.autoplayActive &&
        current.status !== 'completed' &&
        current.status !== 'admin_ended'
      ) {
        const prevVersion = current.engineState.version;
        const nextState = stepAutonomousMatch(current.engineState);
        const update = buildMatchUpdate(nextState, current);
        if (nextState.status === 'completed') {
          update.autoplayActive = false;
          update.potm = computePotm(nextState);
        }
        current = await Match.findOneAndUpdate(
          {
            _id: matchId,
            autoplayActive: true,
            status: { $nin: ['completed', 'admin_ended'] },
            'engineState.version': prevVersion,
          },
          { $set: update },
          { new: true }
        );
        if (!current) break;
        emitRefresh();
        if (nextState.status === 'completed') break;
        await new Promise((r) => setTimeout(r, 120));
      }
    } catch (err) {
      console.error('Autoplay error:', err);
      await Match.findByIdAndUpdate(matchId, { $set: { autoplayActive: false } }).catch(() => {});
    } finally {
      activeAutoplayJobs.delete(matchId);
      emitRefresh();
    }
  })();

  return true;
}

async function restoreAutoplayMatches() {
  const stuck = await Match.find({
    autoplayActive: true,
    status: { $nin: ['completed', 'admin_ended'] },
  }).select('_id');
  for (const m of stuck) {
    startAutoplayLoop(String(m._id));
  }
  if (stuck.length) {
    console.log(`Restored ${stuck.length} autoplay match(es)`);
  }
}

// POST /api/matches/:id/autoplay -> admin starts background autoplay from current state
router.post('/:id/autoplay', requireAuth, requireAdmin, async (req, res) => {
  const matchId = String(req.params.id);
  if (activeAutoplayJobs.has(matchId)) {
    return res.status(409).json({ message: 'Autoplay is already in progress for this match' });
  }
  const match = await Match.findById(matchId);
  if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });
  if (match.status === 'completed' || match.status === 'admin_ended') {
    return res.status(400).json({ message: `Cannot autoplay a ${match.status} match` });
  }
  if (match.autoplayActive) {
    return res.status(409).json({ message: 'Autoplay is already active' });
  }

  match.autoplayActive = true;
  await match.save();
  emitRefresh();
  startAutoplayLoop(matchId);

  res.json({ started: true, matchId, autoplayActive: true });
});

// POST /api/matches/:id/end -> admin terminates match at any point
router.post('/:id/end', requireAuth, requireAdmin, async (req, res) => {
  try {
    const matchId = String(req.params.id);
    activeAutoplayJobs.delete(matchId);

    const match = await Match.findById(matchId);
    if (!match || !match.engineState) return res.status(404).json({ message: 'Live match not found' });

    const nextState = endMatchByAdmin(match.engineState);
    const update = {
      ...buildMatchUpdate(nextState, match),
      status: 'admin_ended',
      autoplayActive: false,
      endedByAdmin: true,
      winner: null,
    };

    const updated = await Match.findByIdAndUpdate(matchId, { $set: update }, { new: true });
    emitRefresh();
    res.json({
      matchId: updated._id,
      status: updated.status,
      endedByAdmin: true,
      engineState: sanitizeEngineStateForClient(updated.engineState),
    });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to end match' });
  }
});

// GET /api/matches/:id/scorecard -> fetch scorecard
router.get('/:id/scorecard', requireAuth, async (req, res) => {
  const match = await Match.findById(req.params.id).populate('teamA teamB winner', 'name shortName');
  if (!match) return res.status(404).json({ message: 'Match not found' });
  res.json({
    matchId: match._id,
    status: match.status,
    teamA: match.teamA,
    teamB: match.teamB,
    batFirst: match.batFirst,
    scoreA: match.scoreA,
    scoreB: match.scoreB,
    target: match.target,
    winner: match.winner,
    summary: match.summary,
    innings: match.engineState?.innings || [],
  });
});

router.restoreAutoplayMatches = restoreAutoplayMatches;
module.exports = router;
