import { bytesPerEstimatedToken, characterCount, estimatePromptTokens, promptByteCount, promptSeparator, type ContextLimits, type ContextSection } from './contextLimits.ts';
import type { HistoryPart } from './compaction.ts';
import type { GenerationInput } from './coordinator.ts';
import { loreContext, type LoreEntry } from './lorebook.ts';
import { authorNotesGuidance, type StoryAuthorNotes } from './authorNotes.ts';
import { narrationInstructions, type NarrationStyle } from './narration.ts';
import type { RecallCandidates, RecallExcerpt, RecallReport } from './episodicRecall.ts';

export type StoryPromptSection = 'systemStyle' | 'recall' | ContextSection;
export type StoryPromptMessage = { role: 'system' | 'user'; content: string };

export interface StoryTokenBudget
{
  inputBudget: number;
  estimatedInput: number;
  historyTrimmed: boolean;
}

interface StoryPromptSettings
{
  contextLimits?: ContextLimits;
  contextWindowTokens?: number;
  replyReserveTokens?: number;
}

export interface StoryContextReport
{
  limits: ContextLimits;
  counts: Record<ContextSection, number>;
  historyTrimmed: boolean;
  blocked: ContextSection | null;
}

const instructions = 'Continue the player’s fiction as narrative prose. Return only the next continuation. Do not call tools or change application state.';
const historyHeading = `Accepted story so far:${promptSeparator}`;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

export function trimHistoryToTokens(history: string, limit: number): string
{
  if (!history) return '';
  const maxBytes = limit * bytesPerEstimatedToken;
  if (promptByteCount(history) <= maxBytes) return history;
  const prose = trimTextToBytes(history.slice(historyHeading.length), maxBytes - historyHeading.length);
  return prose ? historyHeading + prose : '';
}

function trimTextToBytes(text: string, maxBytes: number): string
{
  if (maxBytes <= 0) return '';
  const bytes = encoder.encode(text);
  let start = Math.max(0, bytes.length - maxBytes);
  while ((bytes[start] & 0xc0) === 0x80) start++;
  return decoder.decode(bytes.subarray(start));
}

function prepareHistory(passages: readonly string[], limit?: number): { text: string; trimmed: boolean }
{
  if (!passages.length) return { text: '', trimmed: false };
  if (limit === undefined) return { text: historyHeading + passages.join(promptSeparator), trimmed: false };

  let remaining = limit - historyHeading.length;
  const recent: string[] = [];
  let trimmed = false;
  for (let i = passages.length - 1; i >= 0; i--)
  {
    if (recent.length) remaining -= promptSeparator.length;
    const passage = passages[i];
    const length = characterCount(passage);
    if (remaining < length)
    {
      if (remaining > 0) recent.push(Array.from(passage).slice(-remaining).join(''));
      trimmed = true;
      break;
    }
    recent.push(passage);
    remaining -= length;
  }
  return { text: recent.length ? historyHeading + recent.reverse().join(promptSeparator) : '', trimmed };
}

export function fitHistoryParts(parts: readonly HistoryPart[], characterLimit?: number, tokenLimit?: number)
{
  const headingBytes = promptByteCount(historyHeading);
  let characters = (characterLimit ?? Infinity) - historyHeading.length;
  let bytes = (tokenLimit ?? Infinity) * bytesPerEstimatedToken - headingBytes;
  const selected: HistoryPart[] = [];
  const candidates = [...parts];
  while (candidates.length)
  {
    const part = candidates.pop()!;
    const separator = selected.length ? promptSeparator.length : 0;
    const count = characterCount(part.text);
    const size = promptByteCount(part.text);
    if (count + separator <= characters && size + separator <= bytes)
    {
      selected.push(part);
      characters -= count + separator;
      bytes -= size + separator;
      continue;
    }
    if (part.summary)
    {
      if (part.fallback) candidates.push(...part.fallback);
      continue;
    }
    const budget = Math.min(characters - separator, count);
    const byteBudget = bytes - separator;
    if (budget < 1 || byteBudget < 1) break;
    let text = Array.from(part.text).slice(-budget).join('');
    if (promptByteCount(text) > byteBudget) text = trimTextToBytes(text, byteBudget);
    if (text) selected.push({ ...part, text, start: part.end - characterCount(text) });
    break;
  }
  selected.reverse();
  return {
    text: selected.length ? historyHeading + selected.map(part => part.text).join(promptSeparator) : '',
    parts: selected,
    trimmed: selected.length !== parts.length || selected.some(part => !parts.includes(part))
  };
}

export function omittedHistory(parts: readonly HistoryPart[], total: number): { start: number; end: number }[]
{
  const omitted: { start: number; end: number }[] = [];
  let end = 0;
  for (const part of parts)
  {
    if (part.start > end) omitted.push({ start: end, end: part.start });
    end = part.end;
  }
  if (end < total) omitted.push({ start: end, end: total });
  return omitted;
}

function fitRecall(candidates: RecallCandidates, history: ReturnType<typeof fitHistoryParts>, tokens: number, characters?: number)
{
  const excerpts: RecallExcerpt[] = [];
  const omitted: RecallReport['omitted'][number][] = [];
  const protectedHistory = fitHistoryParts(history.parts.filter(part => part.start >= candidates.protectedStart)).text;
  const characterLimit = characters ?? Infinity;
  let selected = history;
  let text = '';
  for (const candidate of candidates.excerpts)
  {
    const { text: quote, ...source } = candidate;
    if (selected.text.includes(quote) || excerpts.some(excerpt => excerpt.text.includes(quote)))
    {
      omitted.push({ ...source, reason: 'already-in-prompt' });
      continue;
    }
    if (excerpts.length === 2)
    {
      omitted.push({ ...source, reason: 'excerpt-limit' });
      continue;
    }
    const proposed = (text || promptSeparator + 'Earlier story excerpts:') + promptSeparator + quote;
    const cost = estimatePromptTokens(proposed);
    const room = tokens - cost;
    const characterRoom = characterLimit - characterCount(proposed);
    if (cost > 512 || room < estimatePromptTokens(protectedHistory) || characterRoom < characterCount(protectedHistory))
    {
      omitted.push({ ...source, reason: 'budget' });
      continue;
    }
    selected = fitHistoryParts(history.parts, characterRoom, room);
    excerpts.push(candidate);
    text = proposed;
  }
  return { text, history: selected, excerpts, omitted };
}

export function storyHistoryMessage(history: string, recall: string): StoryPromptMessage[]
{
  return history || recall ? [{ role: 'user', content: history + recall }] : [];
}

export function prepareStoryPrompt(input: GenerationInput, narration: string, notes: string, entries?: readonly LoreEntry[], limits?: ContextLimits,
  inputBudget?: number, memory?: readonly HistoryPart[], recall?: RecallCandidates)
{
  const capped = memory ? fitHistoryParts(memory, limits?.history) : undefined;
  const history = capped ?? prepareHistory(input.history, limits?.history);
  const systemStyle = narration ? instructions + promptSeparator + narration : instructions;
  const authorNotes = notes ? promptSeparator + notes : '';
  const playerInput = input.input;
  const requiredTokens = inputBudget === undefined ? 0
    : estimatePromptTokens(systemStyle) + estimatePromptTokens(authorNotes) + estimatePromptTokens(playerInput);
  const optionalBudget = inputBudget === undefined ? undefined : Math.max(0, inputBudget - requiredTokens);
  let selected = capped ? fitHistoryParts(capped.parts, undefined, optionalBudget) : undefined;
  let recentStory = selected?.text ?? (optionalBudget === undefined ? history.text : trimHistoryToTokens(history.text, optionalBudget));
  const loreBudget = optionalBudget === undefined ? undefined : optionalBudget - estimatePromptTokens(recentStory);
  const lorebook = entries === undefined ? undefined : loreContext(entries, limits?.lorebook, loreBudget, playerInput, input.history.at(-1));
  const lore = lorebook?.text ? promptSeparator + lorebook.text : '';
  const notesCount = limits ? characterCount(authorNotes) : 0;
  const inputCount = limits ? characterCount(playerInput) : 0;
  const blocked = !limits ? null : notesCount > limits.authorNotes ? 'authorNotes'
    : inputCount > limits.playerInput ? 'playerInput' : null;

  let recallText = '';
  let recallReport: RecallReport | undefined;
  if (recall)
  {
    const unavailable = blocked ? 'blocked' : optionalBudget === undefined ? 'unknown-capacity' : undefined;
    recallReport = { excerpts: [], omitted: [], ...(unavailable ? { unavailable } : {}) };
    if (!unavailable && selected && optionalBudget !== undefined)
    {
      const fitted = fitRecall(recall, selected, optionalBudget - estimatePromptTokens(lore), limits?.history);
      recallText = fitted.text;
      selected = fitted.history;
      recentStory = selected.text;
      recallReport = { excerpts: fitted.excerpts, omitted: fitted.omitted };
    }
  }
  const sections: Record<StoryPromptSection, string> = { systemStyle, authorNotes, lorebook: lore, history: recentStory, recall: recallText, playerInput };
  const messages: StoryPromptMessage[] = [
    { role: 'system', content: systemStyle + authorNotes + lore },
    ...storyHistoryMessage(recentStory, recallText),
    { role: 'user', content: playerInput }
  ];

  const budget: StoryTokenBudget | undefined = inputBudget === undefined ? undefined : {
    inputBudget,
    estimatedInput: requiredTokens + estimatePromptTokens(recentStory) + estimatePromptTokens(recallText) + estimatePromptTokens(lore),
    historyTrimmed: recentStory !== history.text
  };
  const result = { messages, sections, lorebook, budget, recallReport, historyParts: selected?.parts };
  if (!limits) return { ...result, context: undefined };
  const counts = {
    authorNotes: notesCount,
    history: characterCount(recentStory) + characterCount(recallText),
    lorebook: characterCount(sections.lorebook),
    playerInput: inputCount
  };
  const context: StoryContextReport = { limits, counts, historyTrimmed: history.trimmed, blocked };
  return { ...result, context };
}

export function prepareLocalStoryPrompt(input: GenerationInput, style?: NarrationStyle, authorNotes?: StoryAuthorNotes, loreEntries?: readonly LoreEntry[],
  settings?: StoryPromptSettings, memory?: readonly HistoryPart[], recall?: RecallCandidates)
{
  const narration = style ? narrationInstructions(style) : '';
  const notes = authorNotes ? [authorNotesGuidance(authorNotes.global, 'Global author notes'), authorNotesGuidance(authorNotes.adventure)]
    .filter(Boolean).join(promptSeparator) : '';
  const { contextLimits, contextWindowTokens, replyReserveTokens = 0 } = settings ?? {};
  const inputBudget = contextWindowTokens === undefined ? undefined : contextWindowTokens - replyReserveTokens;
  return { ...prepareStoryPrompt(input, narration, notes, loreEntries, contextLimits, inputBudget, memory, recall), narration };
}
