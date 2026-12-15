import test from 'node:test';
import assert from 'node:assert/strict';
import { getHourWindow, getNextHourStartMs } from '../services/rateLimiterService';
import { signAuthToken, verifyAuthToken } from '../middleware/auth';

test('getHourWindow returns YYYY-MM-DDTHH UTC bucket', () => {
  const d = new Date('2026-12-15T06:42:19.123Z');
  assert.equal(getHourWindow(d), '2026-12-15T06');
});

test('getNextHourStartMs returns exact top of the next UTC hour', () => {
  const d = new Date('2026-12-15T06:42:19.123Z');
  const next = getNextHourStartMs(d);
  assert.equal(new Date(next).toISOString(), '2026-12-15T07:00:00.000Z');
});

test('JWT auth token round-trips user claims cleanly', () => {
  const user = {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'oliver.brown@domain.io',
    name: 'Oliver Brown',
    avatarUrl: 'https://example.com/avatar.png',
  };

  const token = signAuthToken(user);
  const decoded = verifyAuthToken(token);
  assert.deepEqual(decoded, user);
});
