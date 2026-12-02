import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { browserFixture } from '../support/browser.mjs';
import { callLibrary, createAdventure, openLibrary } from '../support/library.mjs';

test('Keyboard creation opens a blank adventure and reload resumes its identity', async t =>
{
  const { base, newPage, verifyRestart } = await browserFixture(t);
  const page = await newPage();
  await openLibrary(page, base);
  assert.deepEqual((await callLibrary(page, 'List')).adventures, [], 'A test owns a fresh library');

  await page.getByLabel('Adventure title').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Untitled Adventure', exact: true }).waitFor();
  await page.getByText('No passages yet.', { exact: true }).waitFor();
  const id = new URL(page.url()).searchParams.get('adventure');
  assert.ok(id);
  await page.reload();
  await page.getByRole('heading', { name: 'Untitled Adventure', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('adventure'), id);
  await verifyRestart();
});

test('Blank adventure layout fits both themes from phone to desktop', async t =>
{
  const { base, artifacts, newPage, verifyRestart } = await browserFixture(t);
  const page = await newPage();
  await createAdventure(page, base, 'Responsive blank adventure');

  for (const theme of ['dark', 'bright'])
  {
    await page.evaluate(theme => document.documentElement.dataset.loreboundUi = theme, theme);
    for (const width of [390, 768, 1024, 1440])
    {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `No overflow at ${width}`);
      assert.equal(await page.locator('.topbar').evaluate(el => el.getBoundingClientRect().height), 48);
      assert.ok(await page.locator('.reader').evaluate(el => el.getBoundingClientRect().width) <= 672);
      if (width >= 1024) assert.equal(await page.locator('.context-rail').evaluate(el => el.getBoundingClientRect().width), 320);
      else
      {
        await page.getByRole('button', { name: 'World', exact: true }).click();
        await page.getByText('No characters or places recorded.', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Story', exact: true }).click();
      }
      await page.screenshot({ path: join(artifacts, `adventure-${theme}-${width}.png`), fullPage: true });
    }
  }
  await verifyRestart();
});

test('Retry after a lost Create response leaves exactly two independent adventures', async t =>
{
  const { base, newPage, verifyRestart } = await browserFixture(t);
  const page = await newPage();
  await createAdventure(page, base, 'An existing adventure');
  await openLibrary(page, base);
  const list = () => callLibrary(page, 'List');

  // Simulate losing only the success response after a real Go/SQLite write.
  let dropped = false;
  await page.route('**/wails/runtime', async route =>
  {
    const payload = route.request().postDataJSON();
    if (payload?.args?.methodName === 'main.LibraryService.Create' && !dropped)
    {
      dropped = true;
      await route.fetch(); // The real server commits before the response is lost.
      await route.abort('failed');
    } else await route.continue();
  });
  await page.getByLabel('Adventure title').fill('A winter road');
  await page.getByRole('button', { name: 'Start blank adventure' }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(dropped, true, 'The fixture must actually interrupt a Create response');
  assert.equal((await list()).adventures.length, 2, 'Write succeeded despite lost response');
  await page.getByRole('button', { name: 'Reload library', exact: true }).click();
  await page.getByRole('button', { name: 'Retry creation', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Retry creation', exact: true }).click();
  await page.getByRole('heading', { name: 'A winter road', exact: true }).waitFor();
  assert.equal((await list()).adventures.length, 2, 'Retry must not create another adventure');

  const rejected = await page.evaluate(async () =>
  {
    try
    {
      await window.wails.Call.ByName('main.LibraryService.Create', { schemaVersion: 4, epoch: 'wrong', adventureId: 'rejected', operationId: 'rejected', title: 'Rejected', baseline: { schemaVersion: 1 } });
      return false;
    } catch { return true; }
  });
  assert.equal(rejected, true);
  const saved = await list();
  assert.equal(saved.adventures.length, 2);
  for (const adventure of saved.adventures) assert.equal(adventure.version, 0);
  await verifyRestart();
});

test('A delayed adventure read cannot override a later Back navigation', async t =>
{
  const { base, artifacts, newPage, verifyRestart } = await browserFixture(t);
  const page = await newPage();
  const id = await createAdventure(page, base, 'An adventure to reopen');
  await openLibrary(page, base);

  // A delayed open must not undo a newer browser Back navigation.
  let signalRead;
  let releaseRead;
  const readSeen = new Promise(resolve => signalRead = resolve);
  const readGate = new Promise(resolve => releaseRead = resolve);
  let delayed = false;
  await page.route('**/wails/runtime', async route =>
  {
    const payload = route.request().postDataJSON();
    if (payload?.args?.methodName === 'main.LibraryService.Read' && !delayed)
    {
      delayed = true;
      const response = await route.fetch();
      signalRead();
      await readGate;
      await route.fulfill({ response });
    } else await route.continue();
  });
  await page.locator(`[data-adventure-id="${id}"]`).click();
  await readSeen;
  await page.evaluate(() => { history.pushState({}, '', '?navigation-test'); history.back(); });
  await page.getByRole('status').getByText('Library ready', { exact: true }).waitFor();
  const lateResponse = page.waitForResponse(response => response.url().endsWith('/wails/runtime') && response.request().postDataJSON()?.args?.methodName === 'main.LibraryService.Read');
  releaseRead();
  await (await lateResponse).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(new URL(page.url()).searchParams.has('adventure'), false);
  await page.getByRole('heading', { name: 'Saved adventures' }).waitFor();
  for (const width of [390, 768, 1024, 1440])
  {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: join(artifacts, `library-dark-${width}.png`), fullPage: true });
  }

  await verifyRestart();
});
