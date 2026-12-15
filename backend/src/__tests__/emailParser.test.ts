import test from 'node:test';
import assert from 'node:assert/strict';
import { extractEmailsFromText, normalizeRecipientList } from '../utils/emailParser';

test('extractEmailsFromText parses CSV with headers, quotes, and duplicates', () => {
  const csv = [
    'name,email,company',
    '"Alice Smith",ALICE@example.com,Acme',
    'Bob,bob.jones@domain.io,Beta',
    'Duplicate,alice@example.com,Acme',
    'InvalidRow,not-an-email,Gamma',
    ',charlie+lead@sub.org,',
  ].join('\n');

  const result = extractEmailsFromText(csv);
  assert.deepEqual(result.emails, [
    'alice@example.com',
    'bob.jones@domain.io',
    'charlie+lead@sub.org',
  ]);
  assert.equal(result.invalidCount, 1);
});

test('extractEmailsFromText parses plain text newline/comma separated lists', () => {
  const txt = 'first@test.com, second@test.com\nthird@test.com\nfirst@test.com';
  const result = extractEmailsFromText(txt);
  assert.deepEqual(result.emails, ['first@test.com', 'second@test.com', 'third@test.com']);
});

test('normalizeRecipientList filters invalid addresses and deduplicates', () => {
  const result = normalizeRecipientList([
    '  USER@Example.COM ',
    'bad-email',
    'user@example.com',
    'second@example.org',
    '',
  ]);

  assert.deepEqual(result.emails, ['user@example.com', 'second@example.org']);
  assert.equal(result.invalidCount, 1);
});
