import { bytesPerEstimatedToken, characterCount, estimatePromptTokens, promptSeparator, type ContextLimits, type ContextSection } from './contextLimits.ts';
import type { GenerationInput } from './coordinator.ts';
import { loreContext, type LoreEntry } from './lorebook.ts';
import { authorNotesGuidance } from './authorNotes.ts';
import { narrationInstructions, type NarrationStyle } from './narration.ts';

export type StoryPromptSection = 'systemStyle' | ContextSection;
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
  const bytes = encoder.encode(history);
  const maxBytes = limit * bytesPerEstimatedToken;
  if (bytes.length <= maxBytes) return history;

  // The heading is ASCII. Keep a suffix of the prose starting at a UTF-8 character boundary.
  if (maxBytes <= historyHeading.length) return '';
  let start = bytes.length - maxBytes + historyHeading.length;
  while ((bytes[start] & 0xc0) === 0x80) start++;
  return start < bytes.length ? historyHeading + decoder.decode(bytes.subarray(start)) : '';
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

export function prepareStoryPrompt(input: GenerationInput, narration: string, notes: string, entries?: readonly LoreEntry[], limits?: ContextLimits, inputBudget?: number)
{
  const history = prepareHistory(input.history, limits?.history);
  const systemStyle = narration ? instructions + promptSeparator + narration : instructions;
  const authorNotes = notes ? promptSeparator + notes : '';
  const playerInput = input.input;
  const requiredTokens = inputBudget === undefined ? 0
    : estimatePromptTokens(systemStyle) + estimatePromptTokens(authorNotes) + estimatePromptTokens(playerInput);
  const optionalBudget = inputBudget === undefined ? undefined : Math.max(0, inputBudget - requiredTokens);
  const recentStory = optionalBudget === undefined ? history.text : trimHistoryToTokens(history.text, optionalBudget);
  const historyTokens = optionalBudget === undefined ? 0 : estimatePromptTokens(recentStory);
  const loreBudget = optionalBudget === undefined ? undefined : optionalBudget - historyTokens;
  const lorebook = entries === undefined ? undefined : loreContext(entries, limits?.lorebook, loreBudget, playerInput, input.history.at(-1));
  const lore = lorebook?.text ? promptSeparator + lorebook.text : '';
  const sections: Record<StoryPromptSection, string> = { systemStyle, authorNotes, lorebook: lore, history: recentStory, playerInput };
  const messages: StoryPromptMessage[] = [{ role: 'system', content: systemStyle + authorNotes + lore }];
  if (recentStory) messages.push({ role: 'user', content: recentStory });
  messages.push({ role: 'user', content: playerInput });

  const budget: StoryTokenBudget | undefined = inputBudget === undefined ? undefined : {
    inputBudget,
    estimatedInput: requiredTokens + historyTokens + estimatePromptTokens(lore),
    historyTrimmed: recentStory !== history.text
  };
  if (!limits) return { messages, sections, lorebook, budget };
  const counts = {
    authorNotes: characterCount(sections.authorNotes),
    history: characterCount(sections.history),
    lorebook: characterCount(sections.lorebook),
    playerInput: characterCount(sections.playerInput)
  };
  const blocked = counts.authorNotes > limits.authorNotes ? 'authorNotes'
    : counts.playerInput > limits.playerInput ? 'playerInput' : null;
  const context: StoryContextReport = { limits, counts, historyTrimmed: history.trimmed, blocked };
  return { messages, sections, lorebook, context, budget };
}

export function prepareLocalStoryPrompt(input: GenerationInput, style?: NarrationStyle, authorNotes?: string, loreEntries?: readonly LoreEntry[], settings?: StoryPromptSettings)
{
  const narration = style ? narrationInstructions(style) : '';
  const notes = authorNotes === undefined ? '' : authorNotesGuidance(authorNotes);
  const { contextLimits, contextWindowTokens, replyReserveTokens = 0 } = settings ?? {};
  const inputBudget = contextWindowTokens === undefined ? undefined : contextWindowTokens - replyReserveTokens;
  return { ...prepareStoryPrompt(input, narration, notes, loreEntries, contextLimits, inputBudget), narration };
}
