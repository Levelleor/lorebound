import assert from 'node:assert/strict';
import { createServer } from 'node:http';

export async function exerciseEpisodicRecall(browser, base)
{
  const requests = [];
  const model = createServer(async (request, response) =>
  {
    response.setHeader('Access-Control-Allow-Origin', base);
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: 'You look around the inn.' }, finish_reason: 'stop' }]
    }));
  });
  await new Promise((resolve, reject) => { model.once('error', reject); model.listen(0, '127.0.0.1', resolve); });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const call = (method, ...args) => page.evaluate(({ method, args }) =>
    window.wails.Call.ByName(`main.LibraryService.${method}`, ...args), { method, args });
  const button = name => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('Story input', { exact: true });
  const toggle = page.getByRole('checkbox', { name: 'Episodic recall', exact: true });
  const preview = page.getByRole('region', { name: 'Planned episodic recall' });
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
      baseUrl: `http://127.0.0.1:${model.address().port}/v1`, contextWindowTokens: 512, replyReserveTokens: 64,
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
    assert.equal(await toggle.isChecked(), false);
    await toggle.check();
    await input.fill(text);
    await preview.getByText(origin, { exact: true }).waitFor();

    await page.setViewportSize({ width: 390, height: 840 });
    await button('World').click();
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
    const otherCall = (method, value) => second.evaluate(({ method, value }) =>
      window.wails.Call.ByName(`main.LibraryService.${method}`, value), { method, value });
    await otherCall('Commit', { ...target, kind: 'edit_authored_passage', operationId: 'recall-edit-drawer',
      expectedVersion: 4, turnId: 'recall-turn-0', passageId: 'recall-passage-0', later: 'keep', body: body(edited) });
    await compactSource(5, edited);
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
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
    await new Promise(resolve => model.close(resolve));
  }
}
