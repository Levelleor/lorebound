import assert from 'node:assert/strict';
import { test } from 'node:test';
import { characterCount, estimatePromptTokens, type ContextLimits } from '../src/lib/contextLimits.ts';
import { indexRecall, recallExcerpts } from '../src/lib/episodicRecall.ts';
import type { GenerationDetails } from '../src/lib/generationDiagnostics.ts';
import type { LoreEntry } from '../src/lib/lorebook.ts';
import { generateLocal, type ModelProfile } from '../src/lib/models.ts';
import { plainTextToDocument, type Turn } from '../src/lib/story.ts';
import { prepareStoryPrompt } from '../src/lib/storyPrompt.ts';

const floorboard = 'The innkeeper hid the Glass Compass beneath the loose floorboard.';
const drawer = 'The innkeeper hid the Glass Compass in a drawer.';
const query = 'I look for the glass-compass.';
const recent = 'The road ends at a bridge.';

function turn(order: number, text: string): Turn
{
  return { schemaVersion: 1, id: `turn-${order}`, order, events: [], passages: [
    { id: `passage-${order}`, source: 'authored', body: plainTextToDocument(text) }
  ] };
}

test('Literal recall finds a distant accepted incident and skips weak overlap', () =>
{
  const history = [turn(1, floorboard + ' The innkeeper polished some glasses.'),
    ...Array.from({ length: 50 }, (_, i) => turn(i + 2, 'Mara walked past the gate.'))];
  const index = indexRecall(history);
  assert.deepEqual(recallExcerpts(index, query),
    [{ turnId: 'turn-1', turnOrder: 1, passageId: 'passage-1', text: floorboard }]);
  assert.equal(recallExcerpts(index, 'I check the compass by the floorboard.')[0]?.text, floorboard);
  for (const input of ['I look for the old navigation tool.', 'Mara', 'at the gate', '', 'glasshouse compasses', 'Mara walked'])
    assert.deepEqual(recallExcerpts(index, input), [], input);
  const revised = indexRecall([turn(1, drawer), ...history.slice(1)]);
  assert.equal(recallExcerpts(revised, query)[0]?.text, drawer);
  assert.deepEqual(recallExcerpts(indexRecall(history.slice(1)), query), []);
  const unicode = '🦉'.repeat(500) + ' Étoile Verte ' + '🦉'.repeat(500);
  const excerpt = recallExcerpts(indexRecall([turn(1, unicode)]), 'étoile, verte')[0]?.text;
  assert.ok(excerpt?.isWellFormed() && excerpt.includes('Étoile Verte') && unicode.includes(excerpt));
});

const parts = [
  { start: 0, end: 560, text: 'Cold wind blew. '.repeat(35) },
  { start: 560, end: 560 + recent.length, text: recent }
];
const source = (order: number, text: string) => ({
  turnId: `t-${order}`, turnOrder: order, passageId: `p-${order}`, text
});
const limits: ContextLimits = { preset: 'custom', authorNotes: 300, history: 225, lorebook: 300, playerInput: 300 };
const lore: LoreEntry[] = [{ id: 'bridge', revision: 1, kind: 'place', title: 'Bridge', description: 'Stone bridge.', activation: 'include', triggers: [] }];
const input = { input: query, history: parts.map(part => part.text) };

test('Recall shares the token and character budgets, preserving protected prose and selected lore', () =>
{
  const baseline = prepareStoryPrompt(input, 'Style in full.', 'Note.', lore, limits, 400, parts);
  const excerpts = [source(1, floorboard), source(2, 'Alder ink marked it.'), source(3, 'Mara burned the receipt.')];
  const recall = { protectedStart: 560, excerpts };
  const fitted = prepareStoryPrompt(input, 'Style in full.', 'Note.', lore, limits, baseline.budget!.estimatedInput, parts, recall);
  assert.deepEqual(fitted.recallReport?.excerpts, excerpts.slice(0, 2));
  assert.deepEqual(fitted.recallReport?.omitted.map(item => item.reason), ['excerpt-limit']);
  assert.equal(fitted.sections.lorebook, baseline.sections.lorebook);
  assert.ok(fitted.sections.history.endsWith(recent));
  assert.ok(fitted.sections.history.length < baseline.sections.history.length);
  assert.ok(fitted.budget!.estimatedInput <= baseline.budget!.estimatedInput);
  assert.ok(characterCount(fitted.sections.history) + characterCount(fitted.sections.recall) <= limits.history);
  assert.equal(fitted.messages[1].content, fitted.sections.history + fitted.sections.recall);
  assert.ok(!fitted.messages[1].content.includes(excerpts[0].passageId));

  const fit = (window: number | undefined, newLimits = limits, quoteList = [source(1, floorboard)]) =>
    prepareStoryPrompt(input, '', '', lore, newLimits, window, parts, { ...recall, excerpts: quoteList });
  assert.equal(fit(undefined).recallReport?.unavailable, 'unknown-capacity');
  assert.equal(fit(400, { ...limits, playerInput: 5 }).recallReport?.unavailable, 'blocked');
  assert.equal(fit(400, { ...limits, history: 0 }).recallReport?.omitted[0]?.reason, 'budget');
  assert.equal(fit(400, limits, [source(1, recent)]).recallReport?.omitted[0]?.reason, 'already-in-prompt');
  const quote = '🦉'.repeat(512 - estimatePromptTokens('\n\nEarlier story excerpts:\n\n'));
  assert.equal(estimatePromptTokens(fit(1500, { ...limits, history: 2000 }, [source(1, quote)]).sections.recall), 512);
  assert.equal(fit(1500, { ...limits, history: 2000 }, [source(1, quote + '🦉')]).recallReport?.omitted[0]?.reason, 'budget');
});

test('Generation captures sent quotes and cancels a request after an awaited story check', async () =>
{
  const profile: ModelProfile = { id: 'local', kind: 'custom', name: 'Local model', model: 'fixture',
    timeoutMs: 1000, baseUrl: 'http://localhost:8000/v1', contextWindowTokens: 256, contextLimits: limits };
  const candidates = { protectedStart: 560, excerpts: [source(1, floorboard)] };
  const abort = new AbortController();
  let details: GenerationDetails | undefined;
  let sent: string[] = [];
  const mock: typeof fetch = async (_url, options) =>
  {
    sent = JSON.parse(String(options?.body)).messages.map((message: { content: string }) => message.content);
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'You find it.' }, finish_reason: 'stop' }] });
  };
  await generateLocal(profile, input, abort.signal, mock, undefined, value => { details = value; },
    undefined, undefined, lore, parts, undefined, { candidates, beforeDispatch: async () => {} });
  assert.ok(sent.some(text => text.includes(floorboard)));
  assert.deepEqual(details?.requests?.[0].excerpts, candidates.excerpts);
  await assert.rejects(generateLocal(profile, input, abort.signal, async () => assert.fail('Dispatched after Stop'),
    undefined, undefined, undefined, undefined, lore, parts, undefined, {
      candidates, beforeDispatch: async () => { abort.abort(); }
    }), /abort/i);
});
