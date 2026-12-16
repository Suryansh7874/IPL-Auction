const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  MatchEngineError,
  createInitialMatchState,
  submitBattingDecision,
  submitBowlingDecision,
  sanitizeEngineStateForClient,
  resolveDeliveryOutcome,
  authorizeDecision,
} = require('../services/matchEngine');

function makeXI(prefix, bat = 70, bowl = 70) {
  return Array.from({ length: 11 }, (_, i) => ({
    _id: `${prefix}${i + 1}`,
    name: `${prefix.toUpperCase()} Player ${i + 1}`,
    batting: bat,
    bowling: bowl,
    experience: 60,
    overall: 70,
  }));
}

function setupCompetitiveMatch() {
  return createInitialMatchState({
    teamA: { _id: 'teamA', name: 'Mumbai', shortName: 'MUM' },
    teamB: { _id: 'teamB', name: 'Chennai', shortName: 'CHE' },
    lineupA: { players: makeXI('a', 85, 50) },
    lineupB: { players: makeXI('b', 60, 80) },
    tossWinnerId: 'teamA',
    tossDecision: 'bat',
    strikerId: 'a1',
    nonStrikerId: 'a2',
    openingBowlerId: 'b1',
  });
}

describe('Competitive Two-Team Match Engine', () => {
  it('does not resolve delivery until both batting and bowling decisions arrive', () => {
    let state = setupCompetitiveMatch();
    const first = submitBattingDecision(state, 'userA', 'aggressive');
    assert.equal(first.resolved, false);
    assert.equal(first.state.innings[0].legalBalls, 0);

    const sanitized = sanitizeEngineStateForClient(first.state);
    assert.equal(sanitized.pendingDelivery.battingSubmitted, true);
    assert.equal(sanitized.pendingDelivery.bowlingSubmitted, false);
    assert.equal(sanitized.pendingDelivery.battingDecision, undefined);

    const second = submitBowlingDecision(
      first.state,
      'userB',
      { type: 'fast', line: 'outside_off', length: 'good_length' },
      () => 0.5
    );
    assert.equal(second.resolved, true);
    assert.equal(second.state.innings[0].deliveries.length, 1);
  });

  it('rejects duplicate batting or bowling decisions for the same delivery', () => {
    let state = setupCompetitiveMatch();
    state = submitBattingDecision(state, 'userA', 'normal').state;
    assert.throws(() => submitBattingDecision(state, 'userA', 'drive'), MatchEngineError);
  });

  it('rejects invalid batting or bowling action enums', () => {
    const state = setupCompetitiveMatch();
    assert.throws(() => submitBattingDecision(state, 'userA', 'six_runs'), MatchEngineError);
    assert.throws(
      () => submitBowlingDecision(state, 'userB', { type: 'invalid', line: 'off_stump', length: 'yorker' }),
      MatchEngineError
    );
  });

  it('resolves outcomes server-side influenced by player attributes', () => {
    const strongBatter = { batting: 95 };
    const weakBowler = { bowling: 30 };
    const out1 = resolveDeliveryOutcome(
      'aggressive',
      { type: 'fast', line: 'middle_stump', length: 'short_ball' },
      strongBatter,
      weakBowler,
      () => 0.72
    );
    assert.ok(['none', 'wide', 'noball'].includes(out1.extraType));
    assert.ok([0, 1, 2, 3, 4, 6].includes(out1.runs));
  });
});


describe('Representative Decision Authorization', () => {
  const objId = (hex) => ({ toString: () => hex });
  const match = {
    teamA: objId('teamA'),
    teamB: objId('teamB'),
    representatives: {
      teamA: { userId: objId('userA'), username: 'mum' },
      teamB: { userId: objId('userB'), username: 'che' },
    },
    engineState: {
      currentInnings: 1,
      batFirst: 'A',
    },
  };
  const userA = { id: 'userA', role: 'team', team: 'teamA' };
  const userB = { id: 'userB', role: 'team', team: 'teamB' };
  const admin = { id: 'admin1', role: 'admin', team: null };

  it('allows Team A rep to bat and Team B rep to bowl in Innings 1', () => {
    assert.equal(authorizeDecision(match, userA, 'batting'), true);
    assert.equal(authorizeDecision(match, userB, 'bowling'), true);
    assert.throws(() => authorizeDecision(match, userB, 'batting'), MatchEngineError);
    assert.throws(() => authorizeDecision(match, userA, 'bowling'), MatchEngineError);
    assert.throws(() => authorizeDecision(match, admin, 'batting'), MatchEngineError);
  });

  it('swaps batting and bowling authorization in Innings 2', () => {
    const inn2Match = {
      ...match,
      engineState: { currentInnings: 2, batFirst: 'A' },
    };
    assert.equal(authorizeDecision(inn2Match, userB, 'batting'), true);
    assert.equal(authorizeDecision(inn2Match, userA, 'bowling'), true);
    assert.throws(() => authorizeDecision(inn2Match, userA, 'batting'), MatchEngineError);
    assert.throws(() => authorizeDecision(inn2Match, userB, 'bowling'), MatchEngineError);
  });
});
