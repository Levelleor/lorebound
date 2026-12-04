import assert from 'node:assert/strict';
import { callLibrary, draftSaved, openLibrary } from './library.mjs';

async function readAdventure(page, library, adventureId)
{
  const request = { schemaVersion: library.schemaVersion, epoch: library.epoch, adventureId };
  const history = await callLibrary(page, 'Read', request);
  const composer = await callLibrary(page, 'ReadDraft', { ...request, target: 'composer_story' });
  const passageDrafts = {};
  for (const passage of history.turns.flatMap(turn => turn.passages))
  {
    const target = `passage:${passage.id}`;
    passageDrafts[target] = await callLibrary(page, 'ReadDraft', { ...request, target });
  }

  return {
    history,
    composer,
    passageDrafts,
    narration: await callLibrary(page, 'ReadNarration', request),
    authorNotes: await callLibrary(page, 'ReadAuthorNotes', request),
    lorebook: await callLibrary(page, 'ReadLorebook', request),
    compactions: await callLibrary(page, 'ReadCompactions', request),
    recall: await callLibrary(page, 'ReadStoryRecall', request)
  };
}

export async function captureLibrary(page, base)
{
  await openLibrary(page, base);
  const library = await callLibrary(page, 'List');
  assert.equal(library.schemaVersion, 4);
  const { schemaVersion, epoch } = library;
  const connections = await callLibrary(page, 'ReadConnections', { schemaVersion, epoch });
  const globalNotes = await callLibrary(page, 'ReadGlobalAuthorNotes', { schemaVersion, epoch });
  const adventures = new Map();
  for (const { id } of library.adventures)
  {
    adventures.set(id, await readAdventure(page, library, id));
  }
  return { library, connections, globalNotes, adventures };
}

export async function expectLibraryReopened(page, base, expected)
{
  await openLibrary(page, base);
  const library = await callLibrary(page, 'List');
  assert.deepEqual(library, expected.library, 'Library identity, IDs, titles and versions survive restart');
  const { schemaVersion, epoch } = library;
  assert.deepEqual(await callLibrary(page, 'ReadConnections', { schemaVersion, epoch }), expected.connections,
    'Saved connections survive restart');
  assert.deepEqual(await callLibrary(page, 'ReadGlobalAuthorNotes', { schemaVersion, epoch }), expected.globalNotes,
    'Global author notes survive restart');

  for (const { id, title } of library.adventures)
  {
    const adventure = expected.adventures.get(id);
    await page.locator(`[data-adventure-id="${id}"]`).click();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    if (adventure.history.turns.length === 0) await page.getByText('No passages yet.', { exact: true }).waitFor();
    else await page.locator('.accepted-turn').first().waitFor();

    assert.deepEqual(await readAdventure(page, library, id), adventure, `Exact saved state survives restart for "${title}"`);
    await draftSaved(page).waitFor();
    assert.equal(await page.getByLabel('Story input').inputValue(), adventure.composer.text);
    assert.equal(new URL(page.url()).searchParams.get('adventure'), id);
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await page.getByRole('heading', { name: 'Saved adventures' }).waitFor();
  }
  assert.equal(await page.getByRole('alert').count(), 0);
}
