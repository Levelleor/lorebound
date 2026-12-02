import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoverModels, generateLocal, readConnections, testConnection, type ModelProfile } from '../../../src/lib/models.ts';
import type { GenerationDetails } from '../../../src/lib/generationDiagnostics.ts';

const profile: ModelProfile = { id: 'ollama', name: 'Local Ollama', kind: 'ollama', baseUrl: 'http://127.0.0.1:11434/api', model: 'local-model:latest', timeoutMs: 1000 };
const input = { input: 'A new passage.', history: ['The accepted story.'] };
const signal = () => new AbortController().signal;
const message = (content: string, done = true, done_reason: unknown = done ? 'stop' : undefined) => ({ message: { role: 'assistant', content }, done, ...(done_reason === undefined ? {} : { done_reason }) });
const json = (value: unknown) => new Response(JSON.stringify(value));

test('DEV-004E: native Ollama profiles and optional discovery use /api/tags without story or credentials', async () =>
{
  const settings = { schemaVersion: 4, epoch: 'epoch', revision: 0, mode: 'local', activeProfileId: profile.id, profiles: [profile] };
  assert.deepEqual(readConnections(settings, 'epoch'), settings);
  const result = await discoverModels(profile, signal(), async (url, options) =>
  {
    assert.equal(url, `${profile.baseUrl}/tags`);
    assert.equal(options?.method, 'GET');
    assert.equal(options?.body, undefined);
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.referrerPolicy, 'no-referrer');
    assert.deepEqual(options?.headers, {});
    return json({ models: [{ name: 'first' }, { name: 'first' }, { name: 'second' }] });
  });
  assert.deepEqual(result, ['first', 'second']);
  for (const value of [{ models: [{}] }, { models: [{ name: '\ud800' }] }, { error: 'PRIVATE', models: [] }, { data: [] }])
    await assert.rejects(discoverModels(profile, signal(), async () => json(value)), /Enter a model ID manually/);
});

test('DEV-004E: completed native requests capture settings, send prose and report only provided usage', async () =>
{
  const selected = { ...profile };
  const reports: GenerationDetails[] = [];
  let reply!: (response: Response) => void;
  const pending = generateLocal(selected, input, signal(), async (url, options) =>
  {
    assert.equal(url, `${profile.baseUrl}/chat`);
    assert.equal(options?.credentials, 'omit');
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, profile.model);
    assert.equal(body.stream, false);
    assert.deepEqual(Object.keys(body).sort(), ['messages', 'model', 'stream']);
    assert.match(body.messages[1].content, /The accepted story/);
    assert.equal(body.messages.at(-1).content, input.input);
    return new Promise(resolve => { reply = resolve; });
  }, undefined, details => reports.push(details));
  selected.model = 'different-model';
  selected.baseUrl = 'http://different-server/api';
  reply(json({ ...message('Prose. 🦉'), prompt_eval_count: 0, eval_count: 8, total_duration: 999 }));
  assert.equal(await pending, 'Prose. 🦉');
  assert.equal(reports.at(-1)?.requestedModel, profile.model);
  assert.deepEqual(reports.at(-1)?.usage, { prompt: 0, completion: 8, total: null });
  assert.doesNotMatch(JSON.stringify(reports), /total_duration|http:|Prose/);
});

test('DEV-004E: explicit native test uses a synthetic 32-token cap without forcing thinking or sending story', async () =>
{
  for (const reason of ['stop', 'length'])
  {
    assert.equal(await testConnection(profile, signal(), async (url, options) =>
    {
      assert.equal(url, `${profile.baseUrl}/chat`);
      assert.deepEqual(JSON.parse(String(options?.body)), { model: profile.model, stream: false, options: { num_predict: 32 }, messages: [{ role: 'user', content: 'Reply with OK.' }] });
      return json(message(reason === 'stop' ? 'OK.' : '', true, reason));
    }), reason === 'stop' ? 'complete' : 'limited');
  }
  await assert.rejects(testConnection(profile, signal(), async () => json(message(''))), /no text/);
  await assert.rejects(testConnection(profile, signal(), async () => json(message('Wrong reason.', true, ['stop']))), /Ollama/);
});

test('DEV-004E: Stop/timeout cancel native body reads; no terminal report survives failure', async t =>
{
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const timed of [false, true])
  {
    const controller = new AbortController();
    let cancelled = false;
    let requestSignal: AbortSignal | null = null;
    let reports = 0;
    const pending = generateLocal(profile, input, controller.signal, async (_url, options) =>
    {
      requestSignal = options!.signal!;
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'Content-Type': 'application/x-ndjson' } });
    }, () => {}, () => { reports++; });
    await new Promise<void>(resolve => queueMicrotask(resolve));
    if (timed) t.mock.timers.tick(1000);
    else controller.abort();
    await assert.rejects(pending, timed ? /timed out/ : undefined);
    assert.equal((requestSignal as AbortSignal | null)?.aborted, true);
    assert.equal(cancelled, true);
    assert.equal(reports, 1);
  }
});
