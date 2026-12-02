import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentToText } from '../../../src/lib/story.ts';
import { StoryCoordinator } from '../../../src/lib/coordinator.ts';
import { blank, turn } from '../support/story.ts';
import { createCoordinatorFixture, deferred } from './fixture.ts';

async function acceptInput(coordinator: StoryCoordinator, input: string)
{
  coordinator.setInput(input);
  await coordinator.generate();
  await coordinator.accept();
  assert.equal(coordinator.state.phase, 'idle');
}

test('IDEA-0004/R07–R08: confirmed Undo reconstructs the prefix and continues with a new turn in the same adventure', async () =>
{
  let history: string[] = [];
  const f = createCoordinatorFixture(async request => { history = request.history; return `Continuation for ${request.input}`; });
  await acceptInput(f.coordinator, 'First accepted passage');
  await acceptInput(f.coordinator, 'Original second passage');
  const original = structuredClone(f.head());
  f.coordinator.setInput('Unfinished next input');
  f.coordinator.requestUndo();
  assert.equal(f.coordinator.state.phase, 'undo-ready');
  assert.equal(f.writes.length, 2, 'Preparing Undo never writes');
  f.coordinator.setInput('Blocked typing');
  await f.coordinator.generate();
  await f.coordinator.accept();
  assert.equal(f.coordinator.state.input, 'Unfinished next input');
  assert.equal(f.writes.length, 2);
  f.coordinator.discard();
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.deepEqual(f.head(), original);
  f.coordinator.requestUndo();
  await f.coordinator.confirmUndo();
  assert.equal(f.coordinator.state.snapshot.adventure.id, original.adventure.id);
  assert.equal(f.head().adventure.version, 3);
  assert.deepEqual(f.head().turns, original.turns.slice(0, 1));
  assert.deepEqual(f.coordinator.state.projection.passages, original.turns[0].passages);
  assert.equal(f.coordinator.state.input, 'Unfinished next input');
  await acceptInput(f.coordinator, 'Different second passage');
  assert.equal(f.head().adventure.version, 4);
  assert.equal(f.head().turns[1].order, 2);
  assert.notEqual(f.head().turns[1].id, original.turns[1].id);
  assert.deepEqual(history, original.turns[0].passages.map(passage => documentToText(passage.body)));
  assert.equal(JSON.stringify(f.head()).includes('Original second passage'), false);
  for (let i = 0; i < 2; ++i)
  {
    f.coordinator.requestUndo();
    await f.coordinator.confirmUndo();
  }
  assert.deepEqual(f.head().turns, []);
  assert.equal(f.head().adventure.version, 6);
  f.coordinator.requestUndo();
  await f.coordinator.confirmUndo();
  assert.equal(f.writes.length, 6, 'Baseline has no earlier turn');
  f.coordinator.dispose();
});

test('IDEA-0004/R10: lost Undo reply recovers the same deletion after a newer continuation without removing that turn', async () =>
{
  const f = createCoordinatorFixture();
  await acceptInput(f.coordinator, 'One');
  await acceptInput(f.coordinator, 'Two');
  f.coordinator.setInput('Keep unfinished input');
  f.coordinator.requestUndo();
  f.dropReply();
  await f.coordinator.confirmUndo();
  assert.equal(f.coordinator.state.phase, 'uncertain');
  const request = structuredClone(f.writes.at(-1));
  f.coordinator.requestUndo();
  await f.coordinator.confirmUndo();
  await f.coordinator.generate();
  assert.equal(f.writes.length, 3);
  f.replace({ ...f.head(), adventure: { ...f.head().adventure, version: 4 }, turns: [...f.head().turns, turn(2, 'new-future')] });
  await f.coordinator.retrySave();
  assert.deepEqual(f.writes.at(-1), request);
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.coordinator.state.snapshot.turns.at(-1)!.id, 'turn-new-future');
  assert.equal(f.coordinator.state.input, 'Keep unfinished input');
  assert.equal(f.head().adventure.version, 4);
  f.coordinator.dispose();
});

test('IDEA-0004/R10: failed Undo refetch remains uncertain and uses the original receipt', async () =>
{
  const f = createCoordinatorFixture();
  await acceptInput(f.coordinator, 'One');
  f.coordinator.requestUndo();
  f.failRead(true);
  await f.coordinator.confirmUndo();
  assert.equal(f.coordinator.state.phase, 'uncertain');
  assert.equal(f.head().turns.length, 0);
  f.failRead(false);
  await f.coordinator.retrySave();
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.head().adventure.version, 2);
  assert.deepEqual(f.writes[1], f.writes[2]);
  f.coordinator.dispose();
});

test('IDEA-0004/R10: stale equal-count Undo refetches without automatically removing the new future', async () =>
{
  const f = createCoordinatorFixture();
  await acceptInput(f.coordinator, 'Original first turn');
  f.coordinator.setInput('Keep this input');
  f.coordinator.requestUndo();
  f.replace({ ...f.head(), adventure: { ...f.head().adventure, version: 3 }, turns: [turn(1, 'replacement')] });
  await f.coordinator.confirmUndo();
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.coordinator.state.undoTurn, null);
  assert.match(f.coordinator.state.error, /saved story or library changed/);
  assert.equal(f.coordinator.state.input, 'Keep this input');
  assert.equal(f.head().turns[0].id, 'turn-replacement');
  assert.equal(f.writes.length, 2);
  await f.coordinator.confirmUndo();
  assert.equal(f.writes.length, 2);
  f.coordinator.requestUndo();
  await f.coordinator.confirmUndo();
  assert.notEqual(f.writes[1].operationId, f.writes[2].operationId);
  assert.equal(f.head().turns.length, 0);
  f.coordinator.dispose();
});

test('IDEA-0004/R10: original append receipt after later Undo resolves current canon without resurrecting the removed turn', async () =>
{
  const f = createCoordinatorFixture();
  f.coordinator.setInput('Accepted then removed elsewhere');
  await f.coordinator.generate();
  f.dropReply();
  await f.coordinator.accept();
  const originalRequest = structuredClone(f.writes[0]);
  f.replace({ ...f.head(), adventure: { ...f.head().adventure, version: 2 }, turns: [] });
  await f.coordinator.retrySave();
  assert.deepEqual(f.writes[1], originalRequest);
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.deepEqual(f.coordinator.state.snapshot.turns, []);
  assert.match(f.coordinator.state.notice, /later undone/);
  f.coordinator.dispose();
});

test('IDEA-0004/R10: Undo flushes pending input without consuming the latest saved draft', async () =>
{
  let text = '';
  const f = createCoordinatorFixture(undefined, {
    readDraft: async request => ({ ...request, text }),
    saveDraft: async request => { text = request.text; return request; }
  });
  await f.coordinator.draft!.restore();
  await acceptInput(f.coordinator, 'One');
  f.coordinator.setInput('Do not consume this input');
  f.coordinator.requestUndo();
  await f.coordinator.confirmUndo();
  assert.equal(f.coordinator.state.input, 'Do not consume this input');
  assert.equal(text, 'Do not consume this input');
  assert.equal(f.coordinator.state.draftStatus, 'saved');
  assert.equal(f.head().turns.length, 0);
  f.coordinator.dispose();
});

test('IDEA-0004/R12: Undo cannot bypass generating, provisional or unsupported-history states', async () =>
{
  const gate = deferred<string>();
  const f = createCoordinatorFixture(() => gate.promise);
  f.coordinator.setInput('In progress');
  const generating = f.coordinator.generate();
  f.coordinator.requestUndo();
  assert.equal(f.coordinator.state.phase, 'generating');
  gate.resolve('Provisional');
  await generating;
  f.coordinator.requestUndo();
  assert.equal(f.coordinator.state.phase, 'ready');
  assert.equal(f.writes.length, 0);
  f.coordinator.dispose();
});

test('DEV-003E: exhausted version budget rejects Undo preparation without an uncaught error', () =>
{
  const f = createCoordinatorFixture();
  const snapshot = { ...blank(), adventure: { ...blank().adventure, version: Number.MAX_SAFE_INTEGER }, turns: [turn(1)] };
  const coordinator = new StoryCoordinator(snapshot, { storage: f.storage });
  assert.doesNotThrow(() => coordinator.requestUndo());
  assert.equal(coordinator.state.undoTurn, null);
  assert.match(coordinator.state.error, /version limit/);
  assert.equal(f.writes.length, 0);
  coordinator.dispose();
  f.coordinator.dispose();
});
