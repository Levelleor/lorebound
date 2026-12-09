import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserFixture } from '../support/browser.mjs';
import { callLibrary, createAdventure, openLibrary } from '../support/library.mjs';
import { allowModelOrigin, readRequestText, replyWithNoItemChanges, startModelServer } from '../support/model-server.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const inspect = async page =>
{
  const details = page.locator('.generation-inspector');
  if (!(await details.evaluate(element => element.open))) await details.locator(':scope > summary').click();
  return details;
};

test('Global author notes apply across adventures, refresh across tabs and are required in full', async t =>
{
  const { base, newContext, verifyRestart } = await browserFixture(t, { allowProvider: true });
  const requests = [];
  const modelOrigin = await startModelServer(t, async (request, response) =>
  {
    allowModelOrigin(response, base);
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const body = JSON.parse(await readRequestText(request));
    if (replyWithNoItemChanges(body, response)) return;
    requests.push(body);
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'The lantern lights.' }, finish_reason: 'stop' }] }));
  });

  const context = await newContext({ viewport: { width: 1440, height: 850 } });
  const first = await context.newPage();
  const second = await context.newPage();
  const original = 'Use short paragraphs.';
  const adventureNote = 'Write in first person.';
  const newer = 'Use vivid, short paragraphs in every scene.';
  const oversizedCombined = 'Make each voice distinct. '.repeat(5);

  async function openEditor(page)
  {
    await button(page, 'Global author notes').click();
    const editor = page.getByRole('dialog', { name: 'Global author notes' });
    await editor.getByRole('textbox', { name: 'Notes for all adventures' }).waitFor();
    return editor;
  }

  async function saveNote(editor, text)
  {
    await editor.getByRole('textbox', { name: 'Notes for all adventures' }).fill(text);
    await button(editor, 'Save global author notes').click();
    await editor.getByText('Global author notes saved.', { exact: true }).waitFor();
    await button(editor, 'Close global author notes').click();
    await editor.waitFor({ state: 'detached' });
  }

  await openLibrary(first, base);
  let editor = await openEditor(first);
  const field = editor.getByRole('textbox', { name: 'Notes for all adventures' });
  assert.equal(await field.inputValue(), '');
  const invalid = '🦉'.repeat(4001);
  await field.fill(invalid);
  await button(editor, 'Save global author notes').click();
  await editor.getByRole('alert').getByText('Use valid text of 4,000 characters or fewer.').waitFor();
  assert.equal(await field.inputValue(), invalid);
  await saveNote(editor, original);

  const firstId = await createAdventure(first, base, 'Fogbound harbour');
  const secondId = await createAdventure(second, base, 'Hills at dusk');
  const { schemaVersion, epoch } = await callLibrary(first, 'List');
  const library = { schemaVersion, epoch };
  const firstTarget = { ...library, adventureId: firstId };
  const secondTarget = { ...library, adventureId: secondId };
  const baseline = await callLibrary(first, 'Read', firstTarget);
  assert.equal((await callLibrary(second, 'ReadAuthorNotes', secondTarget)).notes, '');
  await callLibrary(first, 'SaveAuthorNotes', { ...firstTarget, notes: adventureNote });
  const profile = { id: 'global-notes-fixture', name: 'Global notes fixture', kind: 'custom', baseUrl: `${modelOrigin}/v1`, model: 'fixture', timeoutMs: 10000,
    contextLimits: { preset: 'custom', authorNotes: 300, history: 1000, lorebook: 500, playerInput: 500 } };
  const connections = await callLibrary(first, 'ReadConnections', library);
  await callLibrary(first, 'SaveConnections', { ...library, expectedRevision: connections.revision, mode: 'local', activeProfileId: profile.id, profiles: [profile] });
  await Promise.all([first.reload(), second.reload()]);
  await Promise.all([first, second].map(page => page.locator('.composer-heading').getByText('Global notes fixture · fixture', { exact: true }).waitFor()));

  await second.setViewportSize({ width: 390, height: 800 });
  await second.evaluate(() => { document.documentElement.dataset.loreboundUi = 'bright'; });
  editor = await openEditor(second);
  assert.equal(await editor.getByRole('textbox').inputValue(), original);
  assert.equal(await editor.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  assert.equal(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await second.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  await second.setViewportSize({ width: 1440, height: 850 });

  const composer = first.getByLabel('Story input', { exact: true });
  await composer.fill('I inspect the lantern.');
  await first.getByRole('tab', { name: 'Context', exact: true }).click();
  const panel = first.getByRole('tabpanel', { name: 'Context' });
  const notesEstimate = panel.locator('.prompt-breakdown > div').filter({ has: first.getByText('Author notes', { exact: true }) }).locator('dd');
  await notesEstimate.waitFor();
  const proposal = page => page.getByRole('region', { name: 'Proposed turn', exact: true });

  await button(first, 'Generate continuation').click();
  await proposal(first).waitFor();
  const firstSystem = requests[0].messages[0].content;
  assert.ok(firstSystem.includes(original) && firstSystem.indexOf(original) < firstSystem.indexOf(adventureNote));
  const sentNotes = firstSystem.slice(firstSystem.indexOf('\n\nGlobal author notes'));
  assert.equal(await notesEstimate.textContent(), String(Math.ceil(Buffer.byteLength(sentNotes) / 4)));
  let details = await inspect(first);
  assert.deepEqual(await details.locator('.author-notes-guidance').allTextContents(), [original, adventureNote]);

  await second.getByLabel('Story input', { exact: true }).fill('I climb the hill.');
  await button(second, 'Generate continuation').click();
  await proposal(second).waitFor();
  assert.match(requests[1].messages[0].content, /Use short paragraphs\./);
  assert.doesNotMatch(requests[1].messages[0].content, /Author notes for this adventure/);
  await button(second, 'Discard').click();

  await saveNote(await openEditor(second), newer);
  const updatedEstimate = Math.ceil((Buffer.byteLength(sentNotes) - Buffer.byteLength(original) + Buffer.byteLength(newer)) / 4);
  await notesEstimate.filter({ hasText: new RegExp(`^${updatedEstimate}$`) }).waitFor();
  assert.deepEqual(await details.locator('.author-notes-guidance').allTextContents(), [original, adventureNote]);
  await button(first, 'Retry').click();
  await proposal(first).waitFor();
  assert.ok(requests[2].messages[0].content.includes(newer));
  assert.ok(requests[2].messages[0].content.includes(adventureNote));

  await saveNote(await openEditor(second), oversizedCombined);
  await panel.getByText(/Generation blocked · Author notes/).waitFor();
  await button(first, 'Retry').click();
  await first.getByRole('alert').getByText(/The author notes section has .* limit is 300/).waitFor();
  details = await inspect(first);
  await details.getByText(/No request was sent/).waitFor();
  assert.equal(await details.locator('.story-request').count(), 0);
  assert.equal(requests.length, 3);
  assert.equal(await composer.inputValue(), 'I inspect the lantern.');
  assert.deepEqual(await callLibrary(first, 'Read', firstTarget), baseline);

  await saveNote(await openEditor(second), '');
  assert.equal((await callLibrary(first, 'ReadGlobalAuthorNotes', library)).notes, '');
  assert.equal((await callLibrary(first, 'ReadAuthorNotes', firstTarget)).notes, adventureNote);
  await saveNote(await openEditor(second), newer);
  await verifyRestart();
});
