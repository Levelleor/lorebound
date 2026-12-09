import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { reconstruct } from '../../src/lib/story.ts';
import { startQwen } from './support/qwen.mjs';
import { acceptLiveStory } from './support/story.mjs';

describe('Live Qwen Story world tracking', () =>
{
  let provider;
  before(async () => { provider = await startQwen(); });
  after(async () => { await provider?.stop(); });

  test('Accepting a pickup adds the Brass Compass to inventory', async t =>
  {
    const itemName = 'Brass Compass';
    const { page, snapshot } = await acceptLiveStory(t, provider, {
      title: 'The compass under the lamp',
      input: `Mara picks up the ${itemName} from the desk and keeps it in her hand. Continue in one short sentence. Keep the compass with Mara.`
    });
    const { inventory } = reconstruct(snapshot);
    const matches = [...(inventory?.values() ?? [])].filter(item => item.name?.toLowerCase() === itemName.toLowerCase());
    assert.equal(matches.length, 1, `Expected one tracked ${itemName} after accepting and reopening the Story turn`);
    assert.equal(matches[0].placement.kind, 'character', 'The compass should be held by a character');
    const items = page.getByRole('tab', { name: 'Items', exact: true });
    assert.ok(await items.isEnabled(), 'The Items tab should open when the adventure has a tracked item');
    await items.click();
    await page.getByRole('tabpanel', { name: 'Items', exact: true }).getByText(itemName, { exact: true }).waitFor();
  });

  test('Accepting an arrival adds the Lantern Observatory to the map', async t =>
  {
    const locationName = 'Lantern Observatory';
    const { page } = await acceptLiveStory(t, provider, {
      title: 'Arrival at the observatory',
      input: `Mara arrives at the ${locationName}, a building on the ridge. She steps inside. Continue in one short sentence without leaving the observatory.`
    });
    const mapName = /^(Open )?(World )?Map$/i;
    const map = page.getByRole('button', { name: mapName }).or(page.getByRole('link', { name: mapName })).or(page.getByRole('tab', { name: mapName }));
    assert.ok(await map.isVisible(), 'A player should be able to open the map after accepting and reopening the arrival turn');
    await map.click();
    await page.getByRole('region', { name: /^(World )?Map$/i }).getByText(locationName, { exact: true }).waitFor();
  });
});
