import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStoryMemory, defaultCompaction, planCompaction } from '../../../src/lib/compaction.ts';
import { plainTextToDocument, type Passage } from '../../../src/lib/story.ts';
import { generateCompaction, resolveModelCapacity, type ModelProfile } from '../../../src/lib/models.ts';

const profile: ModelProfile = { id: 'flash', name: 'Fixture', kind: 'custom', baseUrl: 'http://127.0.0.1:12345/v1',
  model: 'deepseek-flash', timeoutMs: 1000 };
const passage = (id: string, text: string): Passage => ({ id, source: 'authored', body: plainTextToDocument(text) });

test('DeepSeek-compatible metadata and usage retain zero cache hits and reported reasoning', async () =>
{
  const signal = new AbortController().signal;
  const metadata = async () => Response.json({ data: [{ id: 'deepseek-flash', context_window: 1048576 }] });
  assert.deepEqual(await resolveModelCapacity(profile, signal, metadata), { window: 1048576, source: 'Endpoint' });
  const settings = { ...defaultCompaction, protected: 0, chunk: 100 };
  const plan = planCompaction(buildStoryMemory([passage('start', 'a'.repeat(150))], [], settings),
    settings, 1000, 'raw', false)!;
  const result = await generateCompaction(profile, plan, signal, async (_url, options) =>
  {
    assert.equal(JSON.parse(String(options?.body)).max_tokens, plan.output);
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Condensed.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 80, completion_tokens: 10, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 80,
        completion_tokens_details: { reasoning_tokens: 2 } } });
  });
  assert.equal(result.usage?.cached, 0);
  assert.equal(result.usage?.uncached, 80);
  assert.equal(result.usage?.reasoning, 2);
});
