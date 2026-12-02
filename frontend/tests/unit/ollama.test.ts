import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateOllama } from '../../src/lib/ollama.ts';

const endpoint = { baseUrl: 'http://127.0.0.1:11434/api', timeoutMs: 1000 };
const request = { model: 'local-model:latest', messages: [{ role: 'user', content: 'A new passage.' }] };
const signal = () => new AbortController().signal;
const message = (content: string, done = true, done_reason: unknown = done ? 'stop' : undefined) => ({ message: { role: 'assistant', content }, done, ...(done_reason === undefined ? {} : { done_reason }) });
const json = (value: unknown) => new Response(JSON.stringify(value));

function stream(values: unknown[], ending = '\n', chunks = 17): Response
{
  const bytes = new TextEncoder().encode(values.map(value => JSON.stringify(value)).join('\r\n') + ending);
  return new Response(new ReadableStream({
    start(controller)
    {
      for (let offset = 0; offset < bytes.length; offset += chunks) controller.enqueue(bytes.slice(offset, offset + chunks));
      controller.close();
    }
  }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
}

test('DEV-004E: native NDJSON handles fragmented UTF-8, terminal content/usage and final lines without newline', async () =>
{
  for (const ending of ['\n', ''])
  {
    const progress: string[] = [];
    const result = await generateOllama(endpoint, { ...request, stream: true }, signal(), async () =>
    {
      return stream([
        { ...message('', false), message: { role: 'assistant', content: '', thinking: 'PRIVATE_REASONING' } },
        message('Next 🦉', false),
        { ...message(' passage.'), prompt_eval_count: 10, eval_count: 0 }
      ], ending, 1);
    }, text => progress.push(text));
    assert.equal(result.text, 'Next 🦉 passage.');
    assert.deepEqual(progress, ['Next 🦉']);
    assert.deepEqual(result.usage, { prompt: 10, completion: 0, total: null });
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_REASONING/);
  }
});

test('DEV-004E: incomplete, malformed, tool, thinking-only, oversized and failed native output is rejected', async () =>
{
  const tool = { ...message('Do not accept'), message: { role: 'assistant', content: 'Do not accept', tool_calls: [{ function: { name: 'write' } }] } };
  const invalid = [message('partial', false), message('partial', true, 'length'), message('wrong', true, null),
    { ...message('wrong'), done: 'true' }, { ...message('wrong'), error: 'PRIVATE' }, tool,
    message(''), message('\ud800'), message('x'.repeat(20001)), { message: { role: 'user', content: 'wrong' }, done: true, done_reason: 'stop' }];
  for (const value of invalid)
  {
    for (const streaming of [false, true])
    {
      await assert.rejects(generateOllama(endpoint, { ...request, stream: streaming }, signal(),
        async () => streaming ? stream([value]) : json(value), streaming ? () => {} : undefined), /Ollama/);
    }
  }
  for (const response of [
    stream([message('partial', false), { error: 'PRIVATE_ERROR' }]),
    new Response('{invalid\n', { headers: { 'Content-Type': 'application/x-ndjson' } }),
    new Response(new Uint8Array([255, 10]), { headers: { 'Content-Type': 'application/x-ndjson' } }),
    new Response('x'.repeat(1048577), { headers: { 'Content-Type': 'application/x-ndjson' } }),
    new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  ]) await assert.rejects(generateOllama(endpoint, { ...request, stream: true }, signal(), async () => response, () => {}), /Ollama/);
});

test('DEV-004E: missing or invalid native usage never rejects valid prose or invents totals', async () =>
{
  for (const counts of [{}, { prompt_eval_count: -1, eval_count: 1.5 }, { prompt_eval_count: '5', eval_count: Number.MAX_SAFE_INTEGER + 1 }, { prompt_eval_count: 4, eval_count: null }])
  {
    const result = await generateOllama(endpoint, { ...request, stream: false }, signal(),
      async () => json({ ...message('Valid prose.'), ...counts }));
    assert.equal(result.text, 'Valid prose.');
    assert.deepEqual(result.usage, counts.prompt_eval_count === 4 ? { prompt: 4, completion: null, total: null } : null);
  }
});
