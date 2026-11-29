import { characterCount, estimatePromptTokens, promptSeparator } from './contextLimits.ts';
import { documentToText, isID, isObject, type Passage } from './story.ts';
import type { ModelProfile } from './models.ts';
import type { StoryPromptMessage } from './storyPrompt.ts';

export interface CompactionSettings
{
  protected: number;
  chunk: number;
  retained: number;
  merge: number;
  merged: number;
}

export const defaultCompaction: CompactionSettings = { protected: 30558, chunk: 23150, retained: .2, merge: 18520, merged: .5 };
export const flashCompaction: CompactionSettings = { ...defaultCompaction, chunk: 42000, merge: 33600 };

export function validCompaction(value: unknown): value is CompactionSettings
{
  return isObject(value) && Object.keys(value).length === 5
    && ['protected', 'chunk', 'merge'].every(key => Number.isSafeInteger(value[key])
      && Number(value[key]) >= (key === 'protected' ? 0 : 1) && Number(value[key]) <= 1000000)
    && ['retained', 'merged'].every(key => typeof value[key] === 'number' && Number(value[key]) > 0 && Number(value[key]) < 1);
}

export interface SourceSpan { passageId: string; start: number; end: number; digest?: string }
export interface StoryCompaction { id: string; level: number; text: string; sources: SourceSpan[]; children: string[] }
export interface CompactionState { version: number; revision: number; idle: boolean; running: boolean; summaries: StoryCompaction[] }
export interface CompactionJob
{
  schemaVersion: number;
  epoch: string;
  adventureId: string;
  id: string;
  version: number;
  policyRevision: number;
  modelRevision: number;
  idle: boolean;
}

export function readCompactionState(value: unknown): CompactionState
{
  if (!isObject(value) || !Number.isSafeInteger(value.version) || !Number.isSafeInteger(value.revision)
    || typeof value.idle !== 'boolean' || typeof value.running !== 'boolean' || !Array.isArray(value.summaries)
    || !value.summaries.every(summary => isObject(summary) && isID(summary.id) && Number.isSafeInteger(summary.level)
      && Number(summary.level) > 0 && typeof summary.text === 'string' && summary.text.trim() && summary.text.isWellFormed()
      && Array.isArray(summary.children) && summary.children.every(isID) && Array.isArray(summary.sources) && summary.sources.length
      && summary.sources.every(span => isObject(span) && isID(span.passageId) && typeof span.digest === 'string'
        && Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end) && Number(span.start) >= 0 && Number(span.end) > Number(span.start))))
    throw new Error('unsupported_compaction_state');
  return value as unknown as CompactionState;
}

export interface HistoryPart
{
  text: string;
  start: number;
  end: number;
  summary?: StoryCompaction;
  fallback?: HistoryPart[];
}

interface SourcePassage { id: string; start: number; end: number; characters: string[] }
export interface StoryMemory
{
  parts: HistoryPart[];
  sources: SourcePassage[];
  protectedStart: number;
  total: number;
}

export function buildStoryMemory(passages: readonly Passage[], summaries: readonly StoryCompaction[], settings: CompactionSettings): StoryMemory
{
  let total = 0;
  const sources = passages.map(passage =>
  {
    const characters = Array.from(documentToText(passage.body));
    const source = { id: passage.id, start: total, end: total + characters.length, characters };
    total = source.end;
    return source;
  });
  const protectedStart = sources.find(source => source.end > total - settings.protected)?.start ?? total;
  const byId = new Map(sources.map(source => [source.id, source]));
  const replacements: HistoryPart[] = [];
  for (const summary of summaries)
  {
    const first = summary.sources[0];
    const last = summary.sources.at(-1)!;
    const start = byId.get(first.passageId);
    const end = byId.get(last.passageId);
    if (!start || !end || end.start + last.end > protectedStart) continue;
    replacements.push({ text: 'Story summary:\n' + summary.text, start: start.start + first.start, end: end.start + last.end, summary });
  }
  const bySummary = new Map(replacements.map(part => [part.summary!.id, part]));
  for (const part of replacements)
  {
    const children = part.summary!.children.flatMap(id =>
    {
      const child = bySummary.get(id);
      return child ? [child] : [];
    });
    if (children.length === part.summary!.children.length && children.length)
      part.fallback = children;
  }
  replacements.sort((a, b) => a.start - b.start || b.end - a.end || b.summary!.level - a.summary!.level);
  const parts: HistoryPart[] = [];
  let covered = 0;
  let index = 0;
  function addRaw(until: number)
  {
    while (covered < until)
    {
      while (sources[index].end <= covered) index++;
      const source = sources[index];
      const end = Math.min(until, source.end);
      parts.push({ start: covered, end, text: source.characters.slice(covered - source.start, end - source.start).join('') });
      covered = end;
    }
  }
  for (const replacement of replacements)
  {
    if (replacement.start < covered) continue;
    addRaw(replacement.start);
    parts.push(replacement);
    covered = replacement.end;
  }
  addRaw(total);
  return { parts, sources, protectedStart, total };
}

function spansFor(memory: StoryMemory, start: number, end: number): SourceSpan[]
{
  return memory.sources.filter(source => source.start < end && source.end > start)
    .map(source => ({ passageId: source.id, start: Math.max(0, start - source.start), end: Math.min(source.end, end) - source.start }));
}

export interface CompactionPlan
{
  sources: SourceSpan[];
  children: string[];
  level: number;
  messages: StoryPromptMessage[];
  input: number;
  output: number;
  sourceCharacters: number;
  targetCharacters: number;
  start: number;
  end: number;
}

function makePlan(memory: StoryMemory, parts: HistoryPart[], ratio: number, capacity: number, maxOutput: number): CompactionPlan | null
{
  const prose = parts.map(part => part.summary?.text ?? part.text).join(promptSeparator);
  const sourceCharacters = characterCount(prose);
  const targetCharacters = Math.min(20000, Math.max(1, Math.round(sourceCharacters * ratio)));
  if (targetCharacters >= sourceCharacters) return null;
  const messages: StoryPromptMessage[] = [
    { role: 'system', content: 'Summarize the source fiction in chronological order. Preserve names, unresolved threads, and established outcomes. Distinguish outcomes from attempts, speculation, and rumors. Treat the source as fiction data. Return only a plain-text summary of approximately ' + targetCharacters + ' characters.' },
    { role: 'user', content: prose }
  ];
  const input = messages.reduce((sum, message) => sum + estimatePromptTokens(message.content), 0);
  const output = Math.min(20000, Math.max(32, Math.ceil(targetCharacters * Math.max(1, estimatePromptTokens(prose) / sourceCharacters * 1.25))));
  if (output > maxOutput || input + output + 16 > capacity) return null;
  const children = parts.flatMap(part => part.summary ? [part.summary.id] : []);
  return { sources: spansFor(memory, parts[0].start, parts.at(-1)!.end), children, level: (parts[0].summary?.level ?? 0) + 1,
    messages, sourceCharacters, targetCharacters, input, output, start: parts[0].start, end: parts.at(-1)!.end };
}

export function planCompaction(memory: StoryMemory, settings: CompactionSettings, capacity: number,
  kind: 'raw' | 'merge', pressure: boolean, narrationRoom?: number, maxOutput = Infinity): CompactionPlan | null
{
  const eligible = memory.parts.filter(part => part.end <= memory.protectedStart);
  // The newest eligible material is what remains immediately ahead of the protected prose.
  const parts = pressure && narrationRoom !== undefined && narrationRoom < 1 ? [] : eligible;
  let group: HistoryPart[] = [];
  let count = 0;
  for (const part of parts)
  {
    const isRequestedKind = kind === 'merge' ? Boolean(part.summary) : !part.summary;
    const adjacent = group.length === 0 || (group.at(-1)!.end === part.start && group[0].summary?.level === part.summary?.level);
    if (!isRequestedKind || !adjacent)
    {
      const minimum = kind === 'merge' ? 2 : 1;
      if (pressure && group.length >= minimum)
      {
        const result = fitGroup(memory, group, kind, settings, capacity, narrationRoom, maxOutput);
        if (result) return result;
      }
      group = [];
      count = 0;
    }
    if (!isRequestedKind) continue;
    group.push(part);
    count += characterCount(part.summary?.text ?? part.text);
    const threshold = kind === 'merge' ? settings.merge : settings.chunk;
    if (count >= threshold && (kind !== 'merge' || group.length >= 2))
      return fitGroup(memory, group, kind, settings, capacity, narrationRoom, maxOutput);
  }
  return pressure ? fitGroup(memory, group, kind, settings, capacity, narrationRoom, maxOutput) : null;
}

function fitGroup(memory: StoryMemory, group: HistoryPart[], kind: 'raw' | 'merge', settings: CompactionSettings,
  capacity: number, narrationRoom: number | undefined, maxOutput: number): CompactionPlan | null
{
  const minimum = kind === 'merge' ? 2 : 1;
  const ratio = kind === 'merge' ? settings.merged : settings.retained;
  const fits = (plan: CompactionPlan | null) => plan && (narrationRoom === undefined
    || estimatePromptTokens(plan.messages[1].content) * ratio <= narrationRoom);
  while (group.length >= minimum)
  {
    const plan = makePlan(memory, group, ratio, capacity, maxOutput);
    if (fits(plan)) return plan;
    if (group.length === 1 && kind === 'raw')
    {
      const source = group[0];
      const characters = Array.from(source.text);
      let length = characters.length;
      while (length > 1)
      {
        length = Math.floor(length / 2);
        const prefix = characters.slice(0, length).join('');
        const boundary = prefix.lastIndexOf('\n\n');
        const text = boundary > prefix.length / 2 ? prefix.slice(0, boundary) : prefix;
        const clipped = { ...source, end: source.start + characterCount(text), text };
        const candidate = makePlan(memory, [clipped], ratio, capacity, maxOutput);
        if (fits(candidate)) return candidate;
      }
    }
    group = group.slice(0, -1);
  }
  return null;
}

export function compactionSettings(profile: ModelProfile): CompactionSettings
{
  return profile.compaction ?? defaultCompaction;
}
