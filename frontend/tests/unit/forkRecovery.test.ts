import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionForkRecovery, type ForkAttempt } from '../../src/lib/forkRecovery.ts';
import { schemaVersion } from '../../src/lib/library.ts';
import { memoryStorage } from './support/storage.ts';

test('DEV-003J: malformed and foreign records fail closed and protect the original request', () =>
{
  const { records, storage } = memoryStorage();
  const journal = new SessionForkRecovery(() => storage);
  const pending: ForkAttempt = {
    request: {
      schemaVersion, epoch: 'epoch', operationId: 'operation-1', sourceAdventureId: 'source', expectedVersion: 3,
      turnId: 'turn-2', adventureId: 'destination', title: 'Fork'
    },
    turnOrder: 2
  };
  journal.save(pending);
  const [[key, encoded]] = records;
  const record = JSON.parse(encoded);
  assert.deepEqual(Object.keys(record.attempt).sort(), ['request', 'turnOrder']);
  const invalid = [
    '', '{', 'null', 'x'.repeat(8001), JSON.stringify({ ...record, version: 2 }),
    JSON.stringify({ ...record, extra: true }), JSON.stringify({ ...record, attempt: { ...record.attempt, turnOrder: 0 } }),
    JSON.stringify({ ...record, attempt: { ...record.attempt, turnOrder: 4 } }),
    ...[
      { sourceAdventureId: 'foreign' }, { adventureId: 'source' }, { operationId: '?' }, { turnId: null },
      { title: '' }, { title: '\ud800' }, { title: 'x'.repeat(161) }, { schemaVersion: 3 },
      { expectedVersion: 0 }, { expectedVersion: 1.5 }, { expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      { epoch: '' }, { extra: true }
    ].map(delta => JSON.stringify({ ...record, attempt: { ...record.attempt, request: { ...record.attempt.request, ...delta } } }))
  ];
  for (const value of invalid)
  {
    records.set(key, value);
    assert.throws(() => journal.load('source'));
    assert.equal(records.get(key), value);
  }
  records.set(key, encoded);
  const attempt = journal.load('source')!;
  assert.equal(Object.isFrozen(attempt.request), true);
  assert.throws(() => journal.save({ ...attempt, request: { ...attempt.request, operationId: 'different' } }));
  assert.throws(() => journal.clear({ ...attempt, request: { ...attempt.request, operationId: 'different' } }));
  assert.equal(records.get(key), encoded);
});
