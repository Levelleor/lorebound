import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { draftSaved } from '../../support/library.mjs';
import { lorebookControls } from './controls.mjs';
import { openLorebook } from './fixtures.mjs';

test('Context budgets shape proposal prompts, previews and measured overflow retries', async t =>
{
  const { page, artifacts, target, call, profile, requests, savedSettings, selectProvider, setOverflow, failNextRequest, verifyRestart } = await openLorebook(t);
  const {
    button, tab, panel, promptTotal, promptRow, activationRow, activation, triggers, estimate, drawer,
    open, save, close, proposal, inspector, inspect
  } = lorebookControls(page);
  await selectProvider();
  const input = page.getByRole('textbox', { name: 'Story input', exact: true });
  const unfinished = 'I approach the observatory.';
  await input.fill(unfinished);
  await draftSaved(page).waitFor();

  const observatory = 'The roof now opens before sunrise. The terrace stays in shadow until noon.';
  await call('SaveLoreEntry', { ...target, entry: {
    id: 'observatory', revision: 0, kind: 'place', title: 'Observatory', description: observatory,
    activation: 'include', triggers: ['approach']
  } });
  await call('SaveLoreEntry', { ...target, entry: {
    id: 'secret-shoal', revision: 0, kind: 'place', title: 'Secret Shoal',
    description: 'An unselected passage of lore.', activation: 'exclude', triggers: ['observatory']
  } });
  await call('SaveLoreEntry', { ...target, entry: {
    id: 'key', revision: 0, kind: 'object', title: '🗝 Key', description: '', activation: 'include', triggers: []
  } });
  const savedLimits = async () => (await savedSettings()).profiles.find(value => value.id === profile.id).contextLimits;
  const preset = (target = page) => target.getByLabel('Context preset', { exact: true });
  const limit = (name, target = page) => target.getByLabel(`${name} (characters)`, { exact: true });
  const openModels = async (target = page) =>
  {
    await button('Model settings', target).click();
    await preset(target).waitFor();
  };
  const closeModels = async (target = page) =>
  {
    await button('Close model settings', target).click();
    await preset(target).waitFor({ state: 'detached' });
  };
  await openModels();
  const models = page.getByRole('dialog', { name: 'Model connections' });
  assert.equal(await preset().inputValue(), 'off');
  for (const [width, theme] of [[390, 'bright'], [768, 'dark'], [1024, 'bright'], [1440, 'dark']])
  {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(value => document.documentElement.dataset.loreboundUi = value, theme);
    assert.equal(await models.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  }
  await preset().selectOption('medium');
  await page.waitForFunction(() => !document.querySelector('[aria-label="Close model settings"]').disabled);
  const medium = await savedLimits();
  assert.equal(medium.preset, 'medium');
  assert.equal(Number(await limit('Author notes').inputValue()), medium.authorNotes);

  const { promise: firstEdit, resolve: onFirstEdit } = Promise.withResolvers();
  const { promise: releaseEdit, resolve: finishEdit } = Promise.withResolvers();
  const delaySave = async route =>
  {
    if (route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.SaveConnections')
    {
      onFirstEdit();
      await releaseEdit;
    }
    await route.continue();
  };
  await page.route('**/wails/runtime', delaySave);
  try
  {
    await limit('Lorebook').fill('120');
    await firstEdit;
    assert.equal(await preset().inputValue(), 'custom');
    assert.equal(Number(await limit('Author notes').inputValue()), medium.authorNotes);
    await limit('Accepted history').fill('34');
    await limit('Player input').fill('4');
  }
  finally
  {
    finishEdit();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await closeModels();
  const custom = { ...medium, preset: 'custom', history: 34, lorebook: 120, playerInput: 4 };
  assert.deepEqual(await savedLimits(), custom, 'Rapid live edits persist together without a form save');

  await page.reload();
  await openModels();
  assert.equal(await preset().inputValue(), 'custom');
  assert.equal(await limit('Player input').inputValue(), '4');
  await page.getByLabel('Model context limit (tokens)').fill('12000');
  await page.getByLabel('Reply allowance (tokens)').fill('3200');
  await button('Save and use profile').click();
  await preset().waitFor({ state: 'detached' });
  await tab('Context').click();
  await panel.getByText(/≈ .*12,000/).waitFor();
  await panel.getByText('3,200 tokens reserved for the reply in this preview.').waitFor();
  await panel.getByText(/Generation blocked · Player input/).waitFor();
  await activationRow('Observatory').getByText(/Character limit/).waitFor();
  await button('Generate continuation').click();
  await page.getByRole('alert').getByText(/player input section has .* its limit is 4/).waitFor();
  assert.equal(requests.length, 0, 'Over-limit input never reaches the provider');
  assert.equal(await input.inputValue(), unfinished);
  await inspector.locator(':scope > summary').click();
  await inspector.getByText(/No request was sent/).waitFor();
  assert.equal(await inspector.locator('.lorebook-guidance').count(), 0);

  await input.fill('🗝 Go');
  await panel.getByText(/Generation blocked · Player input/).waitFor({ state: 'hidden' });
  await button('Generate continuation').click();
  await proposal.waitFor();
  const budgeted = await inspect();
  assert.match(budgeted, /\[Object\] 🗝 Key/);
  assert.doesNotMatch(budgeted, /Observatory|Secret Shoal/);
  assert.ok(requests[0].messages[0].content.endsWith(budgeted));
  assert.equal(await inspector.getByText('4 / 4 characters', { exact: true }).count(), 1);
  await activationRow('Observatory', inspector).getByText(/Character limit/).waitFor();
  assert.equal((await call('ReadLorebook')).entries.filter(entry => entry.activation === 'include').length, 2);

  const settingsTab = await page.context().newPage();
  await settingsTab.goto(page.url());
  await openModels(settingsTab);
  await preset(settingsTab).selectOption('low');
  await closeModels(settingsTab);
  assert.equal((await savedLimits()).preset, 'low');
  assert.notEqual((await savedLimits()).lorebook, custom.lorebook);
  const expandedLore = `${budgeted}\n\n[Place] Observatory\n${observatory}`;
  await promptRow('Lorebook').getByText(String(estimate(`\n\n${expandedLore}`)), { exact: true }).waitFor();
  assert.equal(await activationRow('Observatory').getByText(/Character limit/).count(), 0);
  assert.equal(await inspect(), budgeted, 'Changing presets keeps the attempted snapshot intact');
  await button('Retry').click();
  await proposal.waitFor();
  assert.match(await inspect(), /Observatory/);
  assert.match(requests[1].messages[0].content, /Observatory/);
  await button('Accept turn').click();
  await page.locator('.accepted-turn').waitFor();

  await open();
  await drawer().getByRole('button', { name: /🗝 Key/ }).click();
  await activation().selectOption('automatic');
  await triggers().fill('brass shutters');
  await save();
  await close();

  await openModels(settingsTab);
  await limit('Accepted history', settingsTab).fill('34');
  await closeModels(settingsTab);
  await settingsTab.close();
  const plainSystemEstimate = await promptRow('System & style').locator('dd').textContent();
  await button('Narration style').click();
  await page.getByLabel('Perspective').selectOption('first');
  const chart = await panel.locator('.prompt-bar').elementHandle();
  const { promise: readingGuidance, resolve: startGuidanceRead } = Promise.withResolvers();
  const { promise: finishGuidanceRead, resolve: releaseGuidance } = Promise.withResolvers();
  const pauseGuidance = async route =>
  {
    if (route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.ReadNarration')
    {
      startGuidanceRead();
      await finishGuidanceRead;
    }
    return route.continue();
  };
  await page.route('**/wails/runtime', pauseGuidance);
  try
  {
    await button('Save narration settings').click();
    await readingGuidance;
    assert.equal(await chart.evaluate(node => node.isConnected), true);
    assert.equal(await promptRow('System & style').locator('dd').textContent(), plainSystemEstimate);
    releaseGuidance();
    await page.waitForFunction(previous =>
      Array.from(document.querySelectorAll('.prompt-breakdown > div')).some(row =>
        row.querySelector('dt')?.textContent === 'System & style' && row.querySelector('dd')?.textContent !== previous), plainSystemEstimate);
    assert.equal(await chart.evaluate(node => node.isConnected), true);
  }
  finally
  {
    releaseGuidance();
    await page.unroute('**/wails/runtime', pauseGuidance);
  }
  await button('Narration style').click();
  await page.locator('.author-notes summary').click();
  await page.getByLabel('Author notes', { exact: true }).fill('Keep the brass key visible.');
  await button('Save author notes').click();
  await promptRow('Author notes').waitFor();
  await input.fill('Next.');
  await panel.getByText('Older story trimmed to its character limit.').waitFor();
  await activationRow('🗝 Key').getByText('Matched “brass shutters” in latest accepted passage').waitFor();
  await button('Generate continuation').click();
  await proposal.waitFor();
  await inspect();
  assert.equal(requests[2].messages[1].content, 'Accepted story so far:\n\nwing open.');
  assert.match(requests[2].messages[0].content, /🗝 Key/);
  await inspector.getByText(/Older accepted history was trimmed/).waitFor();
  assert.equal(await promptRow('History').locator('dd').textContent(), String(estimate(requests[2].messages[1].content)));
  setOverflow(true);
  await button('Retry').click();
  await page.getByRole('alert').getByText(/exceeds the model’s context capacity/).waitFor();
  assert.equal(await input.inputValue(), 'Next.');
  assert.equal(requests.length, 4, 'A generic overflow does not send another request');
  setOverflow(false);

  const required = async () => (await Promise.all(['System & style', 'Author notes', 'Player input']
    .map(section => promptRow(section).locator('dd').textContent()))).reduce((sum, count) => sum + Number(count), 0);
  const smallWindow = await required() + 3200 + 7;
  const saveWindow = async (capacity, reserve, target = page) =>
  {
    await target.getByLabel('Model context limit (tokens)').fill(String(capacity));
    await target.getByLabel('Reply allowance (tokens)').fill(String(reserve));
    await button('Save and use profile', target).click();
    await preset(target).waitFor({ state: 'detached' });
  };
  await openModels();
  await saveWindow(smallWindow, 3200);
  await panel.getByText('Older story trimmed to the estimated token budget.').waitFor();
  await activationRow('Observatory').getByText(/Estimated token budget/).waitFor();
  await activationRow('🗝 Key').getByText(/Estimated token budget/).waitFor();
  await button('Generate continuation').click();
  await proposal.waitFor();
  assert.doesNotMatch(requests[4].messages[0].content, /Observatory|🗝 Key/);
  assert.equal(requests[4].messages[1].content, 'Accepted story so far:\n\npen.');
  assert.equal(await promptRow('History').locator('dd').textContent(), String(estimate(requests[4].messages[1].content)));

  const retrySettings = await page.context().newPage();
  await retrySettings.goto(page.url());
  await openModels(retrySettings);
  await limit('Accepted history', retrySettings).fill('100');
  await retrySettings.waitForFunction(() => !document.querySelector('[aria-label="Close model settings"]').disabled);
  await saveWindow(12000, 0, retrySettings);
  const savedStory = await call('Read');
  failNextRequest({ error: { code: 400, type: 'exceed_context_size_error', message: 'Fixture provider details.', n_ctx: 60, n_prompt_tokens: 62 } });
  await button('Retry').click();
  await proposal.waitFor();
  assert.equal(requests.length, 7, 'Measured overflow produces exactly one automatic retry');
  const [initial, retry] = requests.slice(5);
  assert.equal(retry.model, initial.model);
  assert.deepEqual(retry.messages[0], initial.messages[0]);
  assert.match(initial.messages[0].content, /🗝 Key/);
  assert.match(initial.messages[1].content, /brass shutters/);
  assert.doesNotMatch(retry.messages[1].content, /brass shutters/);
  assert.deepEqual(retry.messages.at(-1), initial.messages.at(-1));
  assert.equal(estimate(initial.messages[1].content) - estimate(retry.messages[1].content), 5);
  assert.deepEqual(await call('Read'), savedStory);
  assert.equal(await input.inputValue(), 'Next.');
  await inspect();
  await activationRow('🗝 Key', inspector).getByText('Matched “brass shutters” in latest accepted passage').waitFor();
  const attempts = inspector.locator('.story-request');
  await attempts.nth(0).locator('summary').click();
  await attempts.nth(0).getByText('Server reported 62 input tokens and a 60-token context window.').waitFor();
  await attempts.nth(1).locator('summary').click();
  await attempts.nth(1).getByText(/target of 5 estimated tokens/).waitFor();
  assert.deepEqual(await attempts.nth(0).locator('pre').allTextContents(), initial.messages.map(message => message.content));
  assert.deepEqual(await attempts.nth(1).locator('pre').allTextContents(), retry.messages.map(message => message.content));
  await openModels(retrySettings);
  await saveWindow(12000, 3200, retrySettings);
  await retrySettings.close();
  await panel.getByText('3,200 tokens reserved for the reply in this preview.').waitFor();
  assert.deepEqual(await attempts.nth(1).locator('pre').allTextContents(), retry.messages.map(message => message.content));

  for (const [width, theme] of [[390, 'bright'], [768, 'dark'], [1024, 'bright'], [1440, 'dark']])
  {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(value => document.documentElement.dataset.loreboundUi = value, theme);
    if (width < 1024)
    {
      await button('World').click();
      assert.equal(await page.locator('.story-pane').isVisible(), false);
    }
    await promptTotal.waitFor();
    assert.equal(await page.locator('.prompt-bar').evaluate(element => element.getBoundingClientRect().height), 8);
    assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('.context-rail').screenshot({ path: join(artifacts, `context-${theme}-${width}.png`) });
    if (width < 1024)
    {
      await button('Story').click();
      assert.equal(await panel.isVisible(), false);
      assert.equal(await input.isVisible(), true);
    }
  }
  await button('Library').click();
  await page.getByLabel('Adventure title').fill('Blank context');
  await button('Start blank adventure').click();
  await page.getByRole('heading', { name: 'Blank context' }).waitFor();
  await tab('Context').click();
  await panel.getByText(/≈ .*12,000/).waitFor();
  assert.deepEqual(await panel.locator('.prompt-breakdown dt').allTextContents(), ['System & style']);
  assert.equal(requests.length, 7, 'Changing adventures previews a fresh prompt without contacting the provider');

  await verifyRestart();
});
