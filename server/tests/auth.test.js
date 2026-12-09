const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-unit-tests';

const { validatePassword } = require('../utils/password');
const { signToken, readToken } = require('../utils/token');

describe('password validation', () => {
  it('rejects short passwords', () => {
    const err = validatePassword('12345');
    assert.ok(err);
  });

  it('accepts valid passwords', () => {
    const err = validatePassword('strongpass123');
    assert.equal(err, null);
  });
});

describe('JWT token utilities', () => {
  it('signs and verifies a user token', () => {
    const token = signToken({ _id: 'u1', role: 'team', tokenVersion: 2 });
    const payload = readToken(token);
    assert.equal(payload.id, 'u1');
    assert.equal(payload.v, 2);
  });
});
