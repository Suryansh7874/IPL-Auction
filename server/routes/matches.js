
const express = require('express');
const Team = require('../models/Team');
const User = require('../models/User');
const Lineup = require('../models/Lineup');
const Match = require('../models/Match');
const { simulateMatch } = require('../utils/matchSim');
const {
  MatchEngineError,
  createInitialMatchState,
  selectIncomingBatter,
  selectNextBowler,
  sanitizeEngineStateForClient,
  submitBattingDecision,
  submitBowlingDecision,
  authorizeDecision,
} = require('../services/matchEngine');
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

    const [lA, lB] = await Promise.all([
      Lineup.findOne({ team: teamA }).populate('players bowlers'),
      Lineup.findOne({ team: teamB }).populate('players bowlers'),
    ]);

    if (!lA) {
      return res.status(400).json({
        message: `${tA.name} has not saved a lineup yet`,
      });
    }

    if (!lB) {
      return res.status(400).json({
        message: `${tB.name} has not saved a lineup yet`,
      });
    }

    const sim = simulateMatch(lA, lB, tA.name, tB.name);

    const match = await Match.create({
      teamA,
      teamB,
      batFirst: sim.batFirst,
      scoreA: sim.scoreA,
      scoreB: sim.scoreB,
      winner: sim.winner === 'A' ? teamA : teamB,
      summary: sim.summary,
      potm: sim.potm,
      ratings: sim.ratings,
    });

    emitRefresh();
    res.status(201).json(match);
  } catch (error) {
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
      strikerId,
      nonStrikerId,
      openingBowlerId,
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
      strikerId,
      nonStrikerId,
      openingBowlerId,
    });

    const representatives = {
      teamA: { userId: String(repA._id), username: repA.username },
      teamB: { userId: String(repB._id), username: repB.username },
    };
    engineState.representatives = representatives;

    const match = await Match.create({
      teamA,
      teamB,
      status: 'live',
      representatives,
      tossWinner,
      tossDecision,
      currentInnings: 1,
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

// POST /api/matches/:id/batter -> select incoming batsman
router.post('/:id/batter', requireAuth, requireAdmin, async (req, res) => {
  try {
    const match = await Match.findById(req.params.id);
    if (!match || !match.engineState) {
      return res.status(404).json({ message: 'Live match not found' });
    }
    const prevVersion = match.engineState.version;
    const nextState = selectIncomingBatter(match.engineState, req.body.batterId);

    const updated = await Match.findOneAndUpdate(
      { _id: match._id, 'engineState.version': prevVersion },
      { $set: buildMatchUpdate(nextState, match) },
      { new: true }
    );
    if (!updated) return res.status(409).json({ message: 'Concurrent update conflict' });

    emitRefresh();
    res.json({ matchId: updated._id, engineState: updated.engineState });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to select batter' });
  }
});

// POST /api/matches/:id/bowler -> select next bowler
router.post('/:id/bowler', requireAuth, requireAdmin, async (req, res) => {
  try {
    const match = await Match.findById(req.params.id);
    if (!match || !match.engineState) {
      return res.status(404).json({ message: 'Live match not found' });
    }
    const prevVersion = match.engineState.version;
    const nextState = selectNextBowler(match.engineState, req.body.bowlerId);

    const updated = await Match.findOneAndUpdate(
      { _id: match._id, 'engineState.version': prevVersion },
      { $set: buildMatchUpdate(nextState, match) },
      { new: true }
    );
    if (!updated) return res.status(409).json({ message: 'Concurrent update conflict' });

    emitRefresh();
    res.json({ matchId: updated._id, engineState: updated.engineState });
  } catch (error) {
    if (error instanceof MatchEngineError) {
      return res.status(error.status).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to select bowler' });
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

module.exports = router;
