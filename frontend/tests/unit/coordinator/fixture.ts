import assert from 'node:assert/strict';
import type { CommitRequest, CommitResult, Snapshot } from '../../../src/lib/library.ts';
import { StoryCoordinator, type Generator, type StoryStorage } from '../../../src/lib/coordinator.ts';
import type { DraftStorage } from '../../../src/lib/draft.ts';
import { blank } from '../support/story.ts';

export function deferred<T>()
{
  let resolve!: (value: T) => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Deliberately simulated storage for coordinator unit contracts. Actual durable
// Wails/SQLite operation is verified independently by Go and real browser tests.
export function createCoordinatorFixture(generate: Generator = async () => 'A provisional response.', draftStorage?: DraftStorage)
{
  let current = blank();
  let ids = 0;
  let readFailure = false;
  let dropResponse = false;
  let commitFailure = '';
  const writes: CommitRequest[] = [];
  const receipts = new Map<string, { request: string; result: CommitResult }>();
  const storage: StoryStorage = {
    list: async () => ({ schemaVersion: 4, epoch: current.epoch, adventures: [current.adventure] }),
    read: async (epoch, id) => {
      if (readFailure) throw new Error('read_failed');
      if (epoch !== current.epoch) throw new Error('wrong_epoch');
      assert.equal(id, current.adventure.id);
      return structuredClone(current);
    },
    commit: async request => {
      writes.push(structuredClone(request));
      if (commitFailure) throw new Error(commitFailure);
      if (request.epoch !== current.epoch) throw new Error('wrong_epoch');
      const old = receipts.get(request.operationId);
      if (old) {
        if (old.request !== JSON.stringify(request)) throw new Error('operation_id_conflict');
        return { ...old.result, replayed: true };
      }
      if (request.expectedVersion !== current.adventure.version) throw new Error('stale_version');
      const appended = request.kind === 'append_story_turn';
      if (!appended && current.turns.at(-1)?.id !== request.turnId) throw new Error('invalid_request');
      current = { ...current, adventure: { ...current.adventure, version: current.adventure.version + 1 }, turns: appended ? [...current.turns, structuredClone(request.turn)] : current.turns.slice(0, -1) };
      const result: CommitResult = { schemaVersion: 4, epoch: request.epoch, adventureId: request.adventureId, operationId: request.operationId, version: current.adventure.version, turnId: request.kind === 'append_story_turn' ? request.turn.id : request.turnId, replayed: false };
      receipts.set(request.operationId, { request: JSON.stringify(request), result });
      if (dropResponse) { dropResponse = false; throw new Error('lost_response'); }
      return result;
    }
  };
  const coordinator = new StoryCoordinator(blank(), { storage, draftStorage, generate, newId: () => `id-${++ids}` });
  return { coordinator, storage, writes, head: () => current, replace: (next: Snapshot) => { current = next; }, failRead: (fail: boolean) => { readFailure = fail; }, dropReply: () => { dropResponse = true; }, failCommit: (message: string) => { commitFailure = message; } };
}
