import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserFixture } from '../support/browser.mjs';
import { callLibrary, createAdventure, storyDocument } from '../support/library.mjs';

test('The Story editor opens an adventure with accepted item effects and truncates at the edited passage', async t =>
{
  const { base, newPage, verifyRestart } = await browserFixture(t);
  const page = await newPage();
  const adventureId = await createAdventure(page, base, 'The brass key');
  const { schemaVersion, epoch } = await callLibrary(page, 'List');
  const target = { schemaVersion, epoch, adventureId };
  const event = (id, order, passageId, origin, type, payload) => ({
    schemaVersion: 1, id, order, source: { turnId: 'first', passageId, origin }, domainOwner: 'core.inventory', type, payload
  });
  const name = event('named', 1, 'authored', 'authored', 'item_named', { itemId: 'key', name: 'Brass key' });
  const placement = event('placed', 2, 'generated', 'generated', 'item_placed', {
    itemId: 'key', placement: { kind: 'container', id: 'chest' }
  });
  await callLibrary(page, 'Commit', {
    ...target, expectedVersion: 0, operationId: 'accept-first', kind: 'append_story_turn',
    turn: {
      schemaVersion: 1, id: 'first', order: 1, events: [name, placement],
      passages: [
        { id: 'authored', source: 'authored', body: storyDocument('I pick up the brass key.') },
        { id: 'generated', source: 'generated', body: storyDocument('The brass key rests inside the chest.') }
      ]
    }
  });
  await page.reload();
  await page.getByRole('button', { name: 'Edit Story text for turn 1', exact: true }).click();
  await page.locator('#passage-edit').fill('I examine the brass key.');
  await page.getByRole('button', { name: 'Review edit', exact: true }).click();
  await page.getByRole('button', { name: 'Delete All After Point', exact: true }).click();
  await page.getByText('✓ Saved', { exact: true }).waitFor();
  const snapshot = await callLibrary(page, 'Read', target);
  assert.equal(snapshot.adventure.version, 2);
  assert.equal(snapshot.turns[0].passages.length, 1);
  assert.deepEqual(snapshot.turns[0].events, [name]);
  await verifyRestart();
});
