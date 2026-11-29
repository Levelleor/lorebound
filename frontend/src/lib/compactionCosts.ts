import { characterCount, estimatePromptTokens } from './contextLimits.ts';
import type { CompactionAttemptDetails, TokenUsage } from './generationDiagnostics.ts';
import type { ModelProfile } from './models.ts';
import type { StoryPromptMessage } from './storyPrompt.ts';

interface Rates { cached: number; uncached: number; output: number }
export const flashOffPeak: Rates = { cached: .003, uncached: .15, output: .60 };

interface UsageSamples
{
  shared: number;
  hits: number;
  requests: number;
  newCharacters: number;
  sourceCharacters: number;
  summaryCharacters: number;
  compactions: number;
  overheadInput: number;
  reasoning: number;
}

const emptySamples: UsageSamples = {
  shared: 0, hits: 0, requests: 0, newCharacters: 0, sourceCharacters: 0,
  summaryCharacters: 0, compactions: 0, overheadInput: 0, reasoning: 0
};

export function usageKey(epoch: string, adventureId: string, profile: ModelProfile): string
{
  return JSON.stringify([epoch, adventureId, profile.kind, profile.baseUrl, profile.model]);
}

export function readCompactionSamples(key: string): UsageSamples
{
  try
  {
    const value = JSON.parse(window.localStorage.getItem('lorebound-compaction:' + key) ?? 'null');
    if (value && Object.keys(emptySamples).every(field => typeof value[field] === 'number' && Number.isFinite(value[field]) && value[field] >= 0))
      return value;
  }
  catch { /* Optional local statistics. */ }
  return { ...emptySamples };
}

function saveCompactionSamples(key: string, samples: UsageSamples)
{
  try { window.localStorage.setItem('lorebound-compaction:' + key, JSON.stringify(samples)); }
  catch { /* Generation and persistence of canon do not depend on statistics storage. */ }
}

function sharedHistoryPrefix(previous: readonly StoryPromptMessage[], current: readonly StoryPromptMessage[])
{
  const priorHistory = previous.at(-2);
  const history = current.at(-2);
  if (priorHistory?.role !== 'user' || history?.role !== 'user'
    || previous[0].content !== current[0].content) return { leading: 0, history: 0 };
  const a = priorHistory.content;
  const b = history.content;
  let length = 0;
  while (length < Math.min(a.length, b.length) && a[length] === b[length]) length++;
  return { leading: estimatePromptTokens(current[0].content), history: estimatePromptTokens(a.slice(0, length).toWellFormed()) };
}

interface NarrationSample { messages: readonly StoryPromptMessage[]; history: readonly string[] }
export function recordNarrationSample(key: string, usage: TokenUsage, current: NarrationSample, previous?: NarrationSample)
{
  if (!previous) return;
  const samples = readCompactionSamples(key);
  if (usage.cached !== undefined && usage.prompt !== null)
  {
    const shared = sharedHistoryPrefix(previous.messages, current.messages);
    samples.shared += Math.min(shared.history, Math.max(0, usage.prompt - shared.leading));
    samples.hits += Math.min(shared.history, Math.max(0, Math.min(usage.cached, usage.prompt) - shared.leading));
  }
  if (previous.history.length <= current.history.length && previous.history.every((text, index) => text === current.history[index]))
  {
    samples.requests++;
    samples.newCharacters += current.history.slice(previous.history.length).reduce((sum, text) => sum + characterCount(text), 0);
  }
  saveCompactionSamples(key, samples);
}

export function recordCompactionSample(key: string, attempt: CompactionAttemptDetails)
{
  if (attempt.savedCharacters === null) return;
  const samples = readCompactionSamples(key);
  samples.compactions++;
  samples.sourceCharacters += attempt.sourceCharacters;
  samples.summaryCharacters += attempt.savedCharacters;
  samples.overheadInput += Math.max(0, (attempt.usage?.prompt ?? 0) - estimatePromptTokens(attempt.messages[1]?.content ?? ''));
  samples.reasoning += attempt.usage?.reasoning ?? 0;
  saveCompactionSamples(key, samples);
}

interface CostScenario
{
  chunk: number;
  changedSuffix: number;
  retained: number;
  reuse: number;
  futureRequests: number;
  inputOverhead?: number;
  outputOverhead?: number;
  charactersPerToken?: number;
}

export function estimateCompactionCost(scenario: CostScenario, rates: Rates)
{
  const { chunk, changedSuffix, retained, reuse, futureRequests, inputOverhead = 0, outputOverhead = 0,
    charactersPerToken = 463 / 81 } = scenario;
  const source = chunk / charactersPerToken;
  const summary = source * retained;
  const read = reuse * rates.cached + (1 - reuse) * rates.uncached;
  const dispatch = ((source + inputOverhead) * rates.uncached + (summary + outputOverhead) * rates.output) / 1000000;
  const recache = (changedSuffix / charactersPerToken + summary) * reuse * (rates.uncached - rates.cached) / 1000000;
  const savings = (source - summary) * read / 1000000;
  return { dispatch, recache, savings, breakEven: savings > 0 ? Math.max(0, Math.ceil((dispatch + recache) / savings)) : null,
    net: savings * futureRequests - dispatch - recache };
}

export function recommendChunk(size: number, protectedCharacters: number, retention: number,
  samples: UsageSamples, requests: number, reuse: number, rates: Rates, charactersPerToken: number,
  maxChunk: number, suffix: (chunk: number) => number)
{
  const ratio = samples.sourceCharacters ? samples.summaryCharacters / samples.sourceCharacters : retention;
  const growth = samples.requests ? samples.newCharacters / samples.requests : 463;
  const estimate = (chunk: number) => estimateCompactionCost({ chunk, changedSuffix: Math.max(protectedCharacters, suffix(chunk)),
    retained: ratio, reuse, futureRequests: requests, charactersPerToken,
    inputOverhead: samples.compactions ? samples.overheadInput / samples.compactions : 0,
    outputOverhead: samples.compactions ? samples.reasoning / samples.compactions : 0 }, rates);
  const candidates = [...new Set([Math.max(1, Math.ceil(growth)), Math.round(size / 2), size, Math.round(size * 1.5), size * 2])]
    .map(chunk => Math.min(maxChunk, chunk)).filter(chunk => chunk >= 1 && chunk <= 1000000);
  if (!candidates.length) return null;
  let best = { chunk: candidates[0], ...estimate(candidates[0]) };
  for (const chunk of candidates)
  {
    const candidate = estimate(chunk);
    if (candidate.net > best.net) best = { chunk, ...candidate };
  }
  return best;
}
