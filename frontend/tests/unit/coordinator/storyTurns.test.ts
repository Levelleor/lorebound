import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot, type CommitResult } from '../../../src/lib/library.ts';
import { StoryCoordinator } from '../../../src/lib/coordinator.ts';
import type { Draft } from '../../../src/lib/draft.ts';
import { blank, turn } from '../support/story.ts';
import { createCoordinatorFixture, deferred } from './fixture.ts';

test('IDEA-0005/R05: acceptance waits for the active draft save before consuming its input', async () =>
{
  const write = deferred<Draft>();
  let saved: Draft | null = null;
  const f = createCoordinatorFixture(undefined, {
    readDraft: async request => ({ ...request, text: '' }),
    saveDraft: request =>
    {
      saved = request;
      return write.promise;
    }
  });
  f.coordinator.setInput('Accept only after the draft write settles.');
  await f.coordinator.generate();
  const accepting = f.coordinator.accept();
  assert.equal(f.coordinator.state.phase, 'saving');
  assert.equal(f.writes.length, 0);
  write.resolve(saved!);
  await accepting;
  assert.equal(f.writes.length, 1);
  assert.equal(f.coordinator.state.input, '');
  assert.equal(f.coordinator.state.draftStatus, 'saved');
  f.coordinator.dispose();
});

test('IDEA-0005/R05: uncertain canonical recovery never resaves consumed input', async () =>
{
  let saves = 0;
  const f = createCoordinatorFixture(undefined, {
    readDraft: async request => ({ ...request, text: '' }),
    saveDraft: async () =>
    {
      ++saves;
      throw new Error('draft_response_lost');
    }
  });
  f.coordinator.setInput('Recover the same accepted turn.');
  await f.coordinator.generate();
  f.dropReply();
  await f.coordinator.accept();
  assert.equal(f.coordinator.state.phase, 'uncertain');
  assert.equal(f.head().adventure.version, 1);
  await f.coordinator.retrySave();
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.head().adventure.version, 1);
  assert.equal(saves, 1, 'A recovery retry must not recreate a draft after its canonical write');
  f.coordinator.dispose();
});

test('IDEA-0005/R06: stale canonical recovery retains available input after shared draft consumption', async () =>
{
  const f = createCoordinatorFixture(undefined, {
    readDraft: async request => ({ ...request, text: '' }),
    saveDraft: async request => request
  });
  f.coordinator.setInput('The losing tab keeps this text.');
  await f.coordinator.generate();
  f.replace({ ...blank(), adventure: { ...blank().adventure, version: 1 }, turns: [turn(1, 'winner')] });
  await f.coordinator.accept();
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.coordinator.state.input, 'The losing tab keeps this text.');
  await f.coordinator.refresh();
  assert.equal(f.coordinator.state.input, 'The losing tab keeps this text.');
  f.coordinator.dispose();
});

test('IDEA-0039/R06: unknown required-core history is preserved as read-only prose and blocks generation', async () => {
  const snapshot = { ...blank(), adventure: { ...blank().adventure, version: 1 }, turns: [turn(1)] };
  snapshot.turns[0].events = [{ schemaVersion: 9, id: 'effect', order: 1, domainOwner: 'core', type: 'future', source: { turnId: 'turn-1', passageId: 'generated-1', origin: 'generated' }, payload: {} }];
  const before = JSON.stringify(snapshot);
  const f = createCoordinatorFixture();
  const coordinator = new StoryCoordinator(readSnapshot(snapshot), { storage: f.storage, generate: async () => { assert.fail('No generation with incompatible history'); } });
  assert.equal(coordinator.state.phase, 'blocked');
  assert.equal(coordinator.state.projection.passages.length, 2);
  assert.match(coordinator.state.error, /read-only/);
  await coordinator.generate(); await coordinator.accept();
  assert.deepEqual(f.writes, []);
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(new StoryCoordinator(blank(), { storage: f.storage }).state.phase, 'idle', 'Other adventures remain available');
});

test('IDEA-0002/R01–R02: Story stays provisional until one explicit acceptance; narrator receives no internal IDs', async () => {
  let observed;
  const f = createCoordinatorFixture(async request => { observed = request; return 'A response.'; });
  f.coordinator.setInput('The moon becomes a library.\n\nAn impossible authorial declaration.');
  await f.coordinator.generate();
  assert.equal(f.coordinator.state.phase, 'ready');
  assert.deepEqual(observed, { input: f.coordinator.state.input, history: [] });
  assert.equal(f.head().adventure.version, 0);
  await f.coordinator.generate();
  assert.equal(f.writes.length, 0, 'Another Send cannot accept the pending candidate');
  const candidate = f.coordinator.state.candidate!;
  assert.notEqual(candidate.passages[0].id, candidate.passages[1].id);
  assert.deepEqual(candidate.events, []);
  await f.coordinator.accept();
  assert.equal(f.writes.length, 1);
  assert.equal(f.coordinator.state.snapshot.adventure.version, 1);
  assert.equal(f.coordinator.state.input, '');
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.deepEqual(f.coordinator.state.snapshot.turns[0], candidate);
});

test('IDEA-0044/R05: Stop prevents even an abort-ignoring late response from becoming a candidate', async () => {
  const late = deferred<string>();
  let signal: AbortSignal | undefined;
  const f = createCoordinatorFixture(async (_request, nextSignal) => { signal = nextSignal; return late.promise; });
  f.coordinator.setInput('Keep this text.');
  const generation = f.coordinator.generate();
  assert.equal(f.coordinator.state.phase, 'generating');
  f.coordinator.stop();
  assert.equal(signal!.aborted, true);
  late.resolve('Too late.');
  await generation;
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.coordinator.state.candidate, null);
  assert.equal(f.coordinator.state.input, 'Keep this text.');
  assert.equal(f.writes.length, 0);
});

test('IDEA-0039/R05: Discard preserves authored text and never stores candidate prose', async () => {
  const f = createCoordinatorFixture();
  f.coordinator.setInput('Authored text.'); await f.coordinator.generate();
  f.coordinator.discard(); await f.coordinator.accept();
  assert.equal(f.coordinator.state.input, 'Authored text.');
  assert.equal(f.coordinator.state.candidate, null);
  assert.equal(f.head().adventure.version, 0);
  assert.equal(f.writes.length, 0);
});

test('IDEA-0044/R04: rejected generation, malformed output and invalid input preserve canon and player text', async () => {
  for (const generate of [async () => { throw new Error('simulated_provider_failure'); }, async () => '', async () => 'x'.repeat(20001)]) {
    const f = createCoordinatorFixture(generate);
    f.coordinator.setInput('Preserve this.'); await f.coordinator.generate();
    assert.equal(f.coordinator.state.phase, 'idle');
    assert.equal(f.coordinator.state.input, 'Preserve this.');
    assert.match(f.coordinator.state.error, /could not be prepared/);
    assert.equal(f.writes.length, 0);
  }
  const f = createCoordinatorFixture(async () => { assert.fail('Blank input cannot generate'); });
  f.coordinator.setInput('   '); await f.coordinator.generate();
  assert.match(f.coordinator.state.error, /Enter a story/);
});

test('IDEA-0044/R08: lost response retries identical frozen operation and reads newer canon than original receipt', async () => {
  const f = createCoordinatorFixture();
  f.coordinator.setInput('First.'); await f.coordinator.generate();
  f.dropReply(); await f.coordinator.accept();
  assert.equal(f.coordinator.state.phase, 'uncertain');
  assert.equal(f.head().adventure.version, 1);
  const request = structuredClone(f.writes[0]);
  f.coordinator.setInput('Cannot replace uncertain request.');
  f.coordinator.discard(); await f.coordinator.generate();
  assert.equal(f.coordinator.state.input, 'First.');
  f.replace({ ...f.head(), adventure: { ...f.head().adventure, version: 2 }, turns: [...f.head().turns, turn(2, 'other-tab')] });
  await f.coordinator.retrySave();
  assert.deepEqual(f.writes, [request, request]);
  assert.equal(f.coordinator.state.snapshot.adventure.version, 2);
  assert.equal(f.coordinator.state.snapshot.turns.length, 2);
});

test('IDEA-0044/R08: successful commit followed by read failure remains recoverable without a duplicate', async () => {
  const f = createCoordinatorFixture();
  f.coordinator.setInput('First.'); await f.coordinator.generate();
  f.failRead(true); await f.coordinator.accept();
  assert.equal(f.coordinator.state.phase, 'uncertain');
  assert.equal(f.coordinator.state.input, 'First.');
  assert.equal(f.coordinator.canRefresh, false);
  f.failRead(false); await f.coordinator.retrySave();
  assert.deepEqual(f.writes[0], f.writes[1]);
  assert.equal(f.head().turns.length, 1);
  assert.equal(f.coordinator.state.phase, 'idle');
});

test('IDEA-0044/R07: stale version and epoch reject, refetch and require deliberate fresh generation', async () => {
  for (const epochChange of [false, true]) {
    const f = createCoordinatorFixture();
    f.coordinator.setInput('Retain local input.'); await f.coordinator.generate();
    f.replace(epochChange ? { ...blank(), epoch: 'new-epoch' } : { ...blank(), adventure: { ...blank().adventure, version: 1 }, turns: [turn(1, 'other')] });
    await f.coordinator.accept();
    assert.equal(f.coordinator.state.phase, 'idle');
    assert.equal(f.coordinator.state.candidate, null);
    assert.equal(f.coordinator.state.input, 'Retain local input.');
    assert.match(f.coordinator.state.error, /changed/);
    assert.equal(f.writes.length, 1);
    assert.equal(f.coordinator.state.snapshot.epoch, f.head().epoch);
    await f.coordinator.accept();
    assert.equal(f.writes.length, 1, 'Conflict is never automatically rebased or resubmitted');
    await f.coordinator.generate(); await f.coordinator.accept();
    assert.notEqual(f.writes[0].operationId, f.writes[1].operationId);
    assert.equal(f.coordinator.state.phase, 'idle');
  }
});

test('IDEA-0044/R07–R09: failed conflict refetch blocks new writes until authoritative refresh succeeds', async () => {
  const f = createCoordinatorFixture();
  f.coordinator.setInput('Local text.'); await f.coordinator.generate();
  f.replace({ ...blank(), adventure: { ...blank().adventure, version: 1 }, turns: [turn(1, 'winner')] });
  f.failRead(true); await f.coordinator.accept();
  assert.equal(f.coordinator.state.phase, 'blocked');
  await f.coordinator.generate(); await f.coordinator.accept();
  assert.equal(f.writes.length, 1);
  f.failRead(false); await f.coordinator.refresh();
  assert.equal(f.coordinator.state.phase, 'idle');
  assert.equal(f.coordinator.state.input, 'Local text.');
  assert.equal(f.coordinator.state.snapshot.adventure.version, 1);
});

test('IDEA-0044/R05: disposing a workspace ignores late generation and save replies', async () => {
  const lateGeneration = deferred<string>();
  const f = createCoordinatorFixture(async () => lateGeneration.promise);
  f.coordinator.setInput('Input.');
  const generated = f.coordinator.generate();
  f.coordinator.dispose(); lateGeneration.resolve('Late.'); await generated;
  assert.equal(f.coordinator.state.candidate, null);
  assert.equal(f.writes.length, 0);
  const lateSave = deferred<CommitResult>();
  const g = createCoordinatorFixture();
  const original = g.storage.commit;
  g.storage.commit = async request => { const result = await original(request); await lateSave.promise; return result; };
  g.coordinator.setInput('Saved input.'); await g.coordinator.generate();
  const saved = g.coordinator.accept();
  g.coordinator.dispose();
  lateSave.resolve({} as CommitResult); await saved;
  assert.equal(g.head().turns.length, 1, 'Disposal cannot undo a durable commit');
  assert.equal(g.coordinator.state.phase, 'saving', 'Disposed state is never republished');
});
