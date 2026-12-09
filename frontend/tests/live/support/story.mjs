import assert from 'node:assert/strict';
import { documentToText } from '../../../src/lib/story.ts';
import { browserFixture } from '../../integration/support/browser.mjs';
import { callLibrary, createAdventure, openLibrary } from '../../integration/support/library.mjs';

export async function openLiveStory(t, provider, title)
{
  const { base, newPage, verifyRestart } = await browserFixture(t, { allowProvider: true });
  let page = await newPage();
  page.setDefaultTimeout(10000);
  const adventureId = await createAdventure(page, base, title);
  const { schemaVersion, epoch } = await callLibrary(page, 'List');
  const read = () => callLibrary(page, 'Read', { schemaVersion, epoch, adventureId });

  await page.getByRole('button', { name: 'Model settings', exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Server type', { exact: true }).selectOption('llamacpp');
  await page.getByLabel('Connection name', { exact: true }).fill('Live Qwen');
  await page.getByLabel('API base URL', { exact: true }).fill(provider.baseUrl);
  await page.getByLabel('Model ID', { exact: true }).fill(provider.model);
  await page.getByLabel('Request timeout (seconds)').fill('90');
  await page.getByRole('button', { name: 'Save and use profile', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  return {
    get page() { return page; },
    read,
    async accept(input)
    {
      const before = await read();
      const completions = [];
      const collect = reply =>
      {
        if (reply.url() === `${provider.baseUrl}/chat/completions` && reply.request().method() === 'POST')
          completions.push(reply);
      };
      page.on('response', collect);
      try
      {
        await page.getByLabel('Story input', { exact: true }).fill(input);
        await page.getByRole('button', { name: 'Generate continuation', exact: true }).click();
        const accept = page.getByRole('button', { name: 'Accept turn', exact: true });
        await accept.waitFor({ timeout: 170000 });
        assert.equal(completions.length, 2, 'The browser should call the real model for narration and interpretation');
        for (const response of completions)
        {
          assert.equal(response.request().postDataJSON().model, provider.model);
          assert.ok(response.ok(), `llama.cpp returned HTTP ${response.status()}`);
        }
        const [narration, interpretation] = await Promise.all(completions.map(response => response.json()));
        const reply = narration.choices[0]?.message?.content;
        assert.ok(reply?.trim(), 'Qwen returned an empty continuation');
        assert.deepEqual(await read(), before, 'The prose and item effects should stay provisional until Accept turn');
        await accept.click();
        await page.getByText('✓ Saved', { exact: true }).waitFor();
        const saved = await read();
        assert.equal(saved.turns.length, before.turns.length + 1);
        const [authored, generated] = saved.turns.at(-1).passages;
        assert.equal(documentToText(authored.body), input);
        assert.equal(documentToText(generated.body), reply, 'Lorebound should persist the live continuation');
        t.diagnostic(`Qwen narration: ${JSON.stringify(reply)}`);
        t.diagnostic(`Qwen item interpretation: ${JSON.stringify(interpretation.choices[0]?.message?.content)}`);
        return saved;
      }
      finally { page.off('response', collect); }
    },
    async reopen()
    {
      const saved = await read();
      await verifyRestart();
      page = await newPage();
      await openLibrary(page, base);
      await page.locator(`[data-adventure-id="${adventureId}"]`).click();
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      const snapshot = await read();
      assert.deepEqual(snapshot, saved, 'The accepted turns and their events should survive restart');
      return snapshot;
    }
  };
}
