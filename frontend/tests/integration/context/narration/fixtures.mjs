import { browserFixture } from '../../support/browser.mjs';
import { callLibrary, createAdventure } from '../../support/library.mjs';
import { allowModelOrigin, readRequestText, replyWithNoItemChanges, startModelServer } from '../../support/model-server.mjs';

export async function openNarration(t, browserType)
{
  const { base, artifacts, newPage, verifyRestart } = await browserFixture(t, { browserType, allowProvider: true });
  const requests = [];
  let finishStream = () => {};
  const origin = await startModelServer(t, async (request, response) =>
  {
    allowModelOrigin(response, base);
    if (request.method === 'OPTIONS')
    {
      response.writeHead(204).end();
      return;
    }
    const body = JSON.parse(await readRequestText(request));
    if (replyWithNoItemChanges(body, response)) return;
    requests.push(body);
    if (body.stream)
    {
      response.setHeader('Content-Type', 'text/event-stream');
      const frame = (content, finish_reason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason }] })}\n\n`;
      response.write(frame('Simulated styled preview.'));
      finishStream = () => response.end(frame(' Complete.', 'stop') + 'data: [DONE]\n\n');
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Simulated styled continuation.' }, finish_reason: 'stop' }] }));
  });
  const page = await newPage();
  const id = await createAdventure(page, base, 'Narration settings contract');
  const library = await callLibrary(page, 'List');
  const target = { schemaVersion: library.schemaVersion, epoch: library.epoch, adventureId: id };
  const call = (method, value = target) => callLibrary(page, method, value);
  const read = () => call('Read');
  const settings = () => call('ReadNarration');
  // Persist enough real history to catch reader/composer movement at nonzero scroll.
  const document = content => ({ schemaVersion: 1, type: 'doc', content: content.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) });
  await call('Commit', { ...target, operationId: crypto.randomUUID(), expectedVersion: 0, kind: 'append_story_turn', turn: {
    schemaVersion: 1, id: crypto.randomUUID(), order: 1, events: [], passages: [
      { id: crypto.randomUUID(), source: 'authored', body: document(['A long harbour watch.']) },
      { id: crypto.randomUUID(), source: 'generated', body: document(Array.from({ length: 40 }, (_, index) => `Harbour watch ${index + 1}. The lantern crossed the quay without a sound.`)) }
    ]
  } });
  const connectionTarget = { schemaVersion: library.schemaVersion, epoch: library.epoch };
  const connections = await call('ReadConnections', connectionTarget);
  const profile = {
    id: 'narration-fixture', name: 'Simulated narration protocol', kind: 'custom',
    baseUrl: `${origin}/v1`, model: 'fixture', timeoutMs: 10000
  };
  await call('SaveConnections', {
    ...connectionTarget, expectedRevision: connections.revision, mode: 'local',
    activeProfileId: profile.id, profiles: [profile]
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.composer-heading').getByText('Simulated narration protocol · fixture', { exact: true }).waitFor();

  return { page, artifacts, verifyRestart, target, call, read, settings, requests, finishStream: () => finishStream() };
}

export function narrationControls(page)
{
  async function openStyle(target = page)
  {
    await target.getByRole('button', { name: 'Narration style', exact: true }).click();
    await target.getByLabel('Perspective', { exact: true }).waitFor();
    await target.waitForFunction(() => !document.querySelector('#narration-style-panel fieldset')?.disabled);
    await target.waitForFunction(() => document.activeElement?.id === 'narration-perspective');
  }
  async function storyView()
  {
    const story = page.getByRole('button', { name: 'Story', exact: true });
    if (await story.isVisible()) await story.click();
  }
  const save = async () =>
  {
    await page.getByRole('button', { name: 'Save narration settings', exact: true }).click();
    await page.getByRole('region', { name: 'Narration style', exact: true }).waitFor({ state: 'detached' });
  };
  async function fillStyle()
  {
    await page.getByLabel('Perspective', { exact: true }).selectOption('third');
    await page.getByLabel('Tense', { exact: true }).selectOption('past');
    await page.getByLabel('Genre', { exact: true }).fill('Harbour mystery');
    await page.getByLabel('Tone', { exact: true }).fill('Quietly ominous');
    await page.getByLabel('Pacing', { exact: true }).selectOption('slow');
    await page.getByLabel('Response length', { exact: true }).selectOption('brief');
    await page.getByLabel('Custom style instructions', { exact: true }).fill('Keep the lantern mysterious.\nUse concrete sounds.');
  }
  return { openStyle, fillStyle, save, storyView };
}
