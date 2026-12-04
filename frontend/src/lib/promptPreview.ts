import type { RecallCandidates } from './episodicRecall.ts';
import type { StoryAuthorNotes } from './authorNotes.ts';
import type { GenerationInput } from './coordinator.ts';
import type { LoreEntry } from './lorebook.ts';
import type { ModelProfile } from './models.ts';
import type { NarrationStyle } from './narration.ts';
import type { HistoryPart } from './compaction.ts';
import { estimatePromptTokens } from './contextLimits.ts';
import { omittedHistory, prepareLocalStoryPrompt, type StoryPromptSection } from './storyPrompt.ts';

const labels: Record<StoryPromptSection, string> = {
  systemStyle: 'System & style',
  authorNotes: 'Author notes',
  lorebook: 'Lorebook',
  history: 'History',
  recall: 'Episodic recall',
  playerInput: 'Player input'
};

export function previewStoryPrompt(profile: ModelProfile, input: GenerationInput, style: NarrationStyle, notes: StoryAuthorNotes, entries: readonly LoreEntry[], memory?: readonly HistoryPart[], recall?: RecallCandidates)
{
  const { sections, context, lorebook, budget, historyParts, recallReport } = prepareLocalStoryPrompt(input, style, notes, entries, profile, memory, recall);
  const rows = (Object.keys(labels) as StoryPromptSection[]).filter(section => sections[section]).map(section => ({
    section,
    label: labels[section],
    tokens: estimatePromptTokens(sections[section])
  }));
  const total = rows.reduce((sum, row) => sum + row.tokens, 0);
  const { contextWindowTokens: capacity, replyReserveTokens: replyAllowance } = profile;
  const overBy = budget ? Math.max(0, total - budget.inputBudget) : 0;
  const omissions = historyParts ? omittedHistory(historyParts, memory?.at(-1)?.end ?? 0) : [];
  const summaryIds = historyParts?.flatMap(part => part.summary ? [part.summary.id] : []) ?? [];
  return { rows, total, capacity, replyAllowance, overBy, context, budget, omissions, summaryIds, recall: recallReport, loreActivation: lorebook?.entries ?? [] };
}
