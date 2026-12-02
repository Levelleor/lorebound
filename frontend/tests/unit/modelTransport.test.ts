import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextOverflow, endpointUrl } from '../../src/lib/modelTransport.ts';

test('DEV-004A: endpoint URLs reject credentials and normalize supported paths', () =>
{
  for (const url of ['javascript:alert(1)', 'file:///tmp/model', 'https://name:secret@host/v1', 'http://host/v1?key=x', 'http://host/v1#key', 'http://host/v1?', 'http:\\host', 'http://host/white space'])
    assert.throws(() => endpointUrl(url));
  assert.equal(endpointUrl('http://localhost:8081/v1/'), 'http://localhost:8081/v1');
});

const measuredOverflow = (promptTokens = 1080, contextWindow = 1000) => ({
  error: { code: 400, type: 'exceed_context_size_error', message: 'Fixture provider details.', n_ctx: contextWindow, n_prompt_tokens: promptTokens }
});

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
