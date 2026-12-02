import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lorebookControls } from './controls.mjs';
import { openLorebook } from './fixtures.mjs';

test('Lorebook edits update keyword activation while keeping dispatched guidance stable', async t =>
{
  const { page, target, call, requests, selectProvider, setOverflow, verifyRestart } = await openLorebook(t);
  const {
    button, tab, panel, promptTotal, promptRow, activationRow, activation, triggers, estimate, drawer,
    open, save, close, proposal, inspector, inspect
  } = lorebookControls(page);
  const before = await call('Read');
  await button('Model settings').click();
  await button('Use Simulation · No AI').click();
  await tab('Context').click();
  await panel.getByText(/Select a local profile/).waitFor();
  await selectProvider();

  const input = page.getByRole('textbox', { name: 'Story input', exact: true });
  await tab('Scene').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await tab('Context').getAttribute('aria-selected'), 'true');
  assert.equal(await tab('Context').evaluate(element => element === document.activeElement), true);
  await promptTotal.waitFor();
  await panel.getByText(/Model limit unknown/).waitFor();
  await panel.getByText('Reply allowance unknown.').waitFor();
  assert.equal(await promptRow('Player input').count(), 0);
  assert.equal(requests.length, 0, 'The sidebar previews a blank Story without provider calls');
  await input.fill('I approach the observatory.');
  await promptRow('Player input').waitFor();
  await page.getByText('Draft saved · Not accepted story.', { exact: true }).waitFor();
  const draftTarget = { ...target, target: 'composer_story' };
  const draft = await call('ReadDraft', draftTarget);
  await button('Lorebook').focus();
  await page.keyboard.press('Enter');
  await drawer().getByText('No Lorebook entries yet.').waitFor();
  await button('New entry').click();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'lore-title');
  await page.getByLabel('Entry title').fill('Observatory');
  await page.getByLabel('Entry type').selectOption('place');
  const original = 'The roof opens precisely at dusk.';
  await page.getByLabel('Description', { exact: true }).fill(original);
  await page.keyboard.press('Escape');
  await drawer().waitFor({ state: 'hidden' });
  assert.equal(await button('Lorebook').evaluate(element => element === document.activeElement), true);
  assert.deepEqual((await call('ReadLorebook')).entries, [], 'Closing does not save draft lore');
  await open();
  assert.equal(await page.getByLabel('Description', { exact: true }).inputValue(), original);
  await save();
  assert.equal(await activation().inputValue(), 'exclude', 'New entries start excluded');
  await activation().selectOption('automatic');
  await button('Save entry').press('Enter');
  await drawer().getByRole('alert').getByText(/at least one keyword/).waitFor();
  assert.equal(await triggers().evaluate(element => element === document.activeElement), true);
  await triggers().fill('observatory\nHill Tower');
  await save();
  await button('New entry').click();
  await page.getByLabel('Entry title').fill('Secret Shoal');
  await page.getByLabel('Description', { exact: true }).fill('An unselected passage of lore.');
  await triggers().fill('observatory');
  await save();

  for (const [width, theme] of [[390, 'bright'], [768, 'dark'], [1024, 'bright'], [1440, 'dark']])
  {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(theme => document.documentElement.dataset.loreboundUi = theme, theme);
    const { x, width: drawerWidth } = await drawer().boundingBox();
    assert.equal(x, 0);
    assert.ok(drawerWidth <= width);
    assert.equal(await drawer().evaluate(element => element.scrollWidth <= element.clientWidth), true);
  }
  const widthBefore = (await drawer().boundingBox()).width;
  await page.getByRole('slider', { name: 'Drawer width' }).press('ArrowRight');
  assert.ok((await drawer().boundingBox()).width > widthBefore);
  await button('Expand').click();
  assert.ok((await drawer().boundingBox()).width > widthBefore + 100);
  await close();
  await promptRow('Lorebook').waitFor();
  await activationRow('Observatory').getByText('Matched “observatory” in player input').waitFor();
  await activationRow('Secret Shoal').getByText(/Excluded/).waitFor();
  assert.deepEqual(await call('Read'), before, 'Saved lore does not change the story');
  assert.deepEqual(await call('ReadDraft', draftTarget), draft, 'Saved lore does not change drafts');
  assert.equal(await input.inputValue(), draft.text);

  await button('Generate continuation').click();
  await proposal.waitFor();
  const first = await inspect();
  const system = requests[0].messages[0].content;
  assert.ok(system.endsWith(first));
  assert.match(first, /\[Place\] Observatory\nThe roof opens precisely at dusk\./);
  assert.doesNotMatch(system, /Secret Shoal|An unselected passage of lore|Hill Tower/);
  await activationRow('Observatory', inspector).getByText(/Sent/).waitFor();
  assert.ok(!system.includes((await call('ReadLorebook')).entries[0].id));
  assert.deepEqual(await panel.locator('.prompt-breakdown dd').allTextContents(),
    [system.slice(0, -(first.length + 2)), '\n\n' + first, requests[0].messages[1].content].map(text => String(estimate(text))));

  const other = await page.context().newPage();
  await other.goto(page.url());
  await open(other);
  await drawer(other).getByRole('button', { name: /Observatory/ }).click();
  const updated = 'The roof now opens before sunrise. The terrace stays in shadow until noon.';
  await other.getByLabel('Description', { exact: true }).fill(updated);
  await triggers(other).fill('approach');
  await activation(other).selectOption('exclude');
  await save(other);
  await activationRow('Observatory').getByText(/Excluded/).waitFor();
  assert.equal(await triggers(other).inputValue(), 'approach');
  await activation(other).selectOption('automatic');
  await save(other);
  await other.close();
  await promptRow('Lorebook').getByText(String(estimate('\n\n' + first.replace(original, updated))), { exact: true }).waitFor();
  assert.equal(await inspect(), first, 'An edit in another tab leaves the dispatched snapshot intact');
  await activationRow('Observatory', inspector).getByText('Matched “observatory” in player input').waitFor();
  await button('Retry').click();
  await proposal.waitFor();
  const retried = await inspect();
  assert.match(retried, /The roof now opens before sunrise\./);
  assert.ok(requests[1].messages[0].content.endsWith(retried));
  await activationRow('Observatory', inspector).getByText('Matched “approach” in player input').waitFor();

  setOverflow(true);
  await button('Retry').click();
  await page.getByRole('alert').getByText(/exceeds the model’s context capacity/).waitFor();
  assert.equal(await input.inputValue(), draft.text);
  assert.equal(await proposal.count(), 0);
  assert.equal(await page.getByText('Fixture provider details.', { exact: false }).count(), 0);
  setOverflow(false);

  const loreRead = route => route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.ReadLorebook';
  await tab('Scene').click();
  const failedRead = route => loreRead(route) ? route.abort('failed') : route.continue();
  await page.route('**/wails/runtime', failedRead);
  await button('Generate continuation').click();
  await page.getByRole('alert').getByText(/Lorebook entries could not be read/).waitFor();
  assert.equal(requests.length, 3);
  assert.equal(await input.inputValue(), draft.text);
  await page.unroute('**/wails/runtime', failedRead);

  const { promise: reading, resolve: onRead } = Promise.withResolvers();
  const { promise: unblock, resolve: release } = Promise.withResolvers();
  const delayedRead = async route =>
  {
    if (loreRead(route)) { onRead(); await unblock; }
    await route.continue();
  };
  await page.route('**/wails/runtime', delayedRead);
  try
  {
    await button('Generate continuation').click();
    await reading;
    await button('Stop generation').click();
  }
  finally { release(); }
  await page.unrouteAll({ behavior: 'wait' });
  await page.waitForLoadState('networkidle');
  assert.equal(requests.length, 3, 'Stop fences the late lore read');
  assert.equal(await input.inputValue(), draft.text);

  await verifyRestart();
});
