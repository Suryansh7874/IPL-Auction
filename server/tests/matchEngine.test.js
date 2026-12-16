const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  MatchEngineError,
  createInitialMatchState,
  processDelivery,
  selectIncomingBatter,
  selectNextBowler,
} = require('../services/matchEngine');

function makeXI(prefix) {
  return Array.from({ length: 11 }, (_, i) => ({
    _id: `${prefix}${i + 1}`,
    name: `${prefix.toUpperCase()} Player ${i + 1}`,
  }));
}

function setupMatch() {
  const teamA = { _id: 'teamA', name: 'Mumbai', shortName: 'MUM' };
  const teamB = { _id: 'teamB', name: 'Chennai', shortName: 'CHE' };
  const lineupA = { players: makeXI('a') };
  const lineupB = { players: makeXI('b') };
  return createInitialMatchState({
    teamA,
    teamB,
    lineupA,
    lineupB,
    tossWinnerId: 'teamA',
    tossDecision: 'bat',
    strikerId: 'a1',
    nonStrikerId: 'a2',
    openingBowlerId: 'b1',
  });
}

describe('T20 Match Engine', () => {
  it('1. handles normal scoring and dot balls', () => {
    let state = setupMatch();
    state = processDelivery(state, { deliveryId: 'd1', runs: 0 }).state;
    state = processDelivery(state, { deliveryId: 'd2', runs: 2 }).state;
    const inn = state.innings[0];
    assert.equal(inn.runs, 2);
    assert.equal(inn.legalBalls, 2);
    assert.equal(inn.overs, '0.2');
    assert.equal(inn.batters.a1.runs, 2);
    assert.equal(inn.batters.a1.balls, 2);
  });

  it('2. handles boundaries (4 and 6)', () => {
    let state = setupMatch();
    state = processDelivery(state, { deliveryId: 'd1', runs: 4 }).state;
    state = processDelivery(state, { deliveryId: 'd2', runs: 6 }).state;
    const inn = state.innings[0];
    assert.equal(inn.runs, 10);
    assert.equal(inn.batters.a1.fours, 1);
    assert.equal(inn.batters.a1.sixes, 1);
  });

  it('3. handles wides and no-balls without counting legal deliveries, and enforces no-ball dismissal rules', () => {
    let state = setupMatch();
    state = processDelivery(state, { deliveryId: 'w1', runs: 0, extraType: 'wide' }).state;
    state = processDelivery(state, { deliveryId: 'nb1', runs: 2, extraType: 'noball' }).state;
    const inn = state.innings[0];
    assert.equal(inn.legalBalls, 0);
    assert.equal(inn.runs, 4); // 1 wide + 1 nb + 2 batter runs
    assert.equal(inn.extras.wides, 1);
    assert.equal(inn.extras.noBalls, 1);
    assert.equal(inn.batters.a1.runs, 2);

    assert.throws(
      () => processDelivery(state, { deliveryId: 'nb2', runs: 0, extraType: 'noball', dismissal: 'bowled' }),
      MatchEngineError
    );
  });

  it('4. handles byes and leg-byes without charging bowler runs', () => {
    let state = setupMatch();
    state = processDelivery(state, { deliveryId: 'b1', runs: 2, extraType: 'bye' }).state;
    state = processDelivery(state, { deliveryId: 'lb1', runs: 1, extraType: 'legbye' }).state;
    const inn = state.innings[0];
    assert.equal(inn.runs, 3);
    assert.equal(inn.extras.byes, 2);
    assert.equal(inn.extras.legByes, 1);
    assert.equal(inn.bowlers.b1.runsConceded, 0);
    assert.equal(inn.batters.a1.runs, 0);
  });

  it('5. rotates strike on odd runs', () => {
    let state = setupMatch();
    assert.equal(state.innings[0].strikerId, 'a1');
    state = processDelivery(state, { deliveryId: 'd1', runs: 1 }).state;
    assert.equal(state.innings[0].strikerId, 'a2');
    assert.equal(state.innings[0].nonStrikerId, 'a1');
  });

  it('6. handles over completion, strike swap, and consecutive bowler restriction', () => {
    let state = setupMatch();
    for (let i = 1; i <= 6; i++) {
      state = processDelivery(state, { deliveryId: `o1_${i}`, runs: 0 }).state;
    }
    const inn = state.innings[0];
    assert.equal(inn.overs, '1.0');
    assert.equal(inn.bowlers.b1.maidens, 1);
    assert.equal(inn.needsBowler, true);
    assert.equal(inn.strikerId, 'a2'); // swapped at end of over

    assert.throws(() => selectNextBowler(state, 'b1'), MatchEngineError);
    state = selectNextBowler(state, 'b2');
    assert.equal(state.innings[0].currentBowlerId, 'b2');
  });

  it('7. handles wicket and incoming batsman selection', () => {
    let state = setupMatch();
    state = processDelivery(state, { deliveryId: 'w1', runs: 0, dismissal: 'caught' }).state;
    assert.equal(state.innings[0].wickets, 1);
    assert.equal(state.innings[0].needsBatter, true);
    assert.equal(state.innings[0].bowlers.b1.wickets, 1);

    state = selectIncomingBatter(state, 'a3');
    assert.equal(state.innings[0].strikerId, 'a3');
    assert.equal(state.innings[0].needsBatter, false);
  });

  it('8. transitions to 2nd innings after 10 wickets', () => {
    let state = setupMatch();
    for (let w = 1; w <= 10; w++) {
      state = processDelivery(state, { deliveryId: `allout_${w}`, runs: 0, dismissal: 'bowled' }).state;
      if (w < 10) {
        state = selectIncomingBatter(state, `a${w + 2}`);
      }
      if (w === 6) {
        state = selectNextBowler(state, 'b2');
      }
    }
    assert.equal(state.status, 'innings_break');
    assert.equal(state.currentInnings, 2);
    assert.equal(state.target, 1);
  });

  it('9 & 10. handles successful target chase and match completion', () => {
    let state = setupMatch();
    // Score 6 in 1st innings then all out
    state = processDelivery(state, { deliveryId: 's1', runs: 6 }).state;
    for (let w = 1; w <= 10; w++) {
      state = processDelivery(state, { deliveryId: `ao_${w}`, runs: 0, dismissal: 'bowled' }).state;
      if (w < 10) state = selectIncomingBatter(state, `a${w + 2}`);
      if (w === 5) state = selectNextBowler(state, 'b2');
    }
    assert.equal(state.target, 7);

    // Start 2nd innings
    state = selectIncomingBatter(state, 'b1');
    state = selectIncomingBatter(state, 'b2');
    state = selectNextBowler(state, 'a1');
    assert.equal(state.status, 'live');

    state = processDelivery(state, { deliveryId: 'c1', runs: 6 }).state;
    state = processDelivery(state, { deliveryId: 'c2', runs: 1 }).state;
    assert.equal(state.status, 'completed');
    assert.equal(state.winnerSide, 'B');
    assert.match(state.summary, /Chennai won by 10 wicket/);
  });

  it('11. prevents duplicate delivery submissions via deliveryId', () => {
    let state = setupMatch();
    const first = processDelivery(state, { deliveryId: 'dup1', runs: 4 });
    assert.equal(first.duplicate, false);
    const second = processDelivery(first.state, { deliveryId: 'dup1', runs: 4 });
    assert.equal(second.duplicate, true);
    assert.equal(second.state.innings[0].runs, 4);
  });
});
