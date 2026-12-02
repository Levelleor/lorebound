import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateLocal, type ModelProfile } from '../../../src/lib/models.ts';

const profile: ModelProfile = { id: 'local', name: 'Local model', kind: 'llamacpp', baseUrl: 'http://127.0.0.1:8081/v1', model: 'chosen-model', timeoutMs: 1000 };
const complete = (text = 'A complete continuation.') => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: text } }] });
const json = (value: unknown) => new Response(JSON.stringify(value));

test('DEV-004A: editing a profile cannot retarget an outstanding request', async () =>
{
  const selected = { ...profile };
  let reply!: (response: Response) => void;
  let requestBody = '';
  let requestURL = '';
  const pending = generateLocal(selected, { input: 'Continue here.', history: [] }, new AbortController().signal, async (url, options) =>
  {
    requestURL = String(url);
    requestBody = String(options?.body);
    return new Promise(resolve => { reply = resolve; });
  });
  selected.baseUrl = 'http://different-server/v1';
  selected.model = 'different-model';
  selected.timeoutMs = 300000;
  reply(json(complete()));
  assert.equal(await pending, 'A complete continuation.');
  assert.equal(requestURL, `${profile.baseUrl}/chat/completions`);
  assert.equal(JSON.parse(requestBody).model, profile.model);
});
