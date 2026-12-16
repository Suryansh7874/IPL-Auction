const Team = require('../models/Team');
const Lineup = require('../models/Lineup');
const Match = require('../models/Match');
const {
  createInitialMatchState,
  runMatchToCompletion,
  computePotm,
  MatchEngineError,
} = require('./matchEngine');

class UserError extends Error {}

// Simulates a complete T20 match using the authoritative matchEngine and saves full scorecard
async function playMatch(teamAId, teamBId, extra = {}) {
  const [tA, tB] = await Promise.all([Team.findById(teamAId), Team.findById(teamBId)]);
  if (!tA || !tB) throw new UserError('Team not found');

  const [lA, lB] = await Promise.all([
    Lineup.findOne({ team: teamAId }).populate('players bowlers'),
    Lineup.findOne({ team: teamBId }).populate('players bowlers'),
  ]);
  if (!lA || lA.players.length < 11) {
    throw new UserError(`${tA.name} must have a saved 11-player lineup`);
  }
  if (!lB || lB.players.length < 11) {
    throw new UserError(`${tB.name} must have a saved 11-player lineup`);
  }

  const tossWinnerId = Math.random() < 0.5 ? tA._id : tB._id;
  const tossDecision = Math.random() < 0.5 ? 'bat' : 'bowl';

  let engineState;
  try {
    engineState = createInitialMatchState({
      teamA: tA,
      teamB: tB,
      lineupA: lA,
      lineupB: lB,
      tossWinnerId,
      tossDecision,
    });
  } catch (err) {
    if (err instanceof MatchEngineError) throw new UserError(err.message);
    throw err;
  }

  const finalState = runMatchToCompletion(engineState);
  const inn1 = finalState.innings[0];
  const inn2 = finalState.innings[1];
  const scoreFirst = { runs: inn1.runs, wkts: inn1.wickets, overs: inn1.overs };
  const scoreSecond = { runs: inn2.runs, wkts: inn2.wickets, overs: inn2.overs };
  const scoreA = finalState.batFirst === 'A' ? scoreFirst : scoreSecond;
  const scoreB = finalState.batFirst === 'B' ? scoreFirst : scoreSecond;
  const potm = computePotm(finalState);

  return Match.create({
    teamA: teamAId,
    teamB: teamBId,
    status: 'completed',
    tossWinner: tossWinnerId,
    tossDecision,
    currentInnings: 2,
    target: finalState.target,
    batFirst: finalState.batFirst,
    scoreA,
    scoreB,
    winner: finalState.winnerSide === 'A' ? teamAId : finalState.winnerSide === 'B' ? teamBId : null,
    summary: finalState.summary,
    potm,
    engineState: finalState,
    ...extra,
  });
}

module.exports = { playMatch, UserError };
