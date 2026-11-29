import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStoryMemory, defaultCompaction, planCompaction, type StoryCompaction } from '../src/lib/compaction.ts';
import { estimateCompactionCost, flashOffPeak } from '../src/lib/compactionCosts.ts';
import { plainTextToDocument, type Passage } from '../src/lib/story.ts';
import { fitHistoryParts } from '../src/lib/storyPrompt.ts';
import { generateCompaction, resolveModelCapacity, type ModelProfile } from '../src/lib/models.ts';

const profile: ModelProfile = { id: 'flash', name: 'Fixture', kind: 'custom', baseUrl: 'http://127.0.0.1:12345/v1',
  model: 'deepseek-flash', timeoutMs: 1000 };
const passage = (id: string, text: string): Passage => ({ id, source: 'authored', body: plainTextToDocument(text) });
const span = (passageId: string, end: number) => ({ passageId, start: 0, end });

test('Compaction planning protects whole passages and selects valid adjacent merge sources', () =>
{
  const accepted = [passage('one', 'a'.repeat(80)), passage('two', '🐦'.repeat(80)), passage('three', 'c'.repeat(80))];
  const settings = { ...defaultCompaction, protected: 60, chunk: 100, merge: 15 };
  const raw = buildStoryMemory(accepted, [], settings);
  assert.equal(raw.protectedStart, 160);
  const planned = planCompaction(raw, settings, 500, 'raw', false)!;
  assert.deepEqual(planned.sources, [span('one', 80), span('two', 80)]);
  assert.equal(planned.level, 1);
  const summaries: StoryCompaction[] = [
    { id: 'first', level: 1, sources: [span('one', 80)], text: 'First memory.', children: [] },
    { id: 'second', level: 1, sources: [span('two', 80)], text: 'Second memory.', children: [] }
  ];
  const memory = buildStoryMemory(accepted, summaries, settings);
  const merged = planCompaction(memory, settings, 500, 'merge', false)!;
  assert.deepEqual(merged.children, ['first', 'second']);
  assert.equal(merged.level, 2);
  const restored = buildStoryMemory(accepted, summaries, { ...settings, protected: 100 });
  assert.equal(restored.parts[1].text, '🐦'.repeat(80));
  assert.ok(!restored.parts[1].summary);

  const small = planCompaction(buildStoryMemory([passage('large', '🐦'.repeat(4000))], [], { ...settings, protected: 0 }),
    settings, 500, 'raw', true)!;
  assert.ok(small.sources[0].end < 4000);
  assert.ok(small.messages[1].content.isWellFormed());
  assert.equal(small.sources[0].end, Array.from(small.messages[1].content).length);
  assert.ok(!fitHistoryParts(memory.parts, 100).text.includes('memory.'));
});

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
  const scenario = { chunk: 42000, changedSuffix: 30558, retained: .2, reuse: 1, futureRequests: 170 };
  assert.equal(estimateCompactionCost(scenario, flashOffPeak).breakEven, 170);
  assert.equal(estimateCompactionCost({ ...scenario, reuse: .95 }, flashOffPeak).breakEven, 49);
  assert.equal(estimateCompactionCost(scenario, { cached: 0, uncached: 0, output: 1 }).breakEven, null);
});
