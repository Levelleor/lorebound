import type { RecallExcerpt } from './episodicRecall.ts';
import type { StoryAuthorNotes } from './authorNotes.ts';
import type { ModelServer } from './modelServers.ts';
import type { LoreContext } from './lorebook.ts';
import type { ContextOverflowCounts } from './modelTransport.ts';
import type { StoryContextReport, StoryPromptMessage, StoryTokenBudget } from './storyPrompt.ts';

export interface TokenUsage
{
  prompt: number | null;
  completion: number | null;
  total: number | null;
  cached?: number;
  uncached?: number;
  reasoning?: number;
  cacheWrites?: number;
  cost?: number;
}

export interface StoryRequestDetails
{
  messages: readonly StoryPromptMessage[];
  excerpts?: readonly RecallExcerpt[];
  overflow?: ContextOverflowCounts | null;
  historyTrimTarget?: number;
  omittedHistory?: readonly { start: number; end: number }[];
  retrySkipped?: 'unknown-overage' | 'insufficient-history' | 'partial-response';
}

export interface CompactionAttemptDetails
{
  messages: readonly StoryPromptMessage[];
  level: number;
  usage: TokenUsage | null;
  sourceCharacters: number;
  targetCharacters: number;
  savedCharacters: number | null;
  error: string;
}

export interface GenerationDetails
{
  profileName: string;
  server: ModelServer;
  requestedModel: string;
  streaming: boolean;
  timeoutMs: number;
  usage: TokenUsage | null;
  narration?: string;
  authorNotes?: StoryAuthorNotes;
  lorebook?: LoreContext;
  context?: StoryContextReport;
  budget?: StoryTokenBudget;
  requests?: readonly StoryRequestDetails[];
  compaction?: readonly CompactionAttemptDetails[];
}

export interface GenerationDiagnostics extends GenerationDetails
{
  status: 'running' | 'complete' | 'failed' | 'stopped';
  elapsedMs: number | null;
}

export type DiagnosticsObserver = (details: GenerationDetails) => void;
