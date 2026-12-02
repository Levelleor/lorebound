import assert from 'node:assert/strict';
import { draftSaved } from '../../support/library.mjs';

const retainedDraft = 'Retain the lantern input.';
const finalLine = 'The final wrapped line stays readable beside the Send button. '.repeat(8);
const oversizedDraft = [...Array.from({ length: 79 }, (_, index) => `Player prose line ${index + 1}.`), finalLine].join('\n');

function waitForInputOverflow(page)
{
  return page.waitForFunction(() =>
  {
    const input = document.querySelector('#story-input');
    return input.scrollHeight > input.clientHeight + 1;
  });
}

function waitForInputFit(page)
{
  return page.waitForFunction(() =>
  {
    const input = document.querySelector('#story-input');
    return input.scrollHeight <= input.clientHeight + 1;
  });
}

export async function expectLongDraftToScrollInPlace(page, { openStyle }, capture)
{
  await page.getByLabel('Story input', { exact: true }).fill(oversizedDraft);
  await waitForInputOverflow(page);
  await page.evaluate(() => document.documentElement.dataset.loreboundUi = 'dark');
  for (const [width, height] of [[1440, 900], [390, 600], [390, 320]])
  {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.composer').evaluate(composer =>
    {
      const bounds = composer.getBoundingClientRect();
      const main = composer.closest('main').getBoundingClientRect();
      const field = composer.querySelector('#story-input');
      return bounds.top >= main.top && bounds.bottom <= main.bottom + 1
        && composer.scrollHeight <= composer.clientHeight + 1
        && field.scrollHeight > field.clientHeight + 1
        && field.offsetHeight <= Math.min(240, Math.max(80, main.height * .4)) + 1;
    }), true, 'Long drafts scroll inside the capped textarea while the whole composer fits');
    const anchor = () => page.evaluate(() =>
    {
      const bounds = selector =>
      {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return { x, y, width, height };
      };
      return { input: bounds('#story-input'), toolbar: bounds('.composer-heading'), story: document.querySelector('.story-scroll').scrollTop, composer: document.querySelector('.composer').scrollTop };
    });
    assert.equal(await page.getByLabel('Story input', { exact: true }).evaluate(field =>
    {
      const style = getComputedStyle(field);
      const send = field.closest('.composer-input').querySelector('.send');
      return parseFloat(style.paddingRight) >= send.offsetWidth + parseFloat(getComputedStyle(send).right) + 8;
    }), true, 'Wrapped text reserves horizontal space beside the fixed Send button during native scrolling');
    const beforeInputScroll = await anchor();
    await page.getByLabel('Story input', { exact: true }).press('Control+Home');
    await page.waitForFunction(() =>
    {
      const field = document.querySelector('#story-input');
      const style = getComputedStyle(field);
      return field.selectionStart === 0 && field.scrollTop <= parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2;
    });
    if (height !== 320) await capture(`oversized-start-${width}`);
    await page.getByLabel('Story input', { exact: true }).press('Control+End');
    const waitForLastLine = () => page.waitForFunction(() =>
    {
      const field = document.querySelector('#story-input');
      const style = getComputedStyle(field);
      const lastLineCenter = field.scrollHeight - parseFloat(style.paddingBottom) - parseFloat(style.lineHeight) / 2;
      return lastLineCenter >= field.scrollTop && lastLineCenter - field.scrollTop <= field.clientHeight;
    });
    await waitForLastLine();
    await page.getByLabel('Story input', { exact: true }).press('Enter');
    await waitForLastLine();
    await page.getByLabel('Story input', { exact: true }).press('Backspace');
    await waitForLastLine();
    if (width === 390 && height === 600)
    {
      await draftSaved(page).waitFor();
      let releaseSave;
      let saveStarted;
      const started = new Promise(resolve => saveStarted = resolve);
      const held = new Promise(resolve => releaseSave = resolve);
      await page.route('**/wails/runtime', async route =>
      {
        if (route.request().postDataJSON()?.args?.methodName !== 'main.LibraryService.SaveDraft') return route.continue();
        const response = await route.fetch();
        saveStarted();
        await held;
        await route.fulfill({ response });
      });
      try
      {
        await page.getByLabel('Story input', { exact: true }).press('Space');
        await started;
        await page.getByLabel('Story input', { exact: true }).evaluate(field => field.scrollTop = 0);
        releaseSave();
        await draftSaved(page).waitFor();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await page.getByLabel('Story input', { exact: true }).evaluate(field => field.scrollTop), 0, 'A draft-save status update preserves manual textarea scrolling');
      }
      finally
      {
        releaseSave();
        await page.unroute('**/wails/runtime');
      }
      await page.getByLabel('Story input', { exact: true }).press('Control+End');
      await page.getByLabel('Story input', { exact: true }).press('Backspace');
      await waitForLastLine();
    }
    const send = await page.getByRole('button', { name: 'Generate continuation', exact: true }).boundingBox();
    const composer = await page.locator('.composer').boundingBox();
    assert.ok(send.y >= composer.y && send.y + send.height <= composer.y + composer.height, 'Send stays visible without scrolling the composer');
    assert.deepEqual(await anchor(), beforeInputScroll, 'Textarea navigation and typing cannot move the input, toolbar, composer or story');
    assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), oversizedDraft);
    if (height !== 320) await capture(`oversized-end-${width}`);
  }
  await page.getByRole('button', { name: 'Narration style', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.locator('.composer').evaluate(element => element.scrollTop = 0);
  await page.getByRole('button', { name: 'Narration style', exact: true }).focus();
  const cappedInput = await page.getByLabel('Story input', { exact: true }).boundingBox();
  await openStyle();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await page.getByLabel('Story input', { exact: true }).boundingBox(), cappedInput, 'Expansion preserves capped input geometry including fractional font metrics');
  await page.getByRole('button', { name: 'Narration style', exact: true }).click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await page.getByLabel('Story input', { exact: true }).boundingBox(), cappedInput);
  await page.setViewportSize({ width: 390, height: 600 });
  await draftSaved(page).waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await waitForInputOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), oversizedDraft);
  const capped = await page.locator('.composer').evaluate(composer =>
  {
    const input = composer.querySelector('#story-input');
    return input.offsetHeight <= 240 && input.scrollHeight > input.clientHeight + 1
      && composer.scrollHeight <= composer.clientHeight + 1;
  });
  assert.equal(capped, true, 'A reopened long draft retains its full text in a capped native textarea without scrolling the composer');
  await capture(`oversized-reopen-390`);
  await page.getByLabel('Story input', { exact: true }).fill(retainedDraft);
  await waitForInputFit(page);
}

export async function expectProposalActionsToFitLongDraft(page, capture)
{
  await page.getByLabel('Story input', { exact: true }).fill(oversizedDraft);
  await waitForInputOverflow(page);
  await page.getByRole('button', { name: 'Generate continuation', exact: true }).click();
  await page.getByRole('region', { name: 'Proposed turn', exact: true }).waitFor();
  for (const width of [390, 1440])
  {
    await page.setViewportSize({ width, height: 600 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const name of ['Accept turn', 'Retry', 'Discard'])
    {
      const button = await page.getByRole('button', { name, exact: true }).boundingBox();
      const composer = await page.locator('.composer').boundingBox();
      assert.ok(button.y >= composer.y && button.y + button.height <= composer.y + composer.height, 'Pending actions are visible without scrolling after oversized generation');
    }
    assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), oversizedDraft, 'Compact pending controls preserve the full draft');
    assert.equal(await page.getByLabel('Story input', { exact: true }).evaluate(element => element.offsetHeight <= 147), true);
    await capture(`oversized-pending-${width}`);
  }
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await waitForInputOverflow(page);
  assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), oversizedDraft);
  await page.getByLabel('Story input', { exact: true }).fill(retainedDraft);
  await waitForInputFit(page);
  await draftSaved(page).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
}
