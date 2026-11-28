import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loreContext, readLorebook, type LoreEntry } from '../src/lib/lorebook.ts';
import { generateLocal, type ModelProfile } from '../src/lib/models.ts';
import type { GenerationDetails } from '../src/lib/generationDiagnostics.ts';
import { estimatePromptTokens } from '../src/lib/contextLimits.ts';
import { contextOverflow } from '../src/lib/modelTransport.ts';
import { prepareStoryPrompt, type StoryPromptMessage } from '../src/lib/storyPrompt.ts';

const request = { schemaVersion: 4, epoch: 'epoch', adventureId: 'adventure' };
const first: LoreEntry = { id: 'internal-observatory-id', revision: 1, kind: 'place', title: 'Observatory', description: 'The shutters open at dusk.', activation: 'include', triggers: [] };
const excluded: LoreEntry = { ...first, id: 'internal-other-id', title: 'Secret Shoal', description: 'Unselected lore.', activation: 'exclude' };
const second: LoreEntry = { ...first, id: 'internal-bell-id', kind: 'object', title: 'Bell', description: 'One toll.' };
const profile: ModelProfile = { id: 'profile', name: 'Test connection', kind: 'custom', baseUrl: 'http://localhost:8081/v1', model: 'fixture', timeoutMs: 1000 };
const input = { input: 'I head up the steps.', history: ['The sun is setting.'] };

test('Lorebook reads validate scope, identity and contents before generation', () =>
{
  assert.deepEqual(readLorebook({ ...request, entries: [] }, request).entries, []);
  for (const invalid of [
    { ...request, epoch: 'stale', entries: [] },
    { ...request, entries: [first, first] },
    { ...request, entries: [{ ...first, kind: 'constructor' }] },
    { ...request, entries: [{ ...first, revision: 0 }] },
    { ...request, entries: [{ ...first, description: '\ud800' }] },
    { ...request, entries: [{ ...first, activation: 'unknown' }] },
    { ...request, entries: [{ ...first, activation: 'automatic' }] },
    { ...request, entries: [{ ...first, triggers: null }] },
    { ...request, entries: [{ ...first, triggers: ['\ud800'] }] }
  ]) assert.throws(() => readLorebook(invalid, request), /unsupported_lorebook/);
});

test('Generation sends saved selected lore in order and retains the exact dispatched text', async () =>
{
  const entries = [{ ...first }, excluded, second];
  const expected = loreContext(entries);
  const updates: GenerationDetails[] = [];
  await generateLocal(profile, input, new AbortController().signal, async (_url, options) =>
  {
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(Object.keys(body).sort(), ['messages', 'model', 'stream']);
    assert.ok(body.messages[0].content.endsWith(`\n\n${expected.text}`));
    assert.ok(body.messages[0].content.indexOf('Keep the pace steady.') < body.messages[0].content.indexOf('Lorebook ('));
    assert.match(body.messages[1].content, /Accepted story so far:/);
    assert.equal(body.messages[2].content, input.input);
    assert.doesNotMatch(JSON.stringify(body), /Secret Shoal|Unselected lore|internal-/);
    entries[0].description = 'A later edit.';
    return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'The door creaks open.' } }] });
  }, undefined, details => updates.push(details), undefined, 'Keep the pace steady.', entries);
  assert.match(expected.text, /\[Place\] Observatory\nThe shutters open at dusk\.\n\n\[Object\] Bell\nOne toll\./);
  assert.deepEqual(updates.map(update => update.lorebook), [expected, expected]);
  assert.deepEqual(loreContext([excluded]), { entries: [], text: '' });
});

test('Automatic lore matches only literal whole words and phrases in player input and the latest accepted passage', () =>
{
  const automatic: LoreEntry = { ...second, activation: 'automatic', triggers: ['Old Bell', 'C++', 'Café'] };
  const entry = (trigger: string): LoreEntry => ({ ...automatic, id: trigger, title: trigger, triggers: [trigger] });
  const prompt = prepareStoryPrompt({
    input: 'The Old\tBELL! C++? Ashore ash_bell',
    history: ['There was a sigil.', 'Cafe\u0301.']
  }, '', '', [automatic, entry('ash'), entry('sigil'), { ...excluded, triggers: ['old bell'] }, first],
  { preset: 'custom', history: 0, lorebook: 1000, authorNotes: 0, playerInput: 1000 });
  assert.equal(prompt.sections.history, '');
  assert.deepEqual(prompt.lorebook?.entries.map(({ title, result, matches }) => ({ title, result, matches })), [
    { title: 'Observatory', result: 'included', matches: [] },
    { title: 'Bell', result: 'included', matches: [
      { trigger: 'Old Bell', source: 'input' }, { trigger: 'C++', source: 'input' }, { trigger: 'Café', source: 'passage' }
    ] },
    { title: 'Secret Shoal', result: 'excluded', matches: [{ trigger: 'old bell', source: 'input' }] }
  ]);
  assert.doesNotMatch(prompt.sections.lorebook, /Old Bell|C\+\+|Café|Secret Shoal/);

  const unmatched = loreContext([automatic, entry('dusk')], undefined, undefined, 'bell');
  assert.deepEqual(unmatched.entries, [], 'The entry title is not an implicit alias');
  assert.deepEqual(loreContext([first, entry('dusk')]).entries.map(entry => entry.title), ['Observatory'], 'Lore descriptions cannot trigger other entries');
});

test('Manual includes spend the lore budget before automatic matches, with later whole entries still eligible', () =>
{
  const large: LoreEntry = { ...first, id: 'large', title: 'Large', activation: 'automatic', triggers: ['bell'], description: 'x'.repeat(500) };
  const small: LoreEntry = { ...second, activation: 'automatic', triggers: ['bell'] };
  const fit = loreContext([first, small], undefined, undefined, 'bell');
  const limit = [...fit.text].length + 2;
  const budgeted = loreContext([large, small, first], limit, undefined, 'bell');
  assert.equal(budgeted.text, fit.text);
  assert.deepEqual(budgeted.entries.map(entry => [entry.title, entry.result]), [
    ['Observatory', 'included'], ['Large', 'characters'], ['Bell', 'included']
  ]);
  const onlyManual = loreContext([large, small, first], undefined, estimatePromptTokens(loreContext([first]).text + '\n\n'), 'bell');
  assert.deepEqual(onlyManual.entries.map(entry => [entry.title, entry.result]), [
    ['Observatory', 'included'], ['Large', 'tokens'], ['Bell', 'tokens']
  ]);
});

test('Context overflow is actionable for compatible and native streams and redacts provider text', async () =>
{
  const error = { error: { code: 'context_length_exceeded', message: 'Secret provider details.' } };
  const native = { error: 'The input length exceeds the context length. Secret provider details.' };
  const cases = [
    { kind: 'custom', progress: undefined, reply: Response.json(error, { status: 400 }) },
    { kind: 'llamacpp', progress: undefined, reply: Response.json({ error: { code: 400, type: 'exceed_context_size', message: 'Secret provider details.' } }, { status: 400 }) },
    { kind: 'vllm', progress: undefined, reply: Response.json({ error: { message: 'The maximum context length is 4096 tokens. However, you requested 5000 tokens. Secret provider details.' } }, { status: 400 }) },
    { kind: 'custom', progress: () => {}, reply: new Response(`event: error\ndata: ${JSON.stringify(error)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }) },
    { kind: 'ollama', progress: () => {}, reply: new Response(`${JSON.stringify(native)}\n`, { headers: { 'Content-Type': 'application/x-ndjson' } }) }
  ] as const;
  for (const { kind, progress, reply } of cases)
  {
    await assert.rejects(generateLocal({ ...profile, kind }, input, new AbortController().signal, async () => reply, progress, undefined, undefined, undefined, [first]), cause =>
    {
      assert.match(String(cause), /exceeds the model’s context capacity/);
      assert.doesNotMatch(String(cause), /Secret provider details/);
      return true;
    });
  }
});

const measuredOverflow = (promptTokens = 1080, contextWindow = 1000) => ({
  error: { code: 400, type: 'exceed_context_size_error', message: 'Fixture provider details.', n_ctx: contextWindow, n_prompt_tokens: promptTokens }
});
const retryInput = { ...input, history: ['Old. '.repeat(300), 'A lantern 🦉 hangs above the door.'] };
const retryProfile = { ...profile, replyReserveTokens: 200 };

test('Overflow counts distinguish measured input, output reservations and lower bounds', () =>
{
  assert.deepEqual(contextOverflow(measuredOverflow())?.counts, { contextWindow: 1000, promptTokens: 1080 });
  const error = (message: string) => contextOverflow({ error: { message } })?.counts;
  assert.deepEqual(error("This model's maximum context length is 1000 tokens. However, you requested 1080 tokens (880 in the messages, 200 in the completion)."),
    { contextWindow: 1000, promptTokens: 880, replyTokens: 200 });
  assert.deepEqual(error("This model's maximum context length is 1000 tokens. However, you requested 200 output tokens and your prompt contains at least 801 input tokens."),
    { contextWindow: 1000, promptTokens: 801, replyTokens: 200, lowerBound: true });
  assert.deepEqual(error("This model's maximum context length is 1000 tokens. However, your prompt contains 1080 input tokens, which exceeds this limit even without any output tokens."),
    { contextWindow: 1000, promptTokens: 1080 });
  const invalid = { error: { ...measuredOverflow().error, n_prompt_tokens: '880' } };
  assert.equal(contextOverflow(invalid)?.counts, null);
  assert.equal(error("This model's maximum context length is 1000 tokens. However, you requested 1081 tokens (880 in the messages, 200 in the completion)."), null);
});

test('A measured overflow retries once with a shorter history and the same other messages', async () =>
{
  const sent: { model: string; messages: StoryPromptMessage[] }[] = [];
  const updates: GenerationDetails[] = [];
  const notes = 'Keep the lantern visible.';
  const entry: LoreEntry = { ...first, activation: 'automatic', triggers: ['lantern'] };
  const result = await generateLocal(retryProfile, retryInput, new AbortController().signal, async (_url, options) =>
  {
    sent.push(JSON.parse(String(options?.body)));
    if (sent.length === 1) return Response.json(measuredOverflow(), { status: 400 });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'The lantern lights.' } }] });
  }, undefined, details => updates.push(details), undefined, notes, [entry]);
  assert.equal(result, 'The lantern lights.');
  assert.equal(sent.length, 2);
  const [initial, retry] = sent;
  assert.equal(initial.model, retry.model);
  assert.deepEqual(initial.messages[0], retry.messages[0]);
  assert.match(initial.messages[0].content, /Observatory/);
  assert.deepEqual(initial.messages[2], retry.messages[2]);
  assert.equal(estimatePromptTokens(initial.messages[1].content) - estimatePromptTokens(retry.messages[1].content), 320);
  assert.match(retry.messages[1].content, /A lantern 🦉 hangs above the door\.$/);
  assert.equal(retry.messages[1].content.isWellFormed(), true);
  const requests = updates.at(-1)?.requests;
  assert.deepEqual(requests?.map(request => request.messages), sent.map(request => request.messages));
  assert.deepEqual(requests?.[0].overflow, { contextWindow: 1000, promptTokens: 1080 });
  assert.equal(requests?.[1].historyTrimTarget, 320);
  assert.deepEqual(updates.at(-1)?.lorebook?.entries[0].matches, [{ trigger: 'lantern', source: 'passage' }]);
});

test('A pre-prose streaming overflow uses the server reply allowance for one streamed retry', async () =>
{
  const overflow = { error: { message: "This model's maximum context length is 1000 tokens. However, you requested 1080 tokens (880 in the messages, 200 in the completion)." } };
  const completion = { choices: [{ index: 0, delta: { content: 'The lantern lights.' }, finish_reason: 'stop' }] };
  const history: string[] = [];
  const progress: string[] = [];
  const result = await generateLocal({ ...profile, kind: 'vllm', replyReserveTokens: 300 }, retryInput, new AbortController().signal, async (_url, options) =>
  {
    const { messages, stream } = JSON.parse(String(options?.body));
    assert.equal(stream, true);
    history.push(messages[1].content);
    const body = history.length === 1 ? `event: error\ndata: ${JSON.stringify(overflow)}\n\n`
      : `data: ${JSON.stringify(completion)}\n\ndata: [DONE]\n\n`;
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  }, text => progress.push(text));
  assert.equal(result, 'The lantern lights.');
  assert.deepEqual(progress, [result]);
  assert.equal(history.length, 2);
  assert.equal(estimatePromptTokens(history[0]) - estimatePromptTokens(history[1]), 120);
});

test('Automatic context recovery stops on missing counts, insufficient history, cancellation, partial output or a second overflow', async () =>
{
  const lowerBound = { error: { message: "This model's maximum context length is 1000 tokens. However, your prompt contains at least 1001 input tokens." } };
  const rejection = () => Response.json(measuredOverflow(), { status: 400 });
  const partial = 'data: {"choices":[{"index":0,"delta":{"content":"Some prose"},"finish_reason":null}]}\n\n';
  const stream = () => new Response(`${partial}event: error\ndata: ${JSON.stringify(measuredOverflow())}\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' }
  });
  const cases = [
    { response: () => Response.json({ error: { code: 'context_length_exceeded' } }, { status: 400 }), reason: 'unknown-overage' },
    { response: () => Response.json(lowerBound, { status: 400 }), reason: 'unknown-overage' },
    { response: rejection, history: input.history, reason: 'insufficient-history' },
    { response: rejection, cancel: true },
    { response: stream, progress: () => {}, reason: 'partial-response' },
    { response: rejection, retry: true }
  ] as const;
  for (const fixture of cases)
  {
    const controller = new AbortController();
    let latest: GenerationDetails | undefined;
    let sent = 0;
    await assert.rejects(generateLocal(retryProfile, 'history' in fixture ? { ...input, history: fixture.history } : retryInput, controller.signal,
      async () => { sent++; return fixture.response(); }, 'progress' in fixture ? fixture.progress : undefined, details =>
      {
        latest = details;
        if ('cancel' in fixture && details.requests?.[0].overflow) controller.abort();
      }), 'cancel' in fixture ? /aborted/ : /exceeds the model’s context capacity/);
    assert.equal(sent, 'retry' in fixture ? 2 : 1);
    assert.equal(latest?.requests?.[0].retrySkipped, 'reason' in fixture ? fixture.reason : undefined);
  }
});
