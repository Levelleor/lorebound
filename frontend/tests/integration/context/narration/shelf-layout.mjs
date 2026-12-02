import assert from 'node:assert/strict';

export async function expectShelfToFitStoryLayout(page, { openStyle, fillStyle }, capture)
{
  const anchor = () => page.evaluate(() =>
  {
    const box = selector =>
    {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { x, y, width, height };
    };
    return { input: box('#story-input'), toggle: box('.narration-toggle'), reader: box('.reader'), scroll: document.querySelector('.story-scroll').scrollTop };
  });
  for (const theme of ['dark', 'bright'])
  {
    await page.evaluate(theme => document.documentElement.dataset.loreboundUi = theme, theme);
    for (const width of [390, 768, 1024, 1440])
    {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.locator('.story-scroll').evaluate(element => element.scrollTop = 200);
      const beforeOpen = await anchor();
      if (theme === 'dark' && [390, 1440].includes(width)) await capture(`closed-${width}`);
      await openStyle();
      assert.deepEqual(await anchor(), beforeOpen, 'Opening style preserves input, toolbar, story geometry and scroll position without corrective scrolling');
      await fillStyle();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.getByRole('region', { name: 'Narration style', exact: true }).evaluate(element => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight + 1), true);
      const geometry = await page.evaluate(() =>
      {
        const panel = document.querySelector('#narration-style-panel');
        const shelf = panel.getBoundingClientRect();
        const toggle = document.querySelector('.narration-toggle').getBoundingClientRect();
        const input = document.querySelector('#story-input').getBoundingClientRect();
        const actions = document.querySelector('.shelf-actions').getBoundingClientRect();
        const fields = [...panel.querySelectorAll('.style-grid > div')];
        const separated = fields.every(field =>
        {
          const label = field.querySelector('label').getBoundingClientRect();
          const control = field.querySelector('input,select').getBoundingClientRect();
          return label.bottom + 5 <= control.top;
        });
        const noInnerScroll = ['#narration-style-panel form', '#narration-style-panel fieldset', '.composer', '#narration-instructions', '#narration-author-notes', '#story-input'].every(selector =>
        {
          const element = document.querySelector(selector);
          return element.scrollHeight <= element.clientHeight + 1 && getComputedStyle(element).overflowY !== 'scroll';
        });
        const heading = document.querySelector('.composer-heading');
        const mode = heading.querySelector('.mode-selected').getBoundingClientRect();
        const source = heading.querySelector('.model-source').getBoundingClientRect();
        const checkbox = document.querySelector('.stream-option input').getBoundingClientRect();
        const stream = document.querySelector('.stream-option').getBoundingClientRect();
        const main = document.querySelector('.story-scroll');
        const mainBox = main.getBoundingClientRect();
        const workspace = document.querySelector('.workspace').getBoundingClientRect();
        const rail = document.querySelector('.context-rail').getBoundingClientRect();
        const reader = document.querySelector('.reader');
        const fullHeightScroll = mainBox.top === workspace.top && mainBox.bottom === workspace.bottom
          && getComputedStyle(main).paddingRight === '0px' && getComputedStyle(main).scrollbarGutter === 'stable'
          && getComputedStyle(reader).overflowY === 'visible' && main.scrollHeight > main.clientHeight
          && (innerWidth < 1024 || mainBox.right === rail.left);
        const attached = panel.closest('.composer') === document.querySelector('.composer')
          && !main.contains(panel) && getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)'
          && getComputedStyle(panel).borderBottomWidth === '0px';
        return { attached, fullHeightScroll, inputVisible: input.top >= mainBox.top && input.bottom <= mainBox.bottom, aboveInput: shelf.bottom <= input.top, nearInput: toggle.bottom <= input.top && input.top - toggle.bottom < 100,
          actionsSeparated: actions.top >= panel.querySelector('fieldset').getBoundingClientRect().bottom + 8,
          fieldsSeparated: separated, noInnerScroll, toolbarSeparated: mode.right + 8 <= source.left && source.right + 8 <= toggle.left,
          checkboxAligned: checkbox.top >= stream.top && checkbox.bottom <= stream.bottom };
      });
      assert.deepEqual(geometry, { attached: true, fullHeightScroll: true, inputVisible: true, aboveInput: true, nearInput: true, actionsSeparated: true, fieldsSeparated: true, noInnerScroll: true, toolbarSeparated: true, checkboxAligned: true });
      const fixedSettings = await page.locator('#narration-style-panel').boundingBox();
      const fixedInput = await page.getByLabel('Story input', { exact: true }).boundingBox();
      await page.locator('.story-scroll').evaluate(element => element.scrollTop += 100);
      assert.deepEqual(await page.locator('#narration-style-panel').boundingBox(), fixedSettings, 'Story scrolling cannot move the attached narration block');
      assert.deepEqual(await page.getByLabel('Story input', { exact: true }).boundingBox(), fixedInput);
      await page.locator('.story-scroll').evaluate(element => element.scrollTop = 200);
      assert.equal(await page.getByRole('dialog').count(), 0, 'Narration controls expand inline');
      assert.equal(await page.getByRole('button', { name: 'Narration style', exact: true }).getAttribute('aria-expanded'), 'true');
      await capture(`${theme}-${width}`);
      if (width === 390)
      {
        await page.getByLabel('Custom style instructions', { exact: true }).focus();
        await page.getByLabel('Custom style instructions', { exact: true }).scrollIntoViewIfNeeded();
        const visible = await page.evaluate(() =>
        {
          const field = document.querySelector('#narration-instructions').getBoundingClientRect();
          const body = document.querySelector('#narration-style-panel fieldset').getBoundingClientRect();
          const actions = document.querySelector('.shelf-actions').getBoundingClientRect();
          return field.top >= body.top && field.bottom <= body.bottom && field.bottom < actions.top;
        });
        assert.equal(visible, true, 'Focused instruction field must be fully visible above the nonoverlapping action footer');
        await capture(`focus-${theme}-${width}`);
      }
      await page.getByRole('button', { name: 'Narration style', exact: true }).click();
      assert.deepEqual(await anchor(), beforeOpen, 'Closing style also preserves the view');
    }
  }
  await page.setViewportSize({ width: 390, height: 600 });
  await page.locator('.story-scroll').evaluate(element => element.scrollTop = 200);
  const shortAnchor = await anchor();
  await openStyle();
  assert.deepEqual(await anchor(), shortAnchor, 'Short-screen expansion keeps the input docked and story still');
  assert.equal(await page.locator('#narration-style-panel').evaluate(element => element.scrollHeight > element.clientHeight), true, 'Only narration gains scrolling when a short window needs it');
  for (const selector of ['#narration-perspective', '#narration-tense', '#narration-genre', '#narration-tone', '#narration-pacing', '#narration-length', '#narration-instructions', '.shelf-actions button[type=submit]'])
  {
    await page.locator(selector).focus();
    await page.locator('#narration-style-panel').evaluate((panel, selector) =>
    {
      const field = document.querySelector(selector).getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      if (field.bottom > bounds.bottom) panel.scrollTop += field.bottom - bounds.bottom;
      else if (field.top < bounds.top) panel.scrollTop += field.top - bounds.top;
    }, selector);
    const field = await page.locator(selector).boundingBox();
    const panel = await page.locator('#narration-style-panel').boundingBox();
    assert.ok(field.y >= panel.y - 1 && field.y + field.height <= panel.y + panel.height + 1, 'Every style control is reachable through narration-only scrolling');
    assert.deepEqual(await anchor(), shortAnchor, 'Scrolling the settings never moves the input, toolbar or story');
  }
  await capture(`short-390`);
  assert.equal(await page.locator('.composer').evaluate(element => element.scrollHeight <= element.clientHeight + 1), true, 'The fixed input block never acquires a scrollbar');
  await page.getByLabel('Story input', { exact: true }).scrollIntoViewIfNeeded();
  assert.equal(await page.getByLabel('Story input', { exact: true }).isVisible(), true);
  await page.getByRole('button', { name: 'Narration style', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStyle();
  await fillStyle();
  const instructions = page.getByLabel('Custom style instructions', { exact: true });
  await instructions.fill(Array.from({ length: 32 }, (_, index) => `Writing direction line ${index + 1}.`).join('\n'));
  await page.waitForFunction(() =>
  {
    const field = document.querySelector('#narration-instructions');
    const style = getComputedStyle(field);
    const caret = field.getBoundingClientRect().bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth) - parseFloat(style.lineHeight) / 2;
    const panel = field.closest('#narration-style-panel').getBoundingClientRect();
    return field.clientHeight > 500 && field.scrollHeight <= field.clientHeight + 1 && caret >= panel.top && caret <= panel.bottom;
  });
  await capture(`long-instructions-1440`);
  await instructions.fill('Keep the lantern mysterious.\nUse concrete sounds.');
}
