import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserFixture } from '../support/browser.mjs';
import { allowModelOrigin, readRequestText, replyWithNoItemChanges, startModelServer } from '../support/model-server.mjs';

test('Accepted history is compacted and retained with its provenance', async t =>
{
  const { base, newContext, verifyRestart } = await browserFixture(t, { allowProvider: true });
  const calls = [];
  const continued = 'The lamplighter walked down the alley and set the lantern beside the old wooden gate. ';
  const modelOrigin = await startModelServer(t, async (request, response) =>
  {
    allowModelOrigin(response, base);
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const requestText = await readRequestText(request);
    const body = JSON.parse(requestText);
    if (replyWithNoItemChanges(body, response)) return;
    const compaction = body.messages[0].content.startsWith('Summarize the source fiction');
    calls.push({ compaction, body });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: compaction ? 'The lamps were lit.' : continued }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 250, completion_tokens: 15, prompt_cache_hit_tokens: 120, prompt_cache_miss_tokens: 130 }
    }));
  });
  const context = await newContext();
  const page = await context.newPage();
  const button = name => page.getByRole('button', { name, exact: true });
  try
  {
    await page.goto(base);
    await page.getByLabel('Adventure title').fill('Compaction contract');
    await button('Start blank adventure').click();
    await page.getByRole('heading', { name: 'Compaction contract', exact: true }).waitFor();
    const adventureId = new URL(page.url()).searchParams.get('adventure');
    const library = await page.evaluate(() => window.wails.Call.ByName('main.LibraryService.List'));
    const target = { schemaVersion: 4, epoch: library.epoch, adventureId };
    const call = (method, value = target) => page.evaluate(({ method, value }) =>
      window.wails.Call.ByName(`main.LibraryService.${method}`, value), { method, value });
    const connectionTarget = { schemaVersion: 4, epoch: library.epoch };
    const prior = await call('ReadConnections', connectionTarget);
    const profile = { id: 'compaction-fixture', kind: 'custom', name: 'Compaction fixture', model: 'fixture',
      baseUrl: `${modelOrigin}/v1`, timeoutMs: 10000,
      contextWindowTokens: 2048, replyReserveTokens: 128,
      compaction: { protected: 60, chunk: 100, retained: .2, merge: 500, merged: .5 } };
    await call('SaveConnections', { ...connectionTarget, expectedRevision: prior.revision,
      mode: 'local', activeProfileId: profile.id, profiles: [...prior.profiles, profile] });
    await page.reload();
    await page.getByRole('tab', { name: 'Context', exact: true }).click();
    const policy = page.getByLabel('Compaction timing');
    await policy.waitFor();
    assert.equal(await policy.inputValue(), 'needed');
    const longInput = 'I watch the lamplighter from a distance, well past the gate and beyond the tree line.';
    const input = page.getByRole('textbox', { name: 'Story input', exact: true });
    async function accept(text, count)
    {
      await input.fill(text);
      await button('Generate continuation').click();
      await button('Accept turn').click();
      await page.locator('.accepted-turn').nth(count - 1).waitFor();
    }
    await accept(longInput, 1);
    await page.getByRole('heading', { name: 'Story compaction', exact: true }).waitFor();
    assert.equal(calls.filter(call => call.compaction).length, 0);
    await policy.selectOption('idle');
    await policy.waitFor();
    await page.waitForFunction(() => !document.getElementById('compaction-policy')?.disabled);
    assert.equal((await call('ReadCompactions')).idle, true);
    await accept(longInput + ' Another evening passed.', 2);
    const summary = page.getByText('Level 1 · 2 source passages', { exact: true });
    await summary.waitFor();
    const compactions = await call('ReadCompactions');
    assert.equal(compactions.summaries[0].text, 'The lamps were lit.');
    const sent = calls.find(call => call.compaction).body.messages[1].content;
    assert.ok(sent.includes(longInput));
    assert.ok(!sent.includes('Another evening passed.'));
    assert.equal(sent.split(continued.trim()).length, 2, 'Newly accepted tail stays protected');

    await input.fill('I return to the gate.');
    const breakdown = page.locator('dl[aria-label="Estimated tokens by section"]');
    const historyRow = breakdown.locator('div').filter({ has: page.getByText('History', { exact: true }) });
    await historyRow.waitFor();
    await summary.click();
    await page.getByText(/Selected for the next prompt/).waitFor();
    const source = page.getByRole('link', { name: 'Source passage 1', exact: true });
    assert.equal(await source.getAttribute('href'), '#passage-' + compactions.summaries[0].sources[0].passageId);
    const historyTokens = Number(await historyRow.locator('dd').textContent());
    assert.equal(await breakdown.getByText('Memory summaries', { exact: true }).count(), 0);
    assert.equal(await page.locator('.prompt-bar [data-section="history"]').count(), 1);
    await button('Generate continuation').click();
    await button('Accept turn').waitFor();
    const narration = calls.at(-1);
    assert.equal(narration.compaction, false);
    assert.ok(narration.body.messages.some(message => message.content.includes('The lamps were lit.')));
    assert.ok(narration.body.messages.some(message => message.content.includes(continued.trim())));
    assert.equal(historyTokens, Math.ceil(Buffer.byteLength(narration.body.messages[1].content) / 4));
    assert.equal(calls.filter(call => call.compaction).length, 1);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.accepted-turn').nth(1).waitFor();
    assert.ok((await page.locator('.accepted-turn').first().textContent()).includes(longInput));
    assert.deepEqual(await call('ReadCompactions'), compactions);
    assert.equal(calls.filter(call => call.compaction).length, 1, 'Reopening does not trigger idle compaction');
    await call('SaveCompactionPolicy', { ...target, idle: false });
    const currentSettings = await call('ReadConnections', connectionTarget);
    await call('SaveConnections', { ...connectionTarget, expectedRevision: currentSettings.revision,
      mode: 'local', activeProfileId: profile.id, profiles: currentSettings.profiles.map(item => item.id === profile.id
        ? { ...item, contextWindowTokens: 160, replyReserveTokens: 71 } : item) });
    await page.reload();
    await input.fill('I return to the gate.');
    const count = calls.length;
    await button('Generate continuation').click();
    await button('Accept turn').waitFor();
    assert.deepEqual(calls.slice(count).map(call => call.compaction), [true, false],
      'When needed runs one foreground compaction before narration at capacity');
    assert.equal((await call('ReadCompactions')).summaries.length, 2);
    assert.ok(calls.at(-1).body.messages.some(message => message.content.includes('Story summary:')));
    await button('Discard').click();
    await call('SaveConnections', { ...connectionTarget, expectedRevision: (await call('ReadConnections', connectionTarget)).revision,
      mode: prior.mode, activeProfileId: prior.activeProfileId, profiles: prior.profiles });
  }
  finally
  {
    await context.close();
  }
  await verifyRestart();
});
