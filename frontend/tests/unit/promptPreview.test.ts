import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorNotesGuidance } from '../../src/lib/authorNotes.ts';
import type { HistoryPart } from '../../src/lib/compaction.ts';
import { estimatePromptTokens, type ContextLimits } from '../../src/lib/contextLimits.ts';
import { loreContext, type LoreEntry } from '../../src/lib/lorebook.ts';
import { generateLocal, type ModelProfile } from '../../src/lib/models.ts';
import { previewStoryPrompt } from '../../src/lib/promptPreview.ts';
import type { NarrationStyle } from '../../src/lib/narration.ts';

const profile: ModelProfile = { id: 'local', name: 'Local', kind: 'custom', baseUrl: 'http://localhost:8080/v1', model: 'fixture', timeoutMs: 1000 };
const entry: LoreEntry = { id: 'short', revision: 1, kind: 'object', title: '🗝 Key', description: 'A small key.', activation: 'include', triggers: [] };
const limits: ContextLimits = { preset: 'custom', authorNotes: 0, history: 0, lorebook: 0, playerInput: 1 };
const noNotes = { global: '', adventure: '' };
const notes = { global: 'Use short paragraphs.', adventure: 'Keep the 🗝 visible.' };
const renderedNotes = '\n\n' + authorNotesGuidance(notes.global, 'Global author notes') + '\n\n' + authorNotesGuidance(notes.adventure);

test('Next prompt estimates count the same rendered sections the provider receives', async () =>
{
  const style: NarrationStyle = { perspective: 'first', tense: '', genre: '', tone: '', pacing: '', length: '', instructions: '' };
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
    assert.ok(messages[0].content.endsWith(renderedNotes + lore));
    const system = messages[0].content.slice(0, -(renderedNotes.length + lore.length));
    assert.deepEqual(preview.rows.map(row => row.tokens), [system, renderedNotes, lore, messages[1].content, messages[2].content]
      .map(part => Math.ceil(Buffer.byteLength(part) / 4)));
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'The end.' }, finish_reason: 'stop' }] });
  };
  await generateLocal(selected, input, new AbortController().signal, mock, undefined, undefined, style, notes, entries);
  assert.equal(preview.total, preview.rows.reduce((sum, row) => sum + row.tokens, 0));
  assert.equal(preview.overBy, 0);

  const blank = previewStoryPrompt({ ...profile, replyReserveTokens: 0 }, { input: '', history: [] }, style, noNotes, []);
  assert.deepEqual(blank.rows.map(row => row.section), ['systemStyle']);
  assert.equal(blank.capacity, undefined);
  assert.equal(blank.replyAllowance, 0);
  assert.equal(blank.overBy, 0);
  const blocked = previewStoryPrompt({ ...profile, contextLimits: limits }, input, style, notes, entries);
  assert.equal(blocked.context?.blocked, 'authorNotes');
  assert.equal(blocked.context?.counts.authorNotes, [...renderedNotes].length);
  assert.ok(blocked.context && blocked.context.counts.playerInput > blocked.context.limits.playerInput);
});

test('An estimated overflow of required text warns and sends the required text intact', async () =>
{
  const selected = { ...profile, contextWindowTokens: 100, replyReserveTokens: 100 };
  const style: NarrationStyle = { perspective: 'first', tense: '', genre: '', tone: '', pacing: '', length: '', instructions: '' };
  const input = { input: 'Go.', history: ['Keep the draft.'] };
  const preview = previewStoryPrompt(selected, input, style, notes, [entry]);
  assert.equal(preview.budget?.inputBudget, 0);
  assert.equal(preview.overBy, preview.total);
  const mock: typeof fetch = async (_url, options) =>
  {
    const { messages } = JSON.parse(String(options?.body));
    assert.equal(messages.length, 2);
    assert.ok(messages[0].content.endsWith(renderedNotes));
    assert.equal(messages[1].content, input.input);
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'The end.' }, finish_reason: 'stop' }] });
  };
  await generateLocal(selected, input, new AbortController().signal, mock, undefined, undefined, style, notes, [entry]);
});

test('The History row counts selected summaries and verbatim prose together', () =>
{
  const style: NarrationStyle = { perspective: '', tense: '', genre: '', tone: '', pacing: '', length: '', instructions: '' };
  const input = { input: 'Go.', history: ['The old fires burned.', 'Ash'] };
  const summary = { id: 'memory', level: 1, text: '✨', sources: [], children: [] };
  const summaryPart = { text: 'Story summary:\n' + summary.text, start: 0, end: 21, summary };
  const memory: HistoryPart[] = [summaryPart, { text: 'Ash', start: 21, end: 24 }];
  const selected = { ...profile, contextWindowTokens: 1000 };
  const preview = previewStoryPrompt(selected, input, style, noNotes, [], memory);
  const estimatedHistory = estimatePromptTokens('Accepted story so far:\n\nStory summary:\n✨\n\nAsh');
  const historyRow = { section: 'history', label: 'History', tokens: estimatedHistory };
  assert.deepEqual(preview.rows.map(row => row.section), ['systemStyle', 'history', 'playerInput']);
  assert.deepEqual(preview.rows[1], historyRow);
  assert.equal(preview.total, preview.budget?.estimatedInput);
  assert.deepEqual(preview.summaryIds, [summary.id]);

  const summaryOnly = previewStoryPrompt(selected, input, style, noNotes, [], [summaryPart]);
  assert.deepEqual(summaryOnly.rows[1], { ...historyRow, tokens: estimatePromptTokens('Accepted story so far:\n\n' + summaryPart.text) });

  const rawBudget = preview.total - estimatedHistory + 7;
  const trimmed = previewStoryPrompt({ ...selected, contextWindowTokens: rawBudget }, input, style, noNotes, [], memory);
  assert.deepEqual(trimmed.rows[1], { ...historyRow, tokens: 7 });
  assert.deepEqual(trimmed.summaryIds, []);
  assert.equal(trimmed.budget?.historyTrimmed, true);
  assert.equal(trimmed.total, rawBudget);
});
