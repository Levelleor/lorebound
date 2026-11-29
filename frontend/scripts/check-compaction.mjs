import assert from 'node:assert/strict';
import { createServer } from 'node:http';

export async function exerciseCompaction(browser, base)
{
  const calls = [];
  const continued = 'The lamplighter walked down the alley and set the lantern beside the old wooden gate. ';
  const server = createServer(async (request, response) =>
  {
    response.setHeader('Access-Control-Allow-Origin', base);
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const compaction = body.messages[0].content.startsWith('Summarize the source fiction');
    calls.push({ compaction, body });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: compaction ? 'The lamps were lit.' : continued }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 250, completion_tokens: 15, prompt_cache_hit_tokens: 120, prompt_cache_miss_tokens: 130 }
    }));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const context = await browser.newContext();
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
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`, timeoutMs: 10000,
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
    await page.getByText('Level 1 · 2 source passages', { exact: true }).waitFor();
    const compactions = await call('ReadCompactions');
    assert.equal(compactions.summaries[0].text, 'The lamps were lit.');
    const sent = calls.find(call => call.compaction).body.messages[1].content;
    assert.ok(sent.includes(longInput));
    assert.ok(!sent.includes('Another evening passed.'));
    assert.equal(sent.split(continued.trim()).length, 2, 'Newly accepted tail stays protected');

    await input.fill('I return to the gate.');
    await button('Generate continuation').click();
    await button('Accept turn').waitFor();
    const narration = calls.at(-1);
    assert.equal(narration.compaction, false);
    assert.ok(narration.body.messages.some(message => message.content.includes('The lamps were lit.')));
    assert.ok(narration.body.messages.some(message => message.content.includes(continued.trim())));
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
    await new Promise(resolve => server.close(resolve));
  }
}
