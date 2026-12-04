import { buildStoryMemory, compactionSettings, planCompaction, type CompactionJob, type CompactionPlan, type CompactionState, type HistoryPart, type StoryCompaction } from './compaction.ts';
import type { GenerationInput } from './coordinator.ts';
import type { StoryAuthorNotes } from './authorNotes.ts';
import { estimatePromptTokens } from './contextLimits.ts';
import type { CompactionAttemptDetails } from './generationDiagnostics.ts';
import { host } from './host.ts';
import { schemaVersion, type Snapshot } from './library.ts';
import type { LoreEntry } from './lorebook.ts';
import { generateCompaction, modelError, resolveModelCapacity, type ModelProfile } from './models.ts';
import type { NarrationStyle } from './narration.ts';
import { fitHistoryParts, prepareLocalStoryPrompt } from './storyPrompt.ts';

export function compactionTarget(snapshot: Snapshot)
{
  return { schemaVersion, epoch: snapshot.epoch, adventureId: snapshot.adventure.id };
}

export async function loadStoryMemory(snapshot: Snapshot, profile: ModelProfile, modelRevision: number, signal: AbortSignal)
{
  const [state, capacity] = await Promise.all([
    host.readCompactions(compactionTarget(snapshot)).catch(() => null),
    resolveModelCapacity(profile, signal)
  ]);
  signal.throwIfAborted();
  return {
    profile: capacity.window === undefined ? profile : {
      ...profile, contextWindowTokens: capacity.window,
      ...(profile.replyReserveTokens === undefined ? {} : { replyReserveTokens: Math.min(profile.replyReserveTokens, capacity.window) })
    },
    capacity,
    modelRevision,
    state: state?.version === snapshot.adventure.version ? state : null,
    passages: snapshot.turns.flatMap(turn => turn.passages)
  };
}

export type LoadedMemory = Awaited<ReturnType<typeof loadStoryMemory>>;

export function storyMemory(loaded: LoadedMemory)
{
  return buildStoryMemory(loaded.passages, loaded.state?.summaries ?? [], compactionSettings(loaded.profile));
}

interface Guidance { style: NarrationStyle; notes: StoryAuthorNotes; lore: readonly LoreEntry[] }

export function foregroundCompaction(loaded: LoadedMemory, request: GenerationInput, guidance: Guidance, measuredBudget?: number): CompactionPlan | null
{
  const profile = loaded.profile;
  if (!loaded.state || profile.contextLimits?.history === 0 || profile.contextWindowTokens === undefined
    || (profile.replyReserveTokens === undefined && measuredBudget === undefined)) return null;
  const memory = storyMemory(loaded);
  const represented = loaded.state.summaries.length ? memory.parts : undefined;
  const prompt = prepareLocalStoryPrompt(request, guidance.style, guidance.notes, guidance.lore, profile, represented);
  if (prompt.context?.blocked || (measuredBudget === undefined && !prompt.budget?.historyTrimmed)) return null;
  const protectedProse = memory.parts.filter(part => part.start >= memory.protectedStart).map(part => part.text).join('\n\n');
  const required = estimatePromptTokens(prompt.sections.systemStyle + prompt.sections.authorNotes) + estimatePromptTokens(prompt.sections.playerInput);
  const input = measuredBudget ?? prompt.budget!.inputBudget;
  const room = Math.min(input - required - estimatePromptTokens(protectedProse) - 16,
    profile.contextLimits ? Math.floor((profile.contextLimits.history - Array.from(protectedProse).length) / 4) : Infinity);
  const settings = compactionSettings(profile);
  const capacity = profile.contextWindowTokens;
  const capped = { ...memory, parts: fitHistoryParts(memory.parts, profile.contextLimits?.history).parts };
  if (room < 1) return null;
  const budget = Math.max(0, input - required);
  const reachable = { ...capped, parts: fitHistoryParts(capped.parts, undefined, budget + room).parts };
  for (const candidate of [capped, reachable])
  {
    for (const kind of ['raw', 'merge'] as const)
    {
      const plan = planCompaction(candidate, settings, capacity, kind, true, room, loaded.capacity.maxOutput);
      if (plan && canUseCompaction(capped.parts, plan, profile.contextLimits?.history, budget))
        return plan;
    }
  }
  return null;
}

function canUseCompaction(parts: HistoryPart[], plan: CompactionPlan, characterLimit: number | undefined, budget: number)
{
  const summary = { id: 'estimate', level: plan.level, sources: plan.sources, children: plan.children, text: '' };
  const targetTokens = Math.ceil(estimatePromptTokens(plan.messages[1].content) * plan.targetCharacters / plan.sourceCharacters);
  const simulated = { start: plan.start, end: plan.end, summary,
    text: 'Story summary:\n' + 'x'.repeat(Math.max(plan.targetCharacters, targetTokens * 4)) };
  const candidate: HistoryPart[] = [];
  let added = false;
  for (const part of parts)
  {
    if (part.end <= plan.start || part.start >= plan.end)
    {
      candidate.push(part);
      continue;
    }
    const text = Array.from(part.text);
    if (part.start < plan.start)
      candidate.push({ ...part, end: plan.start, text: text.slice(0, plan.start - part.start).join('') });
    if (!added)
    {
      candidate.push(simulated);
      added = true;
    }
    if (part.end > plan.end)
      candidate.push({ ...part, start: plan.end, text: text.slice(plan.end - part.start).join('') });
  }
  return fitHistoryParts(candidate, characterLimit, budget).parts.some(part => part.summary === summary);
}

export function proactiveCompaction(loaded: LoadedMemory, kind: 'raw' | 'merge'): CompactionPlan | null
{
  if (loaded.profile.contextLimits?.history === 0 || loaded.profile.contextWindowTokens === undefined
    || loaded.profile.replyReserveTokens === undefined || !loaded.state) return null;
  return planCompaction(storyMemory(loaded), compactionSettings(loaded.profile), loaded.profile.contextWindowTokens, kind, false, undefined, loaded.capacity.maxOutput);
}

export function compactionKey(plan: CompactionPlan, snapshot: Snapshot, modelRevision: number, policyRevision: number): string
{
  return JSON.stringify([snapshot.adventure.id, modelRevision, policyRevision, plan.level, plan.sources, plan.children, plan.messages[1].content]);
}

export async function runCompaction(snapshot: Snapshot, loaded: LoadedMemory, plan: CompactionPlan,
  signal: AbortSignal, idle: boolean, onDispatch?: (attempt: CompactionAttemptDetails) => void): Promise<{ state: CompactionState | null; attempt: CompactionAttemptDetails }>
{
  const original = loaded.state;
  if (!original) throw new Error('compaction_state_changed');
  const job: CompactionJob = { ...compactionTarget(snapshot), id: crypto.randomUUID(), version: original.version,
    policyRevision: original.revision, modelRevision: loaded.modelRevision, idle };
  const attempt: CompactionAttemptDetails = { messages: [], level: plan.level, usage: null, sourceCharacters: plan.sourceCharacters,
    targetCharacters: plan.targetCharacters, savedCharacters: null, error: '' };
  let published = false;
  try
  {
    signal.throwIfAborted();
    await host.beginCompaction(job);
    signal.throwIfAborted();
    const result = await generateCompaction(loaded.profile, plan, signal, (url, init) =>
    {
      attempt.messages = plan.messages;
      onDispatch?.({ ...attempt });
      return fetch(url, init);
    });
    signal.throwIfAborted();
    const summary: StoryCompaction = { id: job.id, level: plan.level, text: result.text,
      sources: plan.sources, children: plan.children };
    attempt.usage = result.usage;
    await host.finishCompaction(job, summary);
    published = true;
    attempt.savedCharacters = Array.from(result.text).length;
    const state = await host.readCompactions(compactionTarget(snapshot));
    return { state: state.version === original.version ? state : null, attempt };
  }
  catch (cause)
  {
    attempt.error = signal.aborted ? 'Compaction stopped.' : String(cause).includes('compaction_busy')
      ? 'A compaction is already running for this adventure.' : modelError(cause);
    return { state: original, attempt };
  }
  finally
  {
    if (!published) await host.finishCompaction(job, null).catch(() => {});
  }
}
