const MAX_OVERS = 20;
const MAX_WICKETS = 10;

function getMatchOversLimit(state) {
  const o = Number(state?.totalOvers);
  return Number.isInteger(o) && o >= 1 && o <= 20 ? o : MAX_OVERS;
}

function getMaxBowlerOvers(totalOvers) {
  return Math.ceil(totalOvers / 5);
}

const VALID_RUNS = new Set([0, 1, 2, 3, 4, 6]);
const VALID_EXTRAS = new Set(['none', 'wide', 'noball', 'bye', 'legbye']);
const VALID_DISMISSALS = new Set([
  'bowled',
  'caught',
  'lbw',
  'runout',
  'stumped',
  'hitwicket',
]);

class MatchEngineError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function formatOvers(legalBalls) {
  const o = Math.floor(legalBalls / 6);
  const b = legalBalls % 6;
  return `${o}.${b}`;
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

const BATTING_ACTIONS = ['defensive', 'normal', 'aggressive', 'lofted', 'sweep', 'drive'];
const BOWLING_TYPES = ['fast', 'swing', 'spin'];
const BOWLING_LINES = ['outside_off', 'off_stump', 'middle_stump', 'leg_stump'];
const BOWLING_LENGTHS = ['yorker', 'good_length', 'short_ball', 'full_length'];
const DECISION_TIMEOUT_MS = Number(process.env.DELIVERY_TIMEOUT_MS) || 45000;

function createPendingDelivery(seq = 1) {
  return {
    deliveryId: `del-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 7)}`,
    battingDecision: null,
    bowlingDecision: null,
    expiresAt: Date.now() + DECISION_TIMEOUT_MS,
  };
}

function createInningsState(battingXI, bowlingXI, strikerId, nonStrikerId, bowlerId) {
  const batters = {};
  for (const p of battingXI) {
    batters[String(p._id)] = {
      playerId: String(p._id),
      name: p.name,
      batting: p.batting ?? 60,
      experience: p.experience ?? 50,
      overall: p.overall ?? 60,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissalText: '',
    };
  }

  const bowlers = {};
  for (const p of bowlingXI) {
    bowlers[String(p._id)] = {
      playerId: String(p._id),
      name: p.name,
      bowling: p.bowling ?? 60,
      experience: p.experience ?? 50,
      overall: p.overall ?? 60,
      legalBalls: 0,
      overs: '0.0',
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
  }

  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    strikerId: strikerId ? String(strikerId) : null,
    nonStrikerId: nonStrikerId ? String(nonStrikerId) : null,
    currentBowlerId: bowlerId ? String(bowlerId) : null,
    lastBowlerId: null,
    needsBatter: !strikerId || !nonStrikerId,
    needsBowler: !bowlerId,
    batters,
    bowlers,
    fallOfWickets: [],
    deliveries: [],
    currentOverRuns: 0,
  };
}

function generateCommentary({ batterName, bowlerName, runs, extraType, dismissal, outBatterName }) {
  if (dismissal) {
    const who = outBatterName || batterName;
    if (dismissal === 'runout') return `WICKET! ${who} is run out!`;
    return `WICKET! ${bowlerName} gets ${who} (${dismissal})!`;
  }
  if (extraType === 'wide') {
    return runs > 0 ? `Wide ball plus ${runs} extra run(s) from ${bowlerName}.` : `Wide ball from ${bowlerName}.`;
  }
  if (extraType === 'noball') {
    return runs > 0 ? `No-ball! ${batterName} scores ${runs} run(s).` : `No-ball from ${bowlerName}.`;
  }
  if (extraType === 'bye') return `${runs} bye(s) taken.`;
  if (extraType === 'legbye') return `${runs} leg-bye(s) taken.`;
  if (runs === 0) return `Dot ball from ${bowlerName} to ${batterName}.`;
  if (runs === 4) return `FOUR! ${batterName} creams it to the boundary off ${bowlerName}!`;
  if (runs === 6) return `SIX! ${batterName} launches ${bowlerName} over the ropes!`;
  return `${batterName} takes ${runs} run(s) off ${bowlerName}.`;
}

function createInitialMatchState({
  teamA,
  teamB,
  lineupA,
  lineupB,
  tossWinnerId,
  tossDecision,
  totalOvers = 20,
  strikerId = null,
  nonStrikerId = null,
  openingBowlerId = null,
}) {
  const oversInt = Number(totalOvers);
  if (!Number.isInteger(oversInt) || oversInt < 1 || oversInt > 20) {
    throw new MatchEngineError('totalOvers must be an integer between 1 and 20');
  }
  const tAId = String(teamA._id);
  const tBId = String(teamB._id);
  const tossId = String(tossWinnerId);

  if (tossId !== tAId && tossId !== tBId) {
    throw new MatchEngineError('Toss winner must be one of the two teams');
  }
  if (tossDecision !== 'bat' && tossDecision !== 'bowl') {
    throw new MatchEngineError('Toss decision must be bat or bowl');
  }
  if (!lineupA?.players || lineupA.players.length !== 11) {
    throw new MatchEngineError(`${teamA.name} must have a saved Playing XI of exactly 11 players`);
  }
  if (!lineupB?.players || lineupB.players.length !== 11) {
    throw new MatchEngineError(`${teamB.name} must have a saved Playing XI of exactly 11 players`);
  }

  const batFirstSide =
    (tossId === tAId && tossDecision === 'bat') || (tossId === tBId && tossDecision === 'bowl')
      ? 'A'
      : 'B';

  const battingXI = batFirstSide === 'A' ? lineupA.players : lineupB.players;
  const bowlingXI = batFirstSide === 'A' ? lineupB.players : lineupA.players;

  const innings1 = createInningsState(battingXI, bowlingXI, strikerId, nonStrikerId, openingBowlerId);
  const innings2 = createInningsState(bowlingXI, battingXI, null, null, null);
  const initialStatus =
    !innings1.needsBatter && !innings1.needsBowler ? 'live' : 'waiting_for_opening_players';

  return {
    status: initialStatus,
    currentInnings: 1,
    totalOvers: oversInt,
    batFirst: batFirstSide,
    target: null,
    winnerSide: null,
    summary: '',
    version: 0,
    processedDeliveryIds: [],
    pendingDelivery: createPendingDelivery(1),
    teams: {
      A: { id: tAId, name: teamA.name, shortName: teamA.shortName },
      B: { id: tBId, name: teamB.name, shortName: teamB.shortName },
    },
    innings: [innings1, innings2],
  };
}

function processDelivery(rawState, input) {
  const {
    deliveryId,
    runs = 0,
    extraType = 'none',
    dismissal = null,
    outBatterId = null,
  } = input || {};

  if (!deliveryId || typeof deliveryId !== 'string') {
    throw new MatchEngineError('deliveryId is required');
  }

  if (rawState.processedDeliveryIds.includes(deliveryId)) {
    return { duplicate: true, state: rawState };
  }

  if (rawState.status !== 'live') {
    throw new MatchEngineError(`Cannot process delivery when match status is ${rawState.status}`);
  }

  if (!VALID_RUNS.has(runs)) {
    throw new MatchEngineError('Runs must be 0, 1, 2, 3, 4, or 6');
  }
  if (!VALID_EXTRAS.has(extraType)) {
    throw new MatchEngineError('Invalid extraType');
  }
  if (dismissal && !VALID_DISMISSALS.has(dismissal)) {
    throw new MatchEngineError('Invalid dismissal type');
  }

  // Cricket dismissal restrictions on illegal deliveries
  if (extraType === 'noball' && dismissal && dismissal !== 'runout') {
    throw new MatchEngineError(`Dismissal '${dismissal}' is not allowed on a no-ball`);
  }
  if (extraType === 'wide' && dismissal && dismissal !== 'runout' && dismissal !== 'stumped') {
    throw new MatchEngineError(`Dismissal '${dismissal}' is not allowed on a wide`);
  }

  const state = cloneState(rawState);
  const idx = state.currentInnings - 1;
  const inn = state.innings[idx];

  if (inn.needsBatter) {
    throw new MatchEngineError('Select incoming batter before next delivery');
  }
  if (inn.needsBowler || !inn.currentBowlerId) {
    throw new MatchEngineError('Select next bowler before next delivery');
  }
  if (!inn.strikerId || !inn.nonStrikerId) {
    throw new MatchEngineError('Both striker and non-striker must be set');
  }

  const striker = inn.batters[inn.strikerId];
  const bowler = inn.bowlers[inn.currentBowlerId];
  const isLegal = extraType !== 'wide' && extraType !== 'noball';

  let teamRunsAdded = runs;
  let bowlerRunsAdded = 0;

  if (extraType === 'wide') {
    teamRunsAdded += 1;
    bowlerRunsAdded = teamRunsAdded;
    inn.extras.wides += teamRunsAdded;
    inn.extras.total += teamRunsAdded;
    bowler.wides += 1;
  } else if (extraType === 'noball') {
    teamRunsAdded += 1;
    bowlerRunsAdded = teamRunsAdded;
    inn.extras.noBalls += 1;
    inn.extras.total += 1;
    bowler.noBalls += 1;
    striker.balls += 1;
    striker.runs += runs;
    if (runs === 4) striker.fours += 1;
    if (runs === 6) striker.sixes += 1;
  } else if (extraType === 'bye') {
    inn.extras.byes += runs;
    inn.extras.total += runs;
    striker.balls += 1;
  } else if (extraType === 'legbye') {
    inn.extras.legByes += runs;
    inn.extras.total += runs;
    striker.balls += 1;
  } else {
    bowlerRunsAdded = runs;
    striker.balls += 1;
    striker.runs += runs;
    if (runs === 4) striker.fours += 1;
    if (runs === 6) striker.sixes += 1;
  }

  inn.runs += teamRunsAdded;
  bowler.runsConceded += bowlerRunsAdded;
  inn.currentOverRuns += teamRunsAdded;

  if (isLegal) {
    inn.legalBalls += 1;
    inn.overs = formatOvers(inn.legalBalls);
    bowler.legalBalls += 1;
    bowler.overs = formatOvers(bowler.legalBalls);
  }

  // Handle dismissal
  let outBatterName = null;
  if (dismissal) {
    const targetOutId =
      dismissal === 'runout' && outBatterId ? String(outBatterId) : inn.strikerId;
    if (targetOutId !== inn.strikerId && targetOutId !== inn.nonStrikerId) {
      throw new MatchEngineError('outBatterId must be either striker or non-striker');
    }
    const outBatter = inn.batters[targetOutId];
    outBatter.out = true;
    outBatter.dismissalText = dismissal === 'runout' ? 'run out' : `${dismissal} b ${bowler.name}`;
    outBatterName = outBatter.name;

    inn.wickets += 1;
    if (dismissal !== 'runout') {
      bowler.wickets += 1;
    }

    inn.fallOfWickets.push({
      wicketNumber: inn.wickets,
      runs: inn.runs,
      overs: inn.overs,
      batterId: targetOutId,
      batterName: outBatter.name,
      dismissalText: outBatter.dismissalText,
    });

    if (targetOutId === inn.strikerId) {
      inn.strikerId = null;
    } else {
      inn.nonStrikerId = null;
    }
    if (inn.wickets < MAX_WICKETS) {
      inn.needsBatter = true;
    }
  }

  const commentary = generateCommentary({
    batterName: striker.name,
    bowlerName: bowler.name,
    runs,
    extraType,
    dismissal,
    outBatterName,
  });

  const overNum = Math.floor((inn.legalBalls - (isLegal ? 1 : 0)) / 6);
  const ballInOver = isLegal ? ((inn.legalBalls - 1) % 6) + 1 : (inn.legalBalls % 6) + 1;

  inn.deliveries.push({
    deliveryId,
    over: overNum,
    ballInOver,
    legalBall: isLegal,
    batterId: striker.playerId,
    bowlerId: bowler.playerId,
    runs,
    extraType,
    extraRuns: extraType === 'wide' ? 1 + runs : extraType === 'noball' ? 1 : 0,
    dismissal,
    commentary,
  });

  // Strike rotation on odd runs (when not all out)
  if (runs % 2 === 1 && inn.wickets < MAX_WICKETS) {
    const tmp = inn.strikerId;
    inn.strikerId = inn.nonStrikerId;
    inn.nonStrikerId = tmp;
  }

  // Over completion check
  const overCompleted = isLegal && inn.legalBalls > 0 && inn.legalBalls % 6 === 0;
  if (overCompleted) {
    if (inn.currentOverRuns === 0) {
      bowler.maidens += 1;
    }
    inn.currentOverRuns = 0;

    if (inn.wickets < MAX_WICKETS) {
      const tmp = inn.strikerId;
      inn.strikerId = inn.nonStrikerId;
      inn.nonStrikerId = tmp;
    }
    inn.lastBowlerId = inn.currentBowlerId;
    inn.currentBowlerId = null;
    inn.needsBowler = true;
  }

  // Innings / Match completion check
  const maxLegalBalls = getMatchOversLimit(state) * 6;
  const targetReached = state.currentInnings === 2 && inn.runs >= state.target;
  const inningsEnded =
    inn.wickets >= MAX_WICKETS || inn.legalBalls >= maxLegalBalls || targetReached;

  if (inningsEnded) {
    inn.needsBatter = false;
    inn.needsBowler = false;

    if (state.currentInnings === 1) {
      state.currentInnings = 2;
      state.target = inn.runs + 1;
      state.status = 'innings_break';
    } else {
      state.status = 'completed';
      const inn1 = state.innings[0];
      const inn2 = state.innings[1];
      const firstSide = state.batFirst;
      const secondSide = firstSide === 'A' ? 'B' : 'A';
      const firstTeam = state.teams[firstSide];
      const secondTeam = state.teams[secondSide];

      if (inn2.runs >= state.target) {
        state.winnerSide = secondSide;
        state.summary = `${secondTeam.name} won by ${MAX_WICKETS - inn2.wickets} wicket(s)`;
      } else if (inn1.runs > inn2.runs) {
        state.winnerSide = firstSide;
        state.summary = `${firstTeam.name} won by ${inn1.runs - inn2.runs} run(s)`;
      } else {
        state.winnerSide = null;
        state.summary = 'Match tied';
      }
    }
  }

  if (!inningsEnded) {
    if (inn.needsBatter) {
      state.status = 'waiting_for_next_batter';
    } else if (inn.needsBowler) {
      state.status = 'waiting_for_next_bowler';
    }
  }

  state.processedDeliveryIds.push(deliveryId);
  state.version += 1;

  return { duplicate: false, state };
}

function selectIncomingBatter(rawState, batterId) {
  const state = cloneState(rawState);
  if (state.status === 'completed') {
    throw new MatchEngineError('Match is already completed');
  }
  const inn = state.innings[state.currentInnings - 1];
  const id = String(batterId);
  const batter = inn.batters[id];
  if (!batter) throw new MatchEngineError('Batter not found in batting XI');
  if (batter.out) throw new MatchEngineError('Batter is already out');
  if (id === inn.strikerId || id === inn.nonStrikerId) {
    throw new MatchEngineError('Batter is already at the crease');
  }

  if (!inn.strikerId) inn.strikerId = id;
  else if (!inn.nonStrikerId) inn.nonStrikerId = id;
  else throw new MatchEngineError('Both batting positions are already filled');

  inn.needsBatter = !inn.strikerId || !inn.nonStrikerId;
  if (!inn.needsBatter && !inn.needsBowler) {
    state.status = 'live';
  } else if (!inn.needsBatter && inn.needsBowler && state.status === 'waiting_for_next_batter') {
    state.status = 'waiting_for_next_bowler';
  }
  state.version += 1;
  return state;
}

function selectNextBowler(rawState, bowlerId) {
  const state = cloneState(rawState);
  if (state.status === 'completed') {
    throw new MatchEngineError('Match is already completed');
  }
  const inn = state.innings[state.currentInnings - 1];
  const id = String(bowlerId);
  if (!inn.bowlers[id]) throw new MatchEngineError('Bowler not found in bowling XI');
  if (inn.lastBowlerId && id === inn.lastBowlerId) {
    throw new MatchEngineError('Same bowler cannot bowl consecutive overs');
  }
  const maxBowlerBalls = getMaxBowlerOvers(getMatchOversLimit(state)) * 6;
  if (inn.bowlers[id].legalBalls >= maxBowlerBalls) {
    throw new MatchEngineError(`Bowler has reached maximum ${getMaxBowlerOvers(getMatchOversLimit(state))} over(s) limit`);
  }

  inn.currentBowlerId = id;
  inn.needsBowler = false;
  if (!inn.needsBatter && !inn.needsBowler) {
    state.status = 'live';
  } else if (inn.needsBatter && state.status === 'waiting_for_next_bowler') {
    state.status = 'waiting_for_next_batter';
  }
  state.version += 1;
  return state;
}

module.exports = {
  MatchEngineError,
  createInitialMatchState,
  processDelivery,
  selectIncomingBatter,
  selectNextBowler,
  generateCommentary,
};


function resolveDeliveryOutcome(battingAction, bowlingAction, batter, bowler, rng = Math.random) {
  // Base weights: [dot, 1, 2, 3, 4, 6, wicket, wide, noball]
  const weights = {
    dot: 32,
    one: 28,
    two: 10,
    three: 2,
    four: 12,
    six: 5,
    wicket: 6,
    wide: 3,
    noball: 2,
  };

  if (battingAction === 'defensive') {
    weights.dot += 22;
    weights.one -= 6;
    weights.four -= 7;
    weights.six -= 4;
    weights.wicket -= 4;
  } else if (battingAction === 'aggressive') {
    weights.dot -= 8;
    weights.four += 8;
    weights.six += 6;
    weights.wicket += 6;
  } else if (battingAction === 'lofted') {
    weights.dot -= 10;
    weights.four += 5;
    weights.six += 10;
    weights.wicket += 8;
  } else if (battingAction === 'sweep') {
    weights.four += 4;
    weights.one += 4;
    if (bowlingAction.type === 'spin') weights.four += 4;
    else weights.wicket += 3;
  } else if (battingAction === 'drive') {
    weights.four += 6;
    weights.two += 3;
    weights.wicket += 2;
  }

  // Bowling tactical modifiers
  if (bowlingAction.length === 'yorker') {
    weights.dot += 8;
    weights.four -= 4;
    weights.six -= 3;
    weights.wicket += 3;
    weights.noball += 1;
  } else if (bowlingAction.length === 'short_ball') {
    weights.six += 3;
    weights.wicket += 2;
    weights.wide += 1;
  }
  if (bowlingAction.type === 'swing' && bowlingAction.line === 'outside_off') {
    weights.dot += 5;
    weights.wicket += 3;
  }

  // Player skill differential (-1 to +1)
  const batSkill = batter?.batting ?? 60;
  const bowlSkill = bowler?.bowling ?? 60;
  const diff = (batSkill - bowlSkill) / 100;
  weights.four = Math.max(2, weights.four + diff * 8);
  weights.six = Math.max(1, weights.six + diff * 5);
  weights.wicket = Math.max(1, weights.wicket - diff * 5);
  weights.dot = Math.max(10, weights.dot - diff * 6);

  const entries = Object.entries(weights).map(([k, v]) => [k, Math.max(0.5, v)]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  let roll = rng() * total;
  let picked = 'dot';
  for (const [k, v] of entries) {
    roll -= v;
    if (roll <= 0) {
      picked = k;
      break;
    }
  }

  switch (picked) {
    case 'one':
      return { runs: 1, extraType: 'none', dismissal: null };
    case 'two':
      return { runs: 2, extraType: 'none', dismissal: null };
    case 'three':
      return { runs: 3, extraType: 'none', dismissal: null };
    case 'four':
      return { runs: 4, extraType: 'none', dismissal: null };
    case 'six':
      return { runs: 6, extraType: 'none', dismissal: null };
    case 'wide':
      return { runs: 0, extraType: 'wide', dismissal: null };
    case 'noball':
      return { runs: 0, extraType: 'noball', dismissal: null };
    case 'wicket': {
      const dismissal = bowlingAction.type === 'spin' ? 'caught' : 'bowled';
      return { runs: 0, extraType: 'none', dismissal };
    }
    default:
      return { runs: 0, extraType: 'none', dismissal: null };
  }
}

function sanitizeEngineStateForClient(state) {
  if (!state) return null;
  const copy = cloneState(state);
  if (copy.pendingDelivery) {
    copy.pendingDelivery = {
      deliveryId: copy.pendingDelivery.deliveryId,
      battingSubmitted: Boolean(copy.pendingDelivery.battingDecision),
      bowlingSubmitted: Boolean(copy.pendingDelivery.bowlingDecision),
      expiresAt: copy.pendingDelivery.expiresAt,
    };
  }
  return copy;
}

function submitBattingDecision(rawState, userId, action, rng = Math.random) {
  if (!BATTING_ACTIONS.includes(action)) {
    throw new MatchEngineError('Invalid batting action');
  }
  const state = cloneState(rawState);
  if (state.status !== 'live') {
    throw new MatchEngineError(`Cannot submit decision when match is ${state.status}`);
  }
  const inn = state.innings[state.currentInnings - 1];
  if (inn.needsBatter || inn.needsBowler) {
    throw new MatchEngineError('Select batter/bowler before submitting delivery decisions');
  }
  if (!state.pendingDelivery) {
    state.pendingDelivery = createPendingDelivery(state.version + 1);
  }
  if (state.pendingDelivery.battingDecision) {
    throw new MatchEngineError('Batting decision already submitted for this delivery', 409);
  }
  state.pendingDelivery.battingDecision = {
    action,
    submittedBy: String(userId),
    submittedAt: Date.now(),
  };

  if (state.pendingDelivery.bowlingDecision) {
    const batter = inn.batters[inn.strikerId];
    const bowler = inn.bowlers[inn.currentBowlerId];
    const outcome = resolveDeliveryOutcome(
      action,
      state.pendingDelivery.bowlingDecision,
      batter,
      bowler,
      rng
    );
    const { state: resolved } = processDelivery(state, {
      deliveryId: state.pendingDelivery.deliveryId,
      ...outcome,
    });
    resolved.pendingDelivery =
      resolved.status === 'live' ? createPendingDelivery(resolved.version + 1) : null;
    return { resolved: true, state: resolved };
  }

  state.version += 1;
  return { resolved: false, state };
}

function submitBowlingDecision(rawState, userId, { type, line, length }, rng = Math.random) {
  if (!BOWLING_TYPES.includes(type)) throw new MatchEngineError('Invalid bowling type');
  if (!BOWLING_LINES.includes(line)) throw new MatchEngineError('Invalid bowling line');
  if (!BOWLING_LENGTHS.includes(length)) throw new MatchEngineError('Invalid bowling length');

  const state = cloneState(rawState);
  if (state.status !== 'live') {
    throw new MatchEngineError(`Cannot submit decision when match is ${state.status}`);
  }
  const inn = state.innings[state.currentInnings - 1];
  if (inn.needsBatter || inn.needsBowler) {
    throw new MatchEngineError('Select batter/bowler before submitting delivery decisions');
  }
  if (!state.pendingDelivery) {
    state.pendingDelivery = createPendingDelivery(state.version + 1);
  }
  if (state.pendingDelivery.bowlingDecision) {
    throw new MatchEngineError('Bowling decision already submitted for this delivery', 409);
  }
  state.pendingDelivery.bowlingDecision = {
    type,
    line,
    length,
    submittedBy: String(userId),
    submittedAt: Date.now(),
  };

  if (state.pendingDelivery.battingDecision) {
    const batter = inn.batters[inn.strikerId];
    const bowler = inn.bowlers[inn.currentBowlerId];
    const outcome = resolveDeliveryOutcome(
      state.pendingDelivery.battingDecision.action,
      state.pendingDelivery.bowlingDecision,
      batter,
      bowler,
      rng
    );
    const { state: resolved } = processDelivery(state, {
      deliveryId: state.pendingDelivery.deliveryId,
      ...outcome,
    });
    resolved.pendingDelivery =
      resolved.status === 'live' ? createPendingDelivery(resolved.version + 1) : null;
    return { resolved: true, state: resolved };
  }

  state.version += 1;
  return { resolved: false, state };
}

module.exports = {
  ...module.exports,
  BATTING_ACTIONS,
  BOWLING_TYPES,
  BOWLING_LINES,
  BOWLING_LENGTHS,
  createPendingDelivery,
  resolveDeliveryOutcome,
  sanitizeEngineStateForClient,
  submitBattingDecision,
  submitBowlingDecision,
};


function authorizeDecision(match, user, decisionRole) {
  if (!user || user.role !== 'team') {
    throw new MatchEngineError(
      `Only the ${decisionRole} team representative can submit ${decisionRole} decisions`,
      403
    );
  }
  const state = match?.engineState;
  if (!state) {
    throw new MatchEngineError('Live match state not found', 404);
  }

  const battingSide =
    state.currentInnings === 1 ? state.batFirst : state.batFirst === 'A' ? 'B' : 'A';
  const targetSide = decisionRole === 'batting' ? battingSide : battingSide === 'A' ? 'B' : 'A';

  const expectedTeamId = String(targetSide === 'A' ? match.teamA : match.teamB);
  const repObj = targetSide === 'A' ? match.representatives?.teamA : match.representatives?.teamB;
  const expectedRepId = repObj?.userId ? String(repObj.userId) : null;

  const userId = String(user.id || user._id || '');
  const userTeamId = user.team ? String(user.team) : '';

  if (expectedRepId) {
    if (userId !== expectedRepId || userTeamId !== expectedTeamId) {
      throw new MatchEngineError(
        `Only the ${decisionRole} team representative can submit ${decisionRole} decisions`,
        403
      );
    }
    return true;
  }

  if (userTeamId !== expectedTeamId) {
    throw new MatchEngineError(
      `Only the ${decisionRole} team representative can submit ${decisionRole} decisions`,
      403
    );
  }
  return true;
}

module.exports = {
  ...module.exports,
  authorizeDecision,
};


function pickAutonomousPlayers(rawState) {
  let state = cloneState(rawState);
  const inn = state.innings[state.currentInnings - 1];

  if (inn.needsBatter) {
    const eligibleBatters = Object.values(inn.batters)
      .filter((b) => !b.out && b.playerId !== inn.strikerId && b.playerId !== inn.nonStrikerId)
      .sort((a, b) => (b.batting || 60) - (a.batting || 60));

    if (!inn.strikerId && eligibleBatters[0]) {
      state = selectIncomingBatter(state, eligibleBatters[0].playerId);
    }
    const updatedInn = state.innings[state.currentInnings - 1];
    if (!updatedInn.nonStrikerId && eligibleBatters[1]) {
      state = selectIncomingBatter(state, eligibleBatters[1].playerId);
    }
  }

  const innAfterBat = state.innings[state.currentInnings - 1];
  if (innAfterBat.needsBowler) {
    const maxBowlerBalls = getMaxBowlerOvers(getMatchOversLimit(state)) * 6;
    const eligibleBowlers = Object.values(innAfterBat.bowlers)
      .filter((b) => b.playerId !== innAfterBat.lastBowlerId && b.legalBalls < maxBowlerBalls)
      .sort((a, b) => (b.bowling || 60) - (a.bowling || 60));
    if (eligibleBowlers[0]) {
      state = selectNextBowler(state, eligibleBowlers[0].playerId);
    }
  }

  return state;
}

function chooseAutonomousBattingAction(state, rng = Math.random) {
  const inn = state.innings[state.currentInnings - 1];
  const r = rng();
  const maxLegalBalls = getMatchOversLimit(state) * 6;
  const ballsLeft = Math.max(1, maxLegalBalls - inn.legalBalls);
  const rrr =
    state.currentInnings === 2 && state.target
      ? ((state.target - inn.runs) / ballsLeft) * 6
      : 7.5;

  if (inn.wickets >= 7 && rrr < 9) {
    return r < 0.5 ? 'defensive' : 'normal';
  }
  if (rrr >= 10 || (inn.legalBalls >= 90 && inn.wickets < 6)) {
    return r < 0.45 ? 'aggressive' : r < 0.8 ? 'lofted' : 'drive';
  }
  if (r < 0.15) return 'defensive';
  if (r < 0.45) return 'normal';
  if (r < 0.65) return 'drive';
  if (r < 0.8) return 'sweep';
  return 'aggressive';
}

function chooseAutonomousBowlingPlan(state, rng = Math.random) {
  const inn = state.innings[state.currentInnings - 1];
  const bowler = inn.bowlers[inn.currentBowlerId];
  const type = (bowler?.bowling || 60) > 75 && rng() < 0.4 ? 'swing' : BOWLING_TYPES[Math.floor(rng() * BOWLING_TYPES.length)];
  const line = BOWLING_LINES[Math.floor(rng() * BOWLING_LINES.length)];
  const length = inn.legalBalls >= 96 && rng() < 0.5 ? 'yorker' : BOWLING_LENGTHS[Math.floor(rng() * BOWLING_LENGTHS.length)];
  return { type, line, length };
}

function stepAutonomousMatch(rawState, rng = Math.random) {
  let state = cloneState(rawState);
  if (state.status === 'completed' || state.status === 'admin_ended') {
    return state;
  }

  state = pickAutonomousPlayers(state);
  if (state.status !== 'live') {
    return state;
  }

  const inn = state.innings[state.currentInnings - 1];
  const batter = inn.batters[inn.strikerId];
  const bowler = inn.bowlers[inn.currentBowlerId];
  const batAction = chooseAutonomousBattingAction(state, rng);
  const bowlPlan = chooseAutonomousBowlingPlan(state, rng);

  const outcome = resolveDeliveryOutcome(batAction, bowlPlan, batter, bowler, rng);
  const deliveryId = state.pendingDelivery?.deliveryId || `auto-${Date.now()}-${state.version}`;
  const { state: nextState } = processDelivery(state, { deliveryId, ...outcome });
  nextState.pendingDelivery =
    nextState.status === 'live' ? createPendingDelivery(nextState.version + 1) : null;
  return nextState;
}

function runMatchToCompletion(rawState, rng = Math.random) {
  let state = cloneState(rawState);
  let guard = 0;
  while (state.status !== 'completed' && state.status !== 'admin_ended' && guard < 400) {
    state = stepAutonomousMatch(state, rng);
    guard += 1;
  }
  return state;
}

function computePotm(state) {
  let best = null;
  let bestScore = -1;
  for (const inn of state.innings || []) {
    for (const b of Object.values(inn.batters || {})) {
      const pts = (b.runs || 0) + (b.fours || 0) * 1 + (b.sixes || 0) * 2;
      if (pts > bestScore) {
        bestScore = pts;
        best = b.name;
      }
    }
    for (const bw of Object.values(inn.bowlers || {})) {
      const pts = (bw.wickets || 0) * 25 + (bw.maidens || 0) * 5;
      if (pts > bestScore) {
        bestScore = pts;
        best = bw.name;
      }
    }
  }
  return best || 'N/A';
}

function endMatchByAdmin(rawState) {
  const state = cloneState(rawState);
  if (state.status === 'completed' || state.status === 'admin_ended') {
    throw new MatchEngineError(`Match is already ${state.status}`);
  }
  state.status = 'admin_ended';
  state.autoplayActive = false;
  state.endedByAdmin = true;
  state.pendingDelivery = null;
  state.winnerSide = null;
  state.summary = 'Match ended by admin';
  state.version += 1;
  return state;
}

module.exports = {
  ...module.exports,
  pickAutonomousPlayers,
  chooseAutonomousBattingAction,
  chooseAutonomousBowlingPlan,
  stepAutonomousMatch,
  runMatchToCompletion,
  computePotm,
  endMatchByAdmin,
};
