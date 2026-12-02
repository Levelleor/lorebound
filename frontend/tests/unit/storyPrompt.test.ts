import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorNotesGuidance } from '../../src/lib/authorNotes.ts';
import { characterCount, estimatePromptTokens, type ContextLimits } from '../../src/lib/contextLimits.ts';
import { loreContext, type LoreEntry } from '../../src/lib/lorebook.ts';
import { prepareStoryPrompt } from '../../src/lib/storyPrompt.ts';

const entry: LoreEntry = { id: 'short', revision: 1, kind: 'object', title: '🗝 Key', description: 'A small key.', activation: 'include', triggers: [] };
const limits: ContextLimits = { preset: 'custom', authorNotes: 0, history: 0, lorebook: 0, playerInput: 1 };

test('Context limits count complete sections, keep the newest history and skip oversized whole lore entries', () =>
{
  const notes = authorNotesGuidance('🦉');
  const lore = loreContext([entry]).text;
  const history = 'Accepted story so far:\n\n🦉\n\nNew';
  const accepted = ['Old passage', 'Older 🦉', 'New'];
  const entries: LoreEntry[] = [
    { ...entry, id: 'long', title: 'Large entry', description: 'x'.repeat(500) },
    { ...entry, id: 'excluded', title: 'Excluded', activation: 'exclude' },
    entry
  ];
  const prompt = prepareStoryPrompt({ input: '🗝', history: accepted }, 'Style in full.', notes, entries, {
    ...limits, authorNotes: [...notes].length + 2, history: [...history].length, lorebook: [...lore].length + 2
  });
  assert.deepEqual(prompt.messages.map(message => message.content).slice(1), [history, '🗝']);
  assert.ok(prompt.messages[0].content.endsWith(`Style in full.\n\n${notes}\n\n${lore}`));
  assert.deepEqual(prompt.lorebook?.entries.map(entry => [entry.title, entry.result]), [['Large entry', 'characters'], ['🗝 Key', 'included']]);
  assert.equal(prompt.context?.blocked, null);
  assert.equal(prompt.context?.historyTrimmed, true);
  assert.deepEqual(prompt.context?.counts, { authorNotes: [...notes].length + 2, history: [...history].length, lorebook: [...lore].length + 2, playerInput: 1 });
  assert.deepEqual(accepted, ['Old passage', 'Older 🦉', 'New']);
  assert.deepEqual(entries.map(entry => entry.activation), ['include', 'exclude', 'include']);

  const small = prepareStoryPrompt({ input: 'x', history: ['A'] }, '', '', [entry], {
    ...limits, history: 'Accepted story so far:\n\n'.length, lorebook: [...lore].length + 1
  });
  assert.equal(small.messages.length, 2);
  assert.equal(small.lorebook?.text, '');
  assert.equal(small.context?.counts.history, 0);
});

test('Token budget keeps required text, prioritizes recent prose and skips whole Lorebook entries', () =>
{
  const input = { input: 'Go.', history: ['Old. '.repeat(100), 'The 🦉 waits.'] };
  const large = { ...entry, id: 'large', title: 'Big entry', description: '🦉'.repeat(200) };
  const excluded: LoreEntry = { ...entry, id: 'excluded', activation: 'exclude' };
  const entries = [large, excluded, entry];
  const full = prepareStoryPrompt(input, 'Style.', 'Notes.', entries);
  const estimate = (sections: typeof full.sections) => Object.values(sections).reduce((sum, text) => sum + estimatePromptTokens(text), 0);

  const exact = prepareStoryPrompt(input, 'Style.', 'Notes.', entries, undefined, estimate(full.sections));
  assert.deepEqual(exact.sections, full.sections);
  assert.equal(exact.budget?.historyTrimmed, false);
  const onlyRequired = prepareStoryPrompt({ ...input, history: [] }, 'Style.', 'Notes.');
  const recent = prepareStoryPrompt(input, 'Style.', 'Notes.', entries, undefined, estimate(onlyRequired.sections) + 20);
  assert.equal(recent.budget?.historyTrimmed, true);
  assert.match(recent.sections.history, /^Accepted story so far:\n\n.{0,50}The 🦉 waits\.$/s);
  assert.equal(recent.sections.history.isWellFormed(), true);
  assert.equal(recent.sections.lorebook, '');
  assert.deepEqual(recent.lorebook?.entries.map(entry => [entry.title, entry.result]), [['Big entry', 'tokens'], ['🗝 Key', 'tokens']]);
  assert.ok(recent.budget!.estimatedInput <= recent.budget!.inputBudget);

  const smallLore = prepareStoryPrompt({ ...input, history: [] }, 'Style.', 'Notes.', [entry]);
  const loreBudget = estimate(smallLore.sections);
  const withLore = prepareStoryPrompt({ ...input, history: [] }, 'Style.', 'Notes.', entries, undefined, loreBudget);
  assert.deepEqual(withLore.sections, smallLore.sections);
  assert.deepEqual(withLore.lorebook?.entries.map(entry => entry.result), ['tokens', 'included']);

  const charLimit = [...prepareStoryPrompt({ ...input, history: [] }, 'Style.', 'Notes.', [large]).sections.lorebook].length;
  const withBoth = prepareStoryPrompt({ ...input, history: [] }, 'Style.', 'Notes.', entries, {
    ...limits, playerInput: 3, authorNotes: 10, lorebook: charLimit
  }, loreBudget);
  assert.deepEqual(withBoth.lorebook?.entries.map(entry => entry.result), ['tokens', 'characters']);
});

const floorboard = 'The innkeeper hid the Glass Compass beneath the loose floorboard.';
const query = 'I look for the glass-compass.';
const recent = 'The road ends at a bridge.';

const parts = [
  { start: 0, end: 560, text: 'Cold wind blew. '.repeat(35) },
  { start: 560, end: 560 + recent.length, text: recent }
];
const source = (order: number, text: string) => ({
  turnId: `t-${order}`, turnOrder: order, passageId: `p-${order}`, text
});
const recallLimits: ContextLimits = { preset: 'custom', authorNotes: 300, history: 225, lorebook: 300, playerInput: 300 };
const lore: LoreEntry[] = [{ id: 'bridge', revision: 1, kind: 'place', title: 'Bridge', description: 'Stone bridge.', activation: 'include', triggers: [] }];
const input = { input: query, history: parts.map(part => part.text) };

test('Recall shares the token and character budgets, preserving protected prose and selected lore', () =>
{
  const baseline = prepareStoryPrompt(input, 'Style in full.', 'Note.', lore, recallLimits, 400, parts);
  const excerpts = [source(1, floorboard), source(2, 'Alder ink marked it.'), source(3, 'Mara burned the receipt.')];
  const recall = { protectedStart: 560, excerpts };
  const fitted = prepareStoryPrompt(input, 'Style in full.', 'Note.', lore, recallLimits, baseline.budget!.estimatedInput, parts, recall);
  assert.deepEqual(fitted.recallReport?.excerpts, excerpts.slice(0, 2));
  assert.deepEqual(fitted.recallReport?.omitted.map(item => item.reason), ['excerpt-limit']);
  assert.equal(fitted.sections.lorebook, baseline.sections.lorebook);
  assert.ok(fitted.sections.history.endsWith(recent));
  assert.ok(fitted.sections.history.length < baseline.sections.history.length);
  assert.ok(fitted.budget!.estimatedInput <= baseline.budget!.estimatedInput);
  assert.ok(characterCount(fitted.sections.history) + characterCount(fitted.sections.recall) <= recallLimits.history);
  assert.equal(fitted.messages[1].content, fitted.sections.history + fitted.sections.recall);
  assert.ok(!fitted.messages[1].content.includes(excerpts[0].passageId));

  const fit = (window: number | undefined, newLimits = recallLimits, quoteList = [source(1, floorboard)]) =>
    prepareStoryPrompt(input, '', '', lore, newLimits, window, parts, { ...recall, excerpts: quoteList });
  assert.equal(fit(undefined).recallReport?.unavailable, 'unknown-capacity');
  assert.equal(fit(400, { ...recallLimits, playerInput: 5 }).recallReport?.unavailable, 'blocked');
  assert.equal(fit(400, { ...recallLimits, history: 0 }).recallReport?.omitted[0]?.reason, 'budget');
  assert.equal(fit(400, recallLimits, [source(1, recent)]).recallReport?.omitted[0]?.reason, 'already-in-prompt');
  const quote = '🦉'.repeat(512 - estimatePromptTokens('\n\nEarlier story excerpts:\n\n'));
  assert.equal(estimatePromptTokens(fit(1500, { ...recallLimits, history: 2000 }, [source(1, quote)]).sections.recall), 512);
  assert.equal(fit(1500, { ...recallLimits, history: 2000 }, [source(1, quote + '🦉')]).recallReport?.omitted[0]?.reason, 'budget');
});

test('Lore activation reads the latest passage even when the history budget omits it', () =>
{
  const automatic: LoreEntry = { ...entry, activation: 'automatic', triggers: ['bell'] };
  const prompt = prepareStoryPrompt({ input: 'I listen.', history: ['A bell rang.'] }, '', '', [automatic], {
    ...limits, playerInput: 20, lorebook: 1000
  });
  assert.equal(prompt.sections.history, '');
  assert.deepEqual(prompt.lorebook?.entries.map(({ result, matches }) => ({ result, matches })), [
    { result: 'included', matches: [{ trigger: 'bell', source: 'passage' }] }
  ]);
});
