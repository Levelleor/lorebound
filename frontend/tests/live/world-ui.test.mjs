import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startQwen } from './support/qwen.mjs';
import { openLiveStory } from './support/story.mjs';

describe('Live Qwen Story world UI probes', () =>
{
  let provider;
  before(async () => { provider = await startQwen(); });
  after(async () => { await provider?.stop(); });

  test('A tracked Brass Compass appears in Items', async t =>
  {
    const itemName = 'Brass Compass';
    const story = await openLiveStory(t, provider, 'The compass under the lamp');
    await story.accept(`Mara picks up the ${itemName} from the desk and keeps it in her hand. Continue in one short sentence. Keep the compass with Mara.`);
    await story.reopen();
    const items = story.page.getByRole('tab', { name: 'Items', exact: true });
    assert.ok(await items.isEnabled(), 'The Items tab should open when the adventure has a tracked item');
    await items.click();
    await story.page.getByRole('tabpanel', { name: 'Items', exact: true }).getByText(itemName, { exact: true }).waitFor();
  });

  test('Accepting an arrival adds the Lantern Observatory to the map', async t =>
  {
    const story = await openLiveStory(t, provider, 'Arrival at the observatory');
    const locationName = 'Lantern Observatory';
    await story.accept(`Mara arrives at the ${locationName}, a building on the ridge. She steps inside. Continue in one short sentence without leaving the observatory.`);
    await story.reopen();
    const mapName = /^(Open )?(World )?Map$/i;
    const { page } = story;
    const map = page.getByRole('button', { name: mapName }).or(page.getByRole('link', { name: mapName })).or(page.getByRole('tab', { name: mapName }));
    assert.ok(await map.isVisible(), 'A player should be able to open the map after accepting and reopening the arrival turn');
    await map.click();
    await page.getByRole('region', { name: /^(World )?Map$/i }).getByText(locationName, { exact: true }).waitFor();
  });
});
