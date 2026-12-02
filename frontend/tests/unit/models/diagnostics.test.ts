import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateLocal, type ModelProfile } from '../../../src/lib/models.ts';
import type { GenerationDetails } from '../../../src/lib/generationDiagnostics.ts';
import type { StoryPromptMessage } from '../../../src/lib/storyPrompt.ts';

const profile: ModelProfile = { id: 'profile', name: 'Chosen connection', kind: 'custom', baseUrl: 'http://localhost:8081/v1', model: 'requested-model', timeoutMs: 1000 };
const input = { input: 'Private player prose.', history: ['Private accepted prose.'] };
const complete = (usage?: unknown) => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'A valid continuation.' } }], usage });
const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const terminal = { choices: [{ index: 0, delta: { content: 'Valid streamed prose.' }, finish_reason: 'stop' }] };
const json = (usage?: unknown) => new Response(JSON.stringify(complete(usage)));
const sse = (text: string) => new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });

test('DEV-004D: completed diagnostics capture the actual request and whitelist optional usage fields', async () =>
{
  const selected = { ...profile };
  const updates: GenerationDetails[] = [];
  let messages: StoryPromptMessage[] = [];
  await generateLocal(selected, input, new AbortController().signal, async (_url, options) =>
  {
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(Object.keys(body).sort(), ['messages', 'model', 'stream']);
    assert.equal(body.model, profile.model);
    messages = body.messages;
    selected.name = 'Edited'; selected.model = 'Edited'; selected.timeoutMs = 300000;
    return json({ prompt_tokens: 0, completion_tokens: 12, total_tokens: 99, secret: 'SECRET_USAGE' });
  }, undefined, details => updates.push(details));
  assert.deepEqual(updates, [
    { profileName: profile.name, server: profile.kind, requestedModel: profile.model, streaming: false, timeoutMs: 1000, requests: [{ messages }], usage: null },
    { profileName: profile.name, server: profile.kind, requestedModel: profile.model, streaming: false, timeoutMs: 1000, requests: [{ messages }], usage: { prompt: 0, completion: 12, total: 99 } }
  ]);
  assert.doesNotMatch(JSON.stringify(updates), /SECRET_USAGE|baseUrl|A valid continuation|adventure/);
});

test('DEV-004D: absent or malformed usage never rejects valid prose or invents counts', async () =>
{
  const cases = [
    { usage: undefined, expected: null },
    { usage: 'SECRET', expected: null },
    { usage: { prompt_tokens: -1, completion_tokens: 1.5, total_tokens: Number.MAX_SAFE_INTEGER + 1 }, expected: null },
    { usage: { prompt_tokens: '12', completion_tokens: null, total_tokens: true }, expected: null },
    { usage: { completion_tokens: 0 }, expected: { prompt: null, completion: 0, total: null } }
  ];
  for (const { usage, expected } of cases)
  {
    let details: GenerationDetails | null = null;
    assert.equal(await generateLocal(profile, input, new AbortController().signal, async () => json(usage), undefined, value => { details = value; }), 'A valid continuation.');
    assert.deepEqual(details!.usage, expected);
    for (const body of [frame({ ...terminal, usage }), frame(terminal) + frame({ choices: [], usage: usage ?? null })])
    {
      await generateLocal(profile, input, new AbortController().signal, async (_url, options) =>
      {
        assert.equal('stream_options' in JSON.parse(String(options?.body)), false);
        return sse(body + 'data: [DONE]\n\n');
      }, () => {}, value => { details = value; });
      assert.deepEqual(details!.usage, expected);
    }
  }
});
