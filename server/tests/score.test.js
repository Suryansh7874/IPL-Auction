const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { computeOverall } = require('../utils/score');

describe('computeOverall', () => {
  it('computes weighted overall score for a BAT player', () => {
    const score = computeOverall({
      role: 'BAT',
      batting: 90,
      bowling: 20,
      fielding: 80,
      experience: 85,
    });
    // 90*0.6 + 20*0.05 + 80*0.15 + 85*0.2 = 54 + 1 + 12 + 17 = 84
    assert.equal(score, 84);
  });

  it('computes weighted overall score for a BOWL player', () => {
    const score = computeOverall({
      role: 'BOWL',
      batting: 20,
      bowling: 90,
      fielding: 70,
      experience: 80,
    });
    // 20*0.05 + 90*0.6 + 70*0.15 + 80*0.2 = 1 + 54 + 10.5 + 16 = 81.5 -> 82
    assert.equal(score, 82);
  });

  it('falls back to AR weights for unknown roles', () => {
    const score = computeOverall({
      role: 'UNKNOWN',
      batting: 80,
      bowling: 80,
      fielding: 80,
      experience: 80,
    });
    assert.equal(score, 80);
  });
});
