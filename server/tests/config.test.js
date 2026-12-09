const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { STARTING_PURSE } = require('../config');

describe('config', () => {
  it('sets STARTING_PURSE to 125 Cr (12500 lakh)', () => {
    assert.equal(STARTING_PURSE, 12500);
  });
});
