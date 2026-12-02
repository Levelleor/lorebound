import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateLocal, type ModelProfile } from '../../../src/lib/models.ts';

const profile: ModelProfile = { id: 'local', name: 'Local', kind: 'llamacpp', baseUrl: 'http://localhost:8081/v1', model: 'chosen', timeoutMs: 1000 };
const input = { input: 'Player prose.', history: ['Accepted prose.'] };
const encoder = new TextEncoder();
const chunk = (delta: object, finish: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }] });
const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const ending = event(chunk({}, 'stop')) + 'data: [DONE]\n\n';

function response(text: string, bytewise = false): Response
{
  const bytes = encoder.encode(text);
  return new Response(new ReadableStream({
    start(controller)
    {
      if (bytewise) for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      else controller.enqueue(bytes);
      controller.close();
    }
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

test('DEV-004B: SSE framing survives byte-split UTF-8, BOM, CR/LF, comments and multiline data', async () =>
{
  for (const newline of ['\n', '\r', '\r\n'])
  {
    const previews: string[] = [];
    const stream = '\uFEFF: keepalive\n\nevent: message\ndata: {"choices":\ndata: [{"index":0,"delta":{"role":"assistant","content":"Café 🌙"},"finish_reason":null}]}\n\n'
      + event(chunk({ content: '\n\nA road.' })) + event(chunk({}, 'stop'))
      + event({ choices: [], usage: { completion_tokens: 5 } }) + 'data: [DONE]\n\n';
    const result = await generateLocal(profile, input, new AbortController().signal, async (_url, options) =>
    {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.stream, true);
      assert.equal(body.model, profile.model);
      assert.deepEqual(options?.headers, { 'Content-Type': 'application/json' });
      assert.equal(options?.credentials, 'omit');
      assert.equal(options?.redirect, 'error');
      assert.equal(options?.referrerPolicy, 'no-referrer');
      return response(stream.replaceAll('\n', newline), true);
    }, text => previews.push(text));
    assert.equal(result, 'Café 🌙\n\nA road.');
    assert.deepEqual(previews, ['Café 🌙', result]);
  }
});

test('DEV-004B: Stop and timeout cancel a stalled body after preview; DONE closes without waiting for EOF', async t =>
{
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stop of [true, false])
  {
    let cancelled = false;
    let preview!: () => void;
    const visible = new Promise<void>(resolve => { preview = resolve; });
    const abort = new AbortController();
    const pending = generateLocal(profile, input, abort.signal, async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode(event(chunk({ content: 'Preview.' })))); },
      cancel() { cancelled = true; }
    }), { headers: { 'Content-Type': 'text/event-stream' } }), preview);
    const rejected = assert.rejects(pending, stop ? /AbortError/ : /timed out/);
    await visible;
    if (stop) abort.abort(); else t.mock.timers.tick(1000);
    await rejected;
    assert.equal(cancelled, true);
  }
  let cancelled = false;
  assert.equal(await generateLocal(profile, input, new AbortController().signal, async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode(event(chunk({ content: 'Complete.' })) + ending)); },
    cancel() { cancelled = true; }
  }), { headers: { 'Content-Type': 'text/event-stream' } }), () => {}), 'Complete.');
  assert.equal(cancelled, true);
});
