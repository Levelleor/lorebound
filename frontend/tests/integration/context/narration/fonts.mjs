import assert from 'node:assert/strict';

export async function expectRestoredDraftToFitBundledFonts(page)
{
  const loadedFonts = await page.evaluate(async () =>
  {
    const faces = await Promise.all(['400 21px "Cormorant Garamond"', '400 14px "IBM Plex Sans"', 'italic 400 14px "IBM Plex Sans"', '400 10px "IBM Plex Mono"'].map(font => document.fonts.load(font)));
    await document.fonts.ready;
    return faces.every(group => group.length > 0 && group.every(face => face.status === 'loaded'));
  });
  assert.equal(loadedFonts, true, 'Reference serif, UI/italic and technical fonts load from bundled assets');
  const retainedDraft = Array.from({ length: 7 }, () => 'A harbour lantern passed silently beyond the narrow quay.').join(' ');
  await page.getByLabel('Story input', { exact: true }).fill(retainedDraft);
  await page.getByRole('status', { name: 'Draft status' }).getByText('Draft saved · Not accepted story.', { exact: true }).waitFor();
  let releaseFonts;
  let fontsStarted;
  const fontsRequested = new Promise(resolve => fontsStarted = resolve);
  const delayedFonts = new Promise(resolve => releaseFonts = resolve);
  await page.route('**/fonts/*.ttf', async route =>
  {
    fontsStarted();
    await delayedFonts;
    await route.continue();
  });
  try
  {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await fontsRequested;
    // Distinct fallback metrics keep the swap observable on different CI fonts.
    await page.addStyleTag({ content: '#story-input { font-family: "Cormorant Garamond", monospace; }' });
    await page.setViewportSize({ width: 1440, height: 1400 });
    await page.waitForFunction(text => document.querySelector('#story-input')?.value === text, retainedDraft);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const fallbackHeight = await page.getByLabel('Story input', { exact: true }).evaluate(element => element.clientHeight);
    releaseFonts();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(height =>
    {
      const field = document.querySelector('#story-input');
      return field.clientHeight !== height && field.scrollHeight <= field.clientHeight + 1;
    }, fallbackHeight);
    assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), retainedDraft, 'Font swap remeasures the restored draft without an input event or text loss');
  }
  finally
  {
    releaseFonts();
    await page.unroute('**/fonts/*.ttf');
  }
  await page.getByLabel('Story input', { exact: true }).fill('Retain the lantern input.');
}
