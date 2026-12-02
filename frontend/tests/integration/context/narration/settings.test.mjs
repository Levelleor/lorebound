import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { narrationControls, openNarration } from './fixtures.mjs';

test('Saved narration guides each request and survives conflicts and uncertain saves', async t =>
{
  const { page, artifacts, target, call, read, settings, requests, finishStream, verifyRestart } = await openNarration(t);
  const { openStyle, fillStyle, save, storyView } = narrationControls(page);
  await page.getByLabel('Story input', { exact: true }).fill('Retain the lantern input.');
  await openStyle();
  await fillStyle();
  await save();
  const saved = await settings();

  const generate = () => page.getByRole('button', { name: 'Generate continuation', exact: true }).click();
  const proposal = page.getByRole('region', { name: 'Proposed turn', exact: true });
  await generate();
  await proposal.waitFor();
  const prompt = requests.at(-1).messages[0].content;
  assert.match(prompt, /Perspective: third person\.\nTense: past\.\nGenre: Harbour mystery\nTone: Quietly ominous\nPacing: slow\.\nDesired response length: brief/);
  assert.ok(prompt.endsWith(saved.style.instructions), 'Full custom guidance sent');
  await page.locator('.generation-inspector > summary').click();
  assert.equal(await page.locator('.generation-inspector .style-guidance').innerText(), prompt.split('\n\n')[1]);
  assert.equal(await page.locator('.generation-inspector .author-notes-guidance').count(), 0);
  assert.match(await page.locator('.generation-inspector').innerText(), /No author notes were sent with this attempt\./);
  for (const theme of ['dark', 'bright'])
  {
    await page.evaluate(theme => document.documentElement.dataset.loreboundUi = theme, theme);
    for (const width of [390, 768, 1024, 1440])
    {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('.generation-inspector .style-guidance').scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (artifacts) await page.screenshot({ path: join(artifacts, `narration-details-${theme}-${width}.png`) });
    }
  }
  await page.getByRole('button', { name: 'Accept turn', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.accepted-turn').length === 2);
  const accepted = await read();

  // A stale form cannot silently overwrite a newer tab's current preferences.
  const other = await page.context().newPage();
  await other.goto(page.url(), { waitUntil: 'networkidle' });
  await openStyle();
  await openStyle(other);
  await other.getByLabel('Tone', { exact: true }).fill('Warm and hopeful');
  await other.getByRole('button', { name: 'Save narration settings', exact: true }).click();
  await other.getByRole('region', { name: 'Narration style', exact: true }).waitFor({ state: 'detached' });
  await page.getByLabel('Tone', { exact: true }).fill('Stale form');
  await page.getByRole('button', { name: 'Save narration settings', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'changed elsewhere' }).waitFor();
  assert.equal(await page.getByLabel('Tone', { exact: true }).inputValue(), 'Stale form');
  await page.getByRole('button', { name: 'Reload settings', exact: true }).click();
  await page.getByLabel('Tone', { exact: true }).filter({ visible: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#narration-tone')?.value === 'Warm and hopeful');
  await page.getByLabel('Tense', { exact: true }).selectOption('present');
  // Drop the reply after the real save; the identical retry resolves the saved value.
  let dropped = false;
  await page.route('**/wails/runtime', async route =>
  {
    if (!dropped && route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.SaveNarration')
    {
      dropped = true;
      await route.fetch();
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Save narration settings', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'could not be confirmed' }).waitFor();
  assert.equal(dropped, true);
  const uncertain = await settings();
  await save();
  await page.unroute('**/wails/runtime');
  assert.deepEqual(await settings(), uncertain, 'Uncertain-save retry adds no extra revision');
  assert.deepEqual(await read(), accepted);
  await other.close();
  await storyView();

  // Read failure blocks provider submission and retains the composer.
  await page.getByLabel('Story input', { exact: true }).fill('Keep after settings failure.');
  await page.route('**/wails/runtime', async route =>
  {
    if (route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.ReadNarration') await route.abort('failed');
    else await route.continue();
  });
  const requestCount = requests.length;
  await generate();
  await page.getByRole('alert').filter({ hasText: 'no model request was sent' }).waitFor();
  assert.equal(requests.length, requestCount);
  assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), 'Keep after settings failure.');
  assert.deepEqual(await read(), accepted);
  await page.unroute('**/wails/runtime');

  // Stop while the settings read is pending must prevent a late provider request.
  let releaseRead;
  let readStarted;
  const waitingRead = new Promise(resolve => readStarted = resolve);
  const continueRead = new Promise(resolve => releaseRead = resolve);
  await page.route('**/wails/runtime', async route =>
  {
    if (route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.ReadNarration')
    {
      const response = await route.fetch();
      readStarted();
      await continueRead;
      await route.fulfill({ response });
      return;
    }
    await route.continue();
  });
  await generate();
  await waitingRead;
  await page.getByRole('button', { name: 'Stop generation', exact: true }).click();
  releaseRead();
  await page.unrouteAll({ behavior: 'wait' });
  assert.equal(requests.length, requestCount, 'Late settings reads cannot start a stopped generation');
  assert.deepEqual(await read(), accepted);

  // Each attempt reads current saved settings, including Retry without a workspace reload.
  await generate();
  await proposal.waitFor();
  assert.match(requests.at(-1).messages[0].content, /Tense: present\./);
  assert.match(requests.at(-1).messages[0].content, /Tone: Warm and hopeful/);
  let current = await settings();
  await call('SaveNarration', { ...target, expectedRevision: current.revision, style: { ...current.style, tone: 'New direction for Retry' } });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await proposal.waitFor();
  assert.match(requests.at(-1).messages[0].content, /Tone: New direction for Retry/);
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.getByLabel('Stream output', { exact: false }).check();
  await generate();
  await page.getByRole('region', { name: 'Generating proposal', exact: true }).getByText('Simulated styled preview.', { exact: true }).waitFor();
  current = await settings();
  await call('SaveNarration', { ...target, expectedRevision: current.revision, style: { ...current.style, tone: 'Changed during stream' } });
  await page.locator('.generation-inspector > summary').click();
  assert.match(await page.locator('.generation-inspector .style-guidance').innerText(), /Tone: New direction for Retry/);
  await page.getByRole('button', { name: 'Stop generation', exact: true }).click();
  finishStream();
  assert.deepEqual(await read(), accepted, 'Settings changes and stopped streams preserve canon');
  assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), 'Keep after settings failure.');

  // Simulate a replacement library with the same adventure ID while a form is open.
  // Responses change identity; the real host rejects the translated obsolete save.
  await openStyle();
  await page.getByLabel('Tone', { exact: true }).fill('Retained old-library form');
  const beforeReplacement = await settings();
  let submittedEpoch = '';
  await page.route('**/wails/runtime', async route =>
  {
    const payload = route.request().postDataJSON();
    const method = payload?.args?.methodName;
    if (method === 'main.LibraryService.List' || method === 'main.LibraryService.Read')
    {
      const body = method.endsWith('.Read')
        ? { ...payload, args: { ...payload.args, args: [{ ...payload.args.args[0], epoch: target.epoch }] } }
        : payload;
      const response = await route.fetch({ postData: body });
      const value = await response.json();
      value.epoch = 'replacement-library-fixture';
      if (value.adventure) value.adventure.title = 'Replacement library fixture';
      await route.fulfill({ response, json: value });
      return;
    }
    if (method === 'main.LibraryService.SaveNarration')
    {
      submittedEpoch = payload.args.args[0].epoch;
      const response = await route.fetch({ postData: { ...payload, args: { ...payload.args, args: [{ ...payload.args.args[0], epoch: 'obsolete-library-fixture' }] } } });
      await route.fulfill({ response });
      return;
    }
    await route.continue();
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('heading', { name: 'Replacement library fixture', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Save narration settings', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'The library changed' }).waitFor();
  assert.equal(submittedEpoch, target.epoch, 'Retained form must not borrow a replacement library epoch');
  assert.equal(await page.getByLabel('Tone', { exact: true }).inputValue(), 'Retained old-library form');
  await page.unroute('**/wails/runtime');
  assert.deepEqual(await settings(), beforeReplacement);
  assert.deepEqual(await read(), accepted);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload({ waitUntil: 'networkidle' });
  await verifyRestart();
});
