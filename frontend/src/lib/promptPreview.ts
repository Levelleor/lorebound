import type { GenerationInput } from './coordinator.ts';
import type { LoreEntry } from './lorebook.ts';
import type { ModelProfile } from './models.ts';
import type { NarrationStyle } from './narration.ts';
import { estimatePromptTokens } from './contextLimits.ts';
import { prepareLocalStoryPrompt, type StoryPromptSection } from './storyPrompt.ts';

const labels: Record<StoryPromptSection, string> = {
  systemStyle: 'System & style',
  authorNotes: 'Author notes',
  lorebook: 'Lorebook',
  history: 'Recent story',
  playerInput: 'Player input'
};

export function previewStoryPrompt(profile: ModelProfile, input: GenerationInput, style: NarrationStyle, notes: string, entries: readonly LoreEntry[])
{
  const { sections, context, lorebook, budget } = prepareLocalStoryPrompt(input, style, notes, entries, profile);
  const rows = (Object.keys(labels) as StoryPromptSection[]).filter(section => sections[section]).map(section => ({
    section,
    label: labels[section],
    tokens: estimatePromptTokens(sections[section])
  }));
  const total = rows.reduce((sum, row) => sum + row.tokens, 0);
  const { contextWindowTokens: capacity, replyReserveTokens: replyAllowance } = profile;
  const overBy = budget ? Math.max(0, total - budget.inputBudget) : 0;
  return { rows, total, capacity, replyAllowance, overBy, context, budget, skippedLore: lorebook?.omitted ?? [],
    tokenSkippedLore: lorebook?.tokenOmitted ?? [] };
}
