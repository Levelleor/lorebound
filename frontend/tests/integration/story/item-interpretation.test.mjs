import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconstruct } from '../../../src/lib/story.ts';
import { browserFixture } from '../support/browser.mjs';
import { callLibrary, createAdventure, storyDocument } from '../support/library.mjs';
import { allowModelOrigin, isItemInterpretation, readRequestText, startModelServer } from '../support/model-server.mjs';

async function setup(t)
{
  const { base, newPage, verifyRestart } = await browserFixture(t, { allowProvider: true });
  const page = await newPage();
  page.setDefaultTimeout(8000);
  const adventureId = await createAdventure(page, base, 'The workshop');
  const { schemaVersion, epoch } = await callLibrary(page, 'List');
  const target = { schemaVersion, epoch, adventureId };
  const read = () => callLibrary(page, 'Read', target);
  const reply = { narration: 'Mara picks up the Hammer.', interpretation: () => ({ changes: [] }) };
  const model = await startModelServer(t, async (request, response) =>
  {
    allowModelOrigin(response, base);
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
    const body = JSON.parse(await readRequestText(request));
    const content = isItemInterpretation(body)
      ? JSON.stringify(await reply.interpretation()) : reply.narration;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] }));
  });
  const settings = await callLibrary(page, 'ReadConnections', { schemaVersion, epoch });
  await callLibrary(page, 'SaveConnections', { schemaVersion, epoch, expectedRevision: settings.revision,
    mode: 'local', activeProfileId: 'items', profiles: [{ id: 'items', name: 'Items fixture', kind: 'custom', model: 'items', baseUrl: model, timeoutMs: 5000 }] });
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' });
  const saved = () => page.getByText('✓ Saved', { exact: true }).waitFor();
  const generate = async (input = 'Mara stands in the workshop.') =>
  {
    await page.getByLabel('Story input', { exact: true }).fill(input);
    await button('Generate continuation').click();
  };
  const accept = async () => { await button('Accept turn').click(); await saved(); };
  const retry = button(/couldn.t identify the items/i);
  return { base, page, target, read, reply, button, saved, generate, accept, retry, verifyRestart };
}

function pickup(item)
{
  return { changes: [{ line: 'g1', item, holder: 'Mara' }] };
}

test('Stop, Discard and Story Retry leave only the accepted replacement item', async t =>
{
  const { reply, read, button, generate, accept, retry, page } = await setup(t);
  const blank = await read();
  const { promise, resolve } = Promise.withResolvers();
  reply.interpretation = () => promise;
  await generate();
  await page.getByText('Checking for item changes · Provisional · Not saved', { exact: true }).waitFor();
  await button('Stop generation').click();
  resolve(pickup('Hammer'));
  assert.deepEqual(await read(), blank);

  reply.interpretation = () => pickup('Hammer');
  await generate();
  await button('Discard').click();
  assert.deepEqual(await read(), blank);

  await generate();
  await button('Retry').waitFor();
  reply.narration = 'Mara picks up the Chisel.';
  reply.interpretation = () => pickup('Chisel');
  await button('Retry').click();
  await page.getByRole('region', { name: 'Proposed turn', exact: true }).getByText(reply.narration, { exact: true }).waitFor();
  assert.deepEqual(await read(), blank);
  await accept();
  const saved = await read();
  assert.deepEqual([...reconstruct(saved).inventory.values()].map(item => item.name), ['Chisel']);
  assert.equal(await retry.count(), 0);
});

test('Latest-message item retry survives another failure and saves against the original passage', async t =>
{
  const { reply, read, generate, accept, retry, page, verifyRestart } = await setup(t);
  reply.interpretation = () => ({ failure: 'Malformed output' });
  await generate();
  await accept();
  await page.getByRole('group', { name: 'Actions after continuation for turn 1' }).getByRole('button', { name: /couldn.t identify the items/i }).waitFor();
  const before = await read();
  assert.deepEqual(before.turns[0].events, []);
  const { promise: attempted, resolve: tried } = Promise.withResolvers();
  reply.interpretation = () => { tried(); return { failure: 'Still malformed' }; };
  await retry.click();
  await attempted;
  await page.waitForFunction(() => document.querySelector('button[aria-label^="Couldn"]')?.getAttribute('aria-busy') === 'false');
  assert.deepEqual(await read(), before);

  reply.interpretation = () => pickup('Hammer');
  await retry.click();
  await retry.waitFor({ state: 'detached' });
  const saved = await read();
  const [turn] = saved.turns;
  assert.equal(saved.adventure.version, before.adventure.version + 1);
  assert.deepEqual({ ...turn, events: [] }, before.turns[0]);
  assert.equal(turn.events.length, 2);
  assert.ok(turn.events.every(event => event.source.turnId === turn.id && event.source.passageId === turn.passages[1].id));
  assert.deepEqual([...reconstruct(saved).inventory.values()].map(item => item.name), ['Hammer']);
  await verifyRestart();
});

test('Reload and a newer accepted turn discard item failures, even while a retry is running', async t =>
{
  const { reply, read, generate, accept, retry, page, target, button } = await setup(t);
  reply.interpretation = () => ({ failure: 'Malformed output' });
  await generate();
  await accept();
  await retry.waitFor();
  const before = await read();
  await page.reload();
  await page.locator('.accepted-turn').waitFor();
  assert.equal(await retry.count(), 0);
  assert.deepEqual(await read(), before);

  await generate();
  await accept();
  const second = await read();
  const { promise: started, resolve: start } = Promise.withResolvers();
  const { promise: pending, resolve: finish } = Promise.withResolvers();
  reply.interpretation = () => { start(); return pending; };
  await retry.click();
  await started;
  const third = { schemaVersion: 1, id: 'other-turn', order: 3, events: [], passages: [
    { id: 'other-authored', source: 'authored', body: storyDocument('Ivo opens the blinds.') },
    { id: 'other-generated', source: 'generated', body: storyDocument('The light spills across the floor.') }
  ] };
  await callLibrary(page, 'Commit', { ...target, expectedVersion: second.adventure.version, operationId: 'other-save', kind: 'append_story_turn', turn: third });
  await page.evaluate(adventureId =>
  {
    const channel = new BroadcastChannel('lorebound-story-changes');
    channel.postMessage({ adventureId });
    channel.close();
  }, target.adventureId);
  await page.getByRole('region', { name: 'Accepted turn 3' }).waitFor();
  finish(pickup('Hammer'));
  await retry.waitFor({ state: 'detached' });
  assert.deepEqual((await read()).turns, [...second.turns, third]);
  await button('Undo turn 3').click();
  await button('Confirm Undo').click();
  await page.getByText('✓ Saved', { exact: true }).waitFor();
  assert.deepEqual((await read()).turns, second.turns);
  assert.equal(await retry.count(), 0);
});
