import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionSaveRecovery } from '../../src/lib/saveRecovery.ts';
import { schemaVersion, type CommitRequest } from '../../src/lib/library.ts';
import { plainTextToDocument } from '../../src/lib/story.ts';
import { memoryStorage } from './support/storage.ts';
import { turn } from './support/story.ts';

test('DEV-003I: malformed, incompatible and foreign records fail closed and protect unresolved requests', () =>
{
  const { records, storage } = memoryStorage();
  const journal = new SessionSaveRecovery(() => storage);
  const pending: CommitRequest = {
    schemaVersion, epoch: 'epoch', operationId: 'operation-1', adventureId: 'story', expectedVersion: 3,
    kind: 'append_story_turn', turn: turn(4)
  };
  journal.save(pending);
  const [[key, original]] = records;
  const record = JSON.parse(original);
  const invalid = [
    'bad json', JSON.stringify({ ...record, version: 2 }),
    JSON.stringify({ ...record, request: { ...record.request, adventureId: 'other' } }),
    JSON.stringify({ ...record, request: { ...record.request, schemaVersion: 999 } }),
    JSON.stringify({ ...record, request: { ...record.request, unexpected: true } }),
    JSON.stringify({ ...record, request: { ...record.request, expectedVersion: -1 } })
  ];
  const edit = {
    schemaVersion, epoch: 'epoch', operationId: 'edit', adventureId: 'story', expectedVersion: 3,
    kind: 'edit_authored_passage', turnId: 'turn-1', passageId: 'authored-1', body: plainTextToDocument('An edit')
  };
  for (const later of [['keep'], ['truncate'], null, 0, {}, 'other'])
  {
    invalid.push(JSON.stringify({ version: 1, request: { ...edit, later } }));
  }
  for (const encoded of invalid)
  {
    records.set(key, encoded);
    assert.throws(() => journal.load('story'));
    assert.equal(records.get(key), encoded);
  }
  records.set(key, original);
  const request = journal.load('story')!;
  assert.deepEqual(request, pending);
  assert.equal(journal.load('other'), null);
  assert.throws(() => journal.save({ ...request, operationId: 'different' }), /conflict/);
  assert.throws(() => journal.clear({ ...request, operationId: 'different' }), /conflict/);
  assert.deepEqual(journal.load('story'), request);
});
