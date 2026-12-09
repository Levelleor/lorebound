import { browserFixture } from '../../support/browser.mjs';
import { callLibrary, createAdventure } from '../../support/library.mjs';
import { allowModelOrigin, readRequestText, replyWithNoItemChanges, startModelServer } from '../../support/model-server.mjs';

export async function openLorebook(t)
{
  const { base, artifacts, newContext, verifyRestart } = await browserFixture(t, { allowProvider: true });
  const requests = [];
  let overflow = false;
  let nextOverflow = null;
  const modelOrigin = await startModelServer(t, async (request, response) =>
  {
    allowModelOrigin(response, base);
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const requestText = await readRequestText(request);
    const body = JSON.parse(requestText);
    if (replyWithNoItemChanges(body, response)) return;
    requests.push(body);
    const error = nextOverflow ?? (overflow ? { error: { code: 'context_length_exceeded', message: 'Fixture provider details.' } } : null);
    nextOverflow = null;
    response.writeHead(error ? 400 : 200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(error ?? { choices: [{ message: { role: 'assistant', content: 'The brass shutters swing open.' }, finish_reason: 'stop' }] }));
  });
  const context = await newContext();
  const page = await context.newPage();
  const adventureId = await createAdventure(page, base, 'Lorebook contract');
  const library = await callLibrary(page, 'List');
  const target = { schemaVersion: library.schemaVersion, epoch: library.epoch, adventureId };
  const call = (method, value = target) => callLibrary(page, method, value);
  const connectionTarget = { schemaVersion: library.schemaVersion, epoch: library.epoch };
  const savedSettings = () => call('ReadConnections', connectionTarget);
  const profile = {
    id: 'lorebook-fixture', name: 'Simulated Lorebook protocol', kind: 'custom',
    baseUrl: `${modelOrigin}/v1`, model: 'fixture', timeoutMs: 10000
  };

  async function selectProvider()
  {
    const connections = await savedSettings();
    await call('SaveConnections', {
      ...connectionTarget, expectedRevision: connections.revision, mode: 'local',
      activeProfileId: profile.id, profiles: [profile]
    });
    await page.reload();
  }

  return {
    page, artifacts, verifyRestart, target, call, profile, savedSettings, selectProvider, requests,
    setOverflow(value) { overflow = value; },
    failNextRequest(error) { nextOverflow = error; }
  };
}
