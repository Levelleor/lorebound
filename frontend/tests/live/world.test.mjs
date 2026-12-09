import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { reconstruct } from '../../src/lib/story.ts';
import { startQwen } from './support/qwen.mjs';
import { openLiveStory } from './support/story.mjs';

function heldItem(snapshot, name, holder)
{
  const { inventory } = reconstruct(snapshot);
  assert.equal(inventory?.size, 1, 'Expected exactly one tracked item');
  const [item] = inventory.values();
  assert.equal(item.name.toLowerCase(), name.toLowerCase());
  assert.deepEqual(item.placement, { kind: 'character', id: `character-${createHash('sha256').update(holder.toLowerCase()).digest('hex')}` });
  return item.id;
}

describe('Live Qwen Story item tracking', () =>
{
  let provider;
  before(async () => { provider = await startQwen(); });
  after(async () => { await provider?.stop(); });

  test('Qwen discovers a generated Brass Compass pickup and an authored handoff', async t =>
  {
    const story = await openLiveStory(t, provider, 'The compass under the lamp');
    const first = await story.accept('The Brass Compass lies on the desk in front of Mara. Continue in one short sentence in which Mara picks up the Brass Compass and holds it.');
    const itemId = heldItem(first, 'Brass Compass', 'Mara');
    const pickup = first.turns[0];
    assert.deepEqual(pickup.events.map(event => [event.type, event.source.passageId, event.source.origin]), [
      ['item_named', pickup.passages[1].id, 'generated'], ['item_placed', pickup.passages[1].id, 'generated']
    ]);

    const second = await story.accept('Mara hands the compass to Ivo. He keeps it. Continue in one short sentence about the rain outside.');
    assert.equal(heldItem(second, 'Brass Compass', 'Ivo'), itemId);
    const handoff = second.turns[1];
    assert.deepEqual(handoff.events.map(event => [event.type, event.source.passageId, event.source.origin]), [
      ['item_placed', handoff.passages[0].id, 'authored']
    ]);
    assert.equal(heldItem(await story.reopen(), 'Brass Compass', 'Ivo'), itemId);

    await story.page.getByRole('button', { name: 'Undo turn 2', exact: true }).click();
    await story.page.getByRole('button', { name: 'Confirm Undo', exact: true }).click();
    await story.page.getByText('✓ Saved', { exact: true }).waitFor();
    assert.equal(heldItem(await story.reopen(), 'Brass Compass', 'Mara'), itemId);
  });

  test('Qwen tracks an authored pickup and skips mentions, intentions and failed attempts', async t =>
  {
    const story = await openLiveStory(t, provider, 'The cabinet');
    const saved = await story.accept('Mara picks up the Ivory Token and slips it in her pocket. She sees the Silver Key and plans to take it tomorrow. Ivo reaches for the Amber Seal, but the cabinet locks before he touches it. Continue in one short sentence about the light in the room.');
    heldItem(saved, 'Ivory Token', 'Mara');
    assert.equal(saved.turns[0].events.length, 2);
    assert.ok(saved.turns[0].events.every(event => event.source.origin === 'authored'));
    assert.equal(await story.page.getByRole('button', { name: /couldn.t identify the items/i }).count(), 0);
  });
});
