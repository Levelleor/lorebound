import assert from 'node:assert/strict';
import { documentToText } from '../../../src/lib/story.ts';
import { browserFixture } from '../../integration/support/browser.mjs';
import { callLibrary, createAdventure, openLibrary } from '../../integration/support/library.mjs';

export async function acceptLiveStory(t, provider, { title, input })
{
  const { base, newPage, verifyRestart } = await browserFixture(t, { allowProvider: true });
  const page = await newPage();
  page.setDefaultTimeout(10000);
  const adventureId = await createAdventure(page, base, title);
  const { schemaVersion, epoch } = await callLibrary(page, 'List');
  const read = target => callLibrary(target, 'Read', { schemaVersion, epoch, adventureId });

  await page.getByRole('button', { name: 'Model settings', exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Server type', { exact: true }).selectOption('llamacpp');
  await page.getByLabel('Connection name', { exact: true }).fill('Live Qwen');
  await page.getByLabel('API base URL', { exact: true }).fill(provider.baseUrl);
  await page.getByLabel('Model ID', { exact: true }).fill(provider.model);
  await page.getByLabel('Request timeout (seconds)').fill('90');
  await page.getByRole('button', { name: 'Save and use profile', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  await page.getByLabel('Story input', { exact: true }).fill(input);
  const [response] = await Promise.all([
    page.waitForResponse(
      reply => reply.url() === `${provider.baseUrl}/chat/completions` && reply.request().method() === 'POST',
      { timeout: 95000 }
    ),
    page.getByRole('button', { name: 'Generate continuation', exact: true }).click()
  ]);
  assert.equal(response.request().postDataJSON().model, provider.model);
  assert.ok(response.ok(), `llama.cpp returned HTTP ${response.status()}`);
  const reply = (await response.json()).choices[0]?.message?.content?.trim();
  assert.ok(reply, 'Qwen returned an empty continuation');

  const accept = page.getByRole('button', { name: 'Accept turn', exact: true });
  await accept.waitFor({ timeout: 95000 });
  assert.deepEqual((await read(page)).turns, [], 'The proposal should stay provisional until Accept turn');
  await accept.click();
  await page.getByText('✓ Saved', { exact: true }).waitFor();
  const saved = await read(page);
  assert.equal(saved.turns.length, 1);
  const [authored, generated] = saved.turns[0].passages;
  assert.equal(documentToText(authored.body), input);
  assert.equal(documentToText(generated.body), reply, 'Lorebound should persist the live continuation');
  t.diagnostic(`Accepted Qwen continuation: ${JSON.stringify(reply)}`);

  await verifyRestart();
  const reopened = await newPage();
  await openLibrary(reopened, base);
  await reopened.locator(`[data-adventure-id="${adventureId}"]`).click();
  await reopened.getByRole('heading', { name: title, exact: true }).waitFor();
  await reopened.locator('.accepted-turn').waitFor();
  const snapshot = await read(reopened);
  assert.deepEqual(snapshot, saved, 'The accepted turn and its effects should survive restart');
  t.diagnostic(`Reopened the accepted Story turn with ${snapshot.turns[0].events.length} saved world effects.`);
  return { page: reopened, snapshot };
}
