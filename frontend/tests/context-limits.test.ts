import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorNotesGuidance } from '../src/lib/authorNotes.ts';
import { estimatePromptTokens, type ContextLimits } from '../src/lib/contextLimits.ts';
import type { GenerationDetails } from '../src/lib/generationDiagnostics.ts';
import { loreContext, type LoreEntry } from '../src/lib/lorebook.ts';
import { generateLocal, readProfile, type ModelProfile } from '../src/lib/models.ts';
import { prepareStoryPrompt } from '../src/lib/storyPrompt.ts';
import { previewStoryPrompt } from '../src/lib/promptPreview.ts';
import type { NarrationStyle } from '../src/lib/narration.ts';

const profile: ModelProfile = { id: 'local', name: 'Local', kind: 'custom', baseUrl: 'http://localhost:8080/v1', model: 'fixture', timeoutMs: 1000 };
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

test('Generation rejects oversized author notes and player input before any provider dispatch', async () =>
{
  for (const [notes, playerInput, section] of [['🦉', 'x', 'author notes'], ['', '🗝🗝', 'player input']])
  {
    let details: GenerationDetails | undefined;
    await assert.rejects(generateLocal({ ...profile, contextLimits: limits }, { input: playerInput, history: [] },
      new AbortController().signal, async () => assert.fail('unexpected provider dispatch'), undefined,
      value => { details = value; }, undefined, notes, [entry]), new RegExp(`The ${section} section has \\d+ characters and its limit is [01]`));
    assert.ok(details?.context?.blocked);
  }
});

test('Model profiles read prior shapes and reject malformed context settings', () =>
{
  assert.deepEqual(readProfile(profile), profile);
  assert.deepEqual(readProfile({ ...profile, contextLimits: limits }).contextLimits, limits);
  for (const contextLimits of [null, { ...limits, preset: 'global' }, { ...limits, history: .5 }, { ...limits, lorebook: -1 }, { ...limits, playerInput: 0 }])
    assert.throws(() => readProfile({ ...profile, contextLimits }), /context limits are invalid/);
});

test('Next prompt estimates count the same rendered sections the provider receives', async () =>
{
  const style: NarrationStyle = { perspective: 'first', tense: '', genre: '', tone: '', pacing: '', length: '', instructions: '' };
  const notes = 'Keep the 🗝 visible.';
  const contextLimits = { ...limits, history: 27, authorNotes: 300, lorebook: 140, playerInput: 20 };
  const selected = { ...profile, contextLimits, contextWindowTokens: 400, replyReserveTokens: 100 };
  const input = { input: 'Qué 🦉', history: ['History to discard', 'Exit'] };
  const entries = [{ ...entry, id: 'large', description: 'x'.repeat(200) }, entry];
  const preview = previewStoryPrompt(selected, input, style, notes, entries);
  assert.equal(preview.context?.historyTrimmed, true);
  assert.deepEqual(preview.loreActivation.map(entry => entry.result), ['characters', 'included']);
  const mock: typeof fetch = async (_url, options) =>
  {
    const { messages } = JSON.parse(String(options?.body));
    const lore = '\n\n' + loreContext([entry]).text;
    const author = '\n\n' + authorNotesGuidance(notes);
    assert.ok(messages[0].content.endsWith(author + lore));
    const system = messages[0].content.slice(0, -(author.length + lore.length));
    assert.deepEqual(preview.rows.map(row => row.tokens), [system, author, lore, messages[1].content, messages[2].content]
      .map(part => Math.ceil(Buffer.byteLength(part) / 4)));
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'The end.' }, finish_reason: 'stop' }] });
  };
  await generateLocal(selected, input, new AbortController().signal, mock, undefined, undefined, style, notes, entries);
  assert.equal(preview.total, preview.rows.reduce((sum, row) => sum + row.tokens, 0));
  assert.equal(preview.overBy, 0);

  const blank = previewStoryPrompt({ ...profile, replyReserveTokens: 0 }, { input: '', history: [] }, style, '', []);
  assert.deepEqual(blank.rows.map(row => row.section), ['systemStyle']);
  assert.equal(blank.capacity, undefined);
  assert.equal(blank.replyAllowance, 0);
  assert.equal(blank.overBy, 0);
  const blocked = previewStoryPrompt({ ...profile, contextLimits: limits }, input, style, notes, entries);
  assert.equal(blocked.context?.blocked, 'authorNotes');
  assert.ok(blocked.context && blocked.context.counts.playerInput > blocked.context.limits.playerInput);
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

test('An estimated overflow of required text warns and sends the required text intact', async () =>
{
  const selected = { ...profile, contextWindowTokens: 100, replyReserveTokens: 100 };
  const style: NarrationStyle = { perspective: 'first', tense: '', genre: '', tone: '', pacing: '', length: '', instructions: '' };
  const input = { input: 'Go.', history: ['Keep the draft.'] };
  const notes = 'Keep the 🗝 visible.';
  const preview = previewStoryPrompt(selected, input, style, notes, [entry]);
  assert.equal(preview.budget?.inputBudget, 0);
  assert.equal(preview.overBy, preview.total);
  const mock: typeof fetch = async (_url, options) =>
  {
    const { messages } = JSON.parse(String(options?.body));
    assert.equal(messages.length, 2);
    assert.ok(messages[0].content.endsWith(authorNotesGuidance(notes)));
    assert.equal(messages[1].content, input.input);
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'The end.' }, finish_reason: 'stop' }] });
  };
  await generateLocal(selected, input, new AbortController().signal, mock, undefined, undefined, style, notes, [entry]);
});

test('Model profile context capacity and reply allowance are optional whole numbers', () =>
{
  const configured = { ...profile, contextWindowTokens: 12000, replyReserveTokens: 0 };
  assert.deepEqual(readProfile(configured), configured);
  for (const settings of [{ contextWindowTokens: null }, { contextWindowTokens: 0 }, { contextWindowTokens: 1.5 },
    { replyReserveTokens: -1 }, { contextWindowTokens: 10, replyReserveTokens: 11 }])
    assert.throws(() => readProfile({ ...profile, ...settings }), /whole tokens/);
});
