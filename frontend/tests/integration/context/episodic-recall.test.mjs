import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserFixture } from '../support/browser.mjs';
import { allowModelOrigin, readRequestText, replyWithNoItemChanges, startModelServer } from '../support/model-server.mjs';

test('Episodic recall retrieves relevant accepted passages for Story', async t =>
{
  const { base, newContext, verifyRestart } = await browserFixture(t, { allowProvider: true });
  const requests = [];
  const modelOrigin = await startModelServer(t, async (request, response) =>
  {
    allowModelOrigin(response, base);
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const requestText = await readRequestText(request);
    const body = JSON.parse(requestText);
    if (replyWithNoItemChanges(body, response)) return;
    requests.push(body);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: 'You look around the inn.' }, finish_reason: 'stop' }]
    }));
  });

  const context = await newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const call = (method, ...args) => page.evaluate(({ method, args }) =>
    window.wails.Call.ByName(`main.LibraryService.${method}`, ...args), { method, args });
  const button = name => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('Story input', { exact: true });
  const toggle = page.getByRole('checkbox', { name: 'Episodic recall', exact: true });
  const toggleText = page.locator('label').filter({ has: toggle }).getByText('Episodic recall', { exact: true });
  const preview = page.getByRole('region', { name: 'Planned episodic recall' });
  const recallSegment = page.locator('.prompt-bar [data-section="recall"]');
  const recallSwatch = page.locator('.prompt-breakdown .swatch[data-section="recall"]');
  const historySegment = page.locator('.prompt-bar [data-section="history"]');
  async function checkRecallPresentation()
  {
    const [checkbox, label, segment, swatch, history] = await Promise.all([
      toggle.boundingBox(),
      toggleText.boundingBox(),
      recallSegment.evaluate(node => ({ color: getComputedStyle(node).backgroundColor, width: node.getBoundingClientRect().width })),
      recallSwatch.evaluate(node => getComputedStyle(node).backgroundColor),
      historySegment.evaluate(node => getComputedStyle(node).backgroundColor)
    ]);
    assert.ok(checkbox && label && checkbox.width < 24 && checkbox.x + checkbox.width <= label.x);
    assert.ok(Math.abs(checkbox.y + checkbox.height / 2 - label.y - label.height / 2) < 3);
    assert.ok(segment.width > 0);
    assert.equal(segment.color, swatch);
    assert.notEqual(segment.color, 'rgba(0, 0, 0, 0)');
    assert.notEqual(segment.color, history);
  }
  const origin = 'The innkeeper hid the glass compass beneath the floorboard.';
  const edited = 'The innkeeper hid the glass compass in a drawer.';
  const text = 'I look for the glass compass.';
  const body = value => ({ schemaVersion: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] });
  let restoreModels;
  try
  {
    await page.goto(base);
    const { epoch } = await call('List');
    const connections = { schemaVersion: 4, epoch };
    const target = { ...connections, adventureId: 'episodic-recall-fixture' };
    const prior = await call('ReadConnections', connections);
    const profile = { id: 'recall-fixture', kind: 'custom', name: 'Recall fixture', model: 'fixture', timeoutMs: 10000,
      baseUrl: `${modelOrigin}/v1`, contextWindowTokens: 512, replyReserveTokens: 64,
      compaction: { protected: 32, chunk: 2000, retained: .2, merge: 5000, merged: .5 } };
    await call('SaveConnections', { ...connections, expectedRevision: prior.revision,
      mode: 'local', activeProfileId: profile.id, profiles: [...prior.profiles, profile] });
    restoreModels = async () => call('SaveConnections', {
      ...connections, expectedRevision: (await call('ReadConnections', connections)).revision,
      mode: prior.mode, activeProfileId: prior.activeProfileId, profiles: prior.profiles
    });
    await call('Create', { ...target, operationId: 'create-recall-fixture', title: 'Recall contract', baseline: { schemaVersion: 1 } });
    for (const [index, prose] of [origin, 'Mara opened the inn and put away the ivory spool.', 'Outside, the rain fell.', 'At the bridge, she lowered the silver lantern.'].entries())
    {
      await call('Commit', { ...target, kind: 'append_story_turn', expectedVersion: index, operationId: `recall-append-${index}`,
        turn: { schemaVersion: 1, id: `recall-turn-${index}`, order: index + 1, events: [],
          passages: [
            { id: `recall-passage-${index}`, source: 'authored', body: body(prose) },
            { id: `recall-reply-${index}`, source: 'generated', body: body('Dusk settled over the town.') }
          ] } });
    }
    async function compactSource(version, prose)
    {
      const job = { ...target, id: `recall-summary-${version}`, version, policyRevision: 0, modelRevision: prior.revision + 1, idle: false };
      await call('BeginCompaction', job);
      await call('FinishCompaction', { ...job, summary: { id: job.id, level: 1, text: 'The traveller visited the inn.',
        sources: [{ passageId: 'recall-passage-0', start: 0, end: prose.length }], children: [] } });
    }
    await compactSource(4, origin);
    const url = `${base}/?adventure=${target.adventureId}`;
    await page.goto(url);
    await page.getByRole('tab', { name: 'Context', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.recall-panel input')?.disabled);
    await page.getByRole('heading', { name: 'Story compaction', exact: true }).waitFor();
    assert.equal(await toggle.isChecked(), false);
    const chart = await page.locator('.prompt-bar').elementHandle();
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const settingsReads = [];
    const previewMethods = new Set(['ReadConnections', 'ReadNarration', 'ReadAuthorNotes', 'ReadLorebook', 'ReadCompactions', 'ReadStoryRecall']);
    const { promise: saving, resolve: saveStarted } = Promise.withResolvers();
    const { promise: finishSave, resolve: releaseSave } = Promise.withResolvers();
    const pauseRecallSave = async route =>
    {
      const method = route.request().postDataJSON()?.args?.methodName?.split('.').at(-1);
      if (previewMethods.has(method)) settingsReads.push(method);
      if (method === 'SaveStoryRecall')
      {
        saveStarted();
        await finishSave;
      }
      return route.continue();
    };
    await page.route('**/wails/runtime', pauseRecallSave);
    try
    {
      const storyRead = page.waitForResponse(response => response.request().postDataJSON()?.args?.methodName === 'main.LibraryService.Read');
      await refresh();
      await storyRead;
      await page.waitForFunction(() => !document.querySelector('#story-input')?.disabled);
      assert.deepEqual(settingsReads, [], 'Focus on unchanged history does not reload Context settings');
      assert.equal(await chart.evaluate(node => node.isConnected), true);

      await input.fill(text);
      await toggleText.click();
      await saving;
      assert.equal(await chart.evaluate(node => node.isConnected), true, 'The existing chart remains visible while recall saves');
      releaseSave();
      await preview.getByText(origin, { exact: true }).waitFor();
      assert.equal(await chart.evaluate(node => node.isConnected), true, 'The new recall segment updates the existing chart');
      assert.ok(settingsReads.every(method => method === 'ReadStoryRecall'), 'A recall save refreshes only recall');
    }
    finally
    {
      releaseSave();
      await page.unroute('**/wails/runtime', pauseRecallSave);
    }
    assert.equal(await toggle.isChecked(), true);
    await checkRecallPresentation();

    await page.setViewportSize({ width: 390, height: 840 });
    await button('World').click();
    await page.evaluate(() => { document.documentElement.dataset.loreboundUi = 'bright'; });
    await checkRecallPresentation();
    await page.evaluate(() => { delete document.documentElement.dataset.loreboundUi; });
    const source = preview.getByRole('link', { name: 'Source passage · Turn 1' });
    await source.focus();
    await source.press('Enter');
    assert.equal(await page.locator('#passage-recall-passage-0').evaluate(node => node === document.activeElement), true);
    await page.setViewportSize({ width: 1440, height: 900 });

    await button('Generate continuation').click();
    await button('Accept turn').waitFor();
    assert.equal(requests.length, 1, 'Search needs no provider call');
    assert.ok(requests[0].messages.some(message => message.content.endsWith('Earlier story excerpts:\n\n' + origin)));
    assert.ok(requests[0].messages.some(message => message.content.includes('The traveller visited the inn.')));
    assert.ok(requests[0].messages.every(message => !message.content.includes('recall-passage-0')));
    await button('Retry').click();
    await button('Accept turn').waitFor();
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0], requests[1]);
    await button('Discard').click();
    await page.locator('.generation-inspector > summary').click();
    const attempt = page.locator('.story-request');
    await attempt.locator('summary').click();
    await attempt.getByText(origin, { exact: true }).waitFor();

    const second = await context.newPage();
    await second.goto(url);
    await second.getByRole('tab', { name: 'Context', exact: true }).click();
    const otherToggle = second.getByRole('checkbox', { name: 'Episodic recall', exact: true });
    await otherToggle.uncheck();
    await preview.waitFor({ state: 'hidden' });
    await otherToggle.check();
    await preview.getByText(origin, { exact: true }).waitFor();
    const otherCall = (method, value) => second.evaluate(({ method, value }) =>
      window.wails.Call.ByName(`main.LibraryService.${method}`, value), { method, value });
    await otherCall('Commit', { ...target, kind: 'edit_authored_passage', operationId: 'recall-edit-drawer',
      expectedVersion: 4, turnId: 'recall-turn-0', passageId: 'recall-passage-0', later: 'keep', body: body(edited) });
    await compactSource(5, edited);
    await refresh();
    await preview.getByText(edited, { exact: true }).waitFor();
    await attempt.getByText(origin, { exact: true }).waitFor();
    await button('Generate continuation').click();
    await button('Accept turn').waitFor();
    assert.equal(requests.length, 3);
    assert.ok(requests.at(-1).messages.some(message => message.content.endsWith('Earlier story excerpts:\n\n' + edited)));
    await button('Discard').click();

    const newest = 'The innkeeper hid the glass compass behind a painting.';
    const matchRead = route => route.request().postDataJSON()?.args?.methodName === 'main.LibraryService.ReadStoryRecall';
    let release;
    let waiting;
    const inFlight = new Promise(resolve => { waiting = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    let reads = 0;
    const pauseCheck = async route =>
    {
      if (!matchRead(route) || ++reads !== 2) return route.continue();
      waiting();
      await gate;
      return route.continue();
    };
    await page.route('**/wails/runtime', pauseCheck);
    try
    {
      await button('Generate continuation').click();
      await inFlight;
      await otherCall('Commit', { ...target, kind: 'edit_authored_passage', operationId: 'recall-edit-other',
        expectedVersion: 5, turnId: 'recall-turn-0', passageId: 'recall-passage-0', later: 'keep', body: body(newest) });
      release();
      await page.getByRole('alert').getByText(/story or its recall setting changed/).waitFor();
      assert.equal(requests.length, 3, 'A source changed before dispatch');
    }
    finally
    {
      release();
      await page.unroute('**/wails/runtime', pauseCheck);
    }
    // Apply the browser's ordinary freshness hint after the explicit service edit.
    await refresh();
    await page.locator('#passage-recall-passage-0').getByText(newest, { exact: true }).waitFor();
    await preview.getByText(/already in the prompt/).waitFor();
    await button('Generate continuation').click();
    await button('Accept turn').waitFor();
    assert.ok(requests.at(-1).messages.some(message => message.content.includes(newest)));
    assert.ok(requests.at(-1).messages.every(message => !message.content.includes(origin)));
    await button('Discard').click();

    const forkId = 'recall-prefix-fork';
    await call('Fork', { ...connections, sourceAdventureId: target.adventureId, adventureId: forkId, title: 'Recall prefix',
      expectedVersion: 6, turnId: 'recall-turn-0', operationId: 'fork-recall-prefix' });
    await second.goto(`${base}/?adventure=${forkId}`);
    await second.getByRole('tab', { name: 'Context', exact: true }).click();
    await second.getByLabel('Story input', { exact: true }).fill('I look for the ivory spool.');
    await second.getByRole('region', { name: 'Planned episodic recall' }).getByText('No matching accepted passage.').waitFor();
    await second.close();

    await input.fill('I look for the silver lantern.');
    await preview.getByText(/already in the prompt/).waitFor();
    await call('Commit', { ...target, kind: 'undo_story_turn', expectedVersion: 6, turnId: 'recall-turn-3', operationId: 'recall-undo' });
    await refresh();
    await preview.getByText('No matching accepted passage.').waitFor();

    await input.fill('I look for the ivory spool.');
    await preview.getByText(/already in the prompt/).waitFor();
    await call('Commit', { ...target, kind: 'edit_authored_passage', expectedVersion: 7, operationId: 'recall-truncate',
      turnId: 'recall-turn-0', passageId: 'recall-passage-0', later: 'truncate', body: body(newest + ' It was well concealed.') });
    await refresh();
    await preview.getByText('No matching accepted passage.').waitFor();
    await input.fill(text);
    await page.getByRole('status', { name: 'Draft status' }).getByText('Draft saved · Not accepted story.', { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('tab', { name: 'Context', exact: true }).click();
    await preview.getByText(/already in the prompt/).waitFor();
    assert.equal(await toggle.isChecked(), true);
  }
  finally
  {
    if (restoreModels) await restoreModels();
    await context.close();
  }
  await verifyRestart();
});
