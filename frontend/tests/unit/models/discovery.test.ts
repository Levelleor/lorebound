import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoverModels, type ModelProfile } from '../../../src/lib/models.ts';

const profile: ModelProfile = { id: 'local', name: 'Local model', kind: 'llamacpp', baseUrl: 'http://127.0.0.1:8081/v1', model: 'chosen-model', timeoutMs: 1000 };

const json = (value: unknown) => new Response(JSON.stringify(value));

test('DEV-004A: optional discovery sends no prose or credentials and needs no model ID', async () =>
{
  let calls = 0;
  const found = await discoverModels(profile, new AbortController().signal, async (url, options) =>
  {
    calls++;
    assert.equal(url, 'http://127.0.0.1:8081/v1/models');
    assert.equal(options?.method, 'GET');
    assert.equal(options?.body, undefined);
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.referrerPolicy, 'no-referrer');
    assert.deepEqual(options?.headers, {});
    return json({ data: [{ id: 'first' }, { id: 'first' }, { id: 'second' }] });
  });
  assert.deepEqual(found, ['first', 'second']);
  assert.equal(calls, 1);
  await assert.rejects(discoverModels(profile, new AbortController().signal, async () => json({ data: [{ id: null }] })), /Enter a model ID manually/);
});
