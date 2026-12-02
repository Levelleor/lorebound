import { documentToText, isObject, type Turn } from './story.ts';

export interface RecallSource
{
  turnId: string;
  turnOrder: number;
  passageId: string;
}

export interface RecallExcerpt extends RecallSource
{
  text: string;
}

export interface RecallCandidates
{
  excerpts: readonly RecallExcerpt[];
  protectedStart: number;
}

export interface RecallReport
{
  excerpts: readonly RecallExcerpt[];
  omitted: readonly (RecallSource & { reason: 'already-in-prompt' | 'budget' | 'excerpt-limit' })[];
  unavailable?: 'unknown-capacity' | 'blocked';
}

interface IndexedPassage extends RecallSource { text: string }
interface RecallIndex { passages: IndexedPassage[]; postings: Map<string, number[]> }
interface Match { start: number; end: number }
interface RecallWord extends Match { text: string }

const commonWords = new Set(('a an and are as at be been but by can could did do does for from had has have he her here him his how i if in into is it its just look me my no of on one or our out over she so some than that the their them then there these they this to up us very was we were what when where which who will with would you your').split(' '));
const wordPattern = /[\p{L}\p{M}\p{N}]+/gu;
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const maxQuoteLength = 480;
const indexes = new WeakMap<readonly Turn[], RecallIndex>();

export function readStoryRecall(value: unknown): { version: number; enabled: boolean }
{
  if (!isObject(value) || typeof value.enabled !== 'boolean' || typeof value.version !== 'number'
    || !Number.isSafeInteger(value.version) || value.version < 0)
    throw new Error('unsupported_story_recall');
  return { version: value.version, enabled: value.enabled };
}

function* words(text: string): Generator<RecallWord>
{
  for (const match of text.matchAll(wordPattern))
    yield { text: match[0].toLowerCase().normalize('NFC'), start: match.index, end: match.index + match[0].length };
}

export function indexRecall(turns: readonly Turn[]): RecallIndex
{
  const cached = indexes.get(turns);
  if (cached) return cached;

  const passages: IndexedPassage[] = [];
  const postings = new Map<string, number[]>();
  for (const turn of turns)
  {
    for (const passage of turn.passages)
    {
      const text = documentToText(passage.body);
      const id = passages.length;
      passages.push({ turnId: turn.id, turnOrder: turn.order, passageId: passage.id, text });
      for (const word of words(text))
      {
        if (commonWords.has(word.text)) continue;
        const matches = postings.get(word.text);
        if (!matches) postings.set(word.text, [id]);
        else if (matches.at(-1) !== id) matches.push(id);
      }
    }
  }
  const index = { passages, postings };
  indexes.set(turns, index);
  return index;
}

function findMatches(text: string, phrases: ReadonlySet<string>, uncommon: ReadonlySet<string>)
{
  const found = new Map<string, Match>();
  let previous: RecallWord | undefined;
  let lastUncommon: RecallWord | undefined;
  let pair: Match | undefined;
  for (const word of words(text))
  {
    if (previous)
    {
      const phrase = previous.text + ' ' + word.text;
      if (phrases.has(phrase) && !found.has(phrase))
        found.set(phrase, { start: previous.start, end: word.end });
    }
    previous = word;
    if (!uncommon.has(word.text)) continue;
    if (lastUncommon && lastUncommon.text !== word.text && word.end - lastUncommon.start <= maxQuoteLength / 2
      && (!pair || word.end - lastUncommon.start < pair.end - pair.start))
      pair = { start: lastUncommon.start, end: word.end };
    lastUncommon = word;
  }
  return { phrases: found, pair };
}

function quote(text: string, match: Match): string
{
  const segments = sentences.segment(text);
  const first = segments.containing(match.start);
  const last = segments.containing(match.end - 1);
  if (!first || !last) return '';
  const end = last.index + last.segment.length;
  if (end - first.index <= maxQuoteLength) return text.slice(first.index, end).trim();

  const margin = Math.floor((maxQuoteLength - (match.end - match.start)) / 2);
  if (margin < 0) return '';
  let start = Math.max(first.index, match.start - margin);
  let finish = Math.min(end, match.end + margin);
  if (/[\uDC00-\uDFFF]/u.test(text[start])) start++;
  if (/[\uD800-\uDBFF]/u.test(text[finish - 1])) finish--;
  return text.slice(start, finish).trim();
}

export function recallExcerpts(index: RecallIndex, input: string): RecallExcerpt[]
{
  const query = [...words(input)];
  const uncommonLimit = Math.max(1, Math.min(8, Math.ceil(index.passages.length / 10)));
  const uncommon = new Set<string>();
  const phrases = new Set<string>();
  const overlaps = new Map<number, number>();
  const visited = new Set<string>();
  for (const [i, word] of query.entries())
  {
    if (commonWords.has(word.text)) continue;
    const next = query[i + 1];
    if (next && !commonWords.has(next.text)) phrases.add(word.text + ' ' + next.text);
    if (visited.has(word.text)) continue;
    visited.add(word.text);
    const postings = index.postings.get(word.text);
    if (!postings) continue;
    if (postings.length <= uncommonLimit) uncommon.add(word.text);
    for (const id of postings) overlaps.set(id, (overlaps.get(id) ?? 0) + 1);
  }
  if (!phrases.size && uncommon.size < 2) return [];

  const matches = [...overlaps].filter(([, count]) => count > 1).map(([id]) =>
    ({ id, ...findMatches(index.passages[id].text, phrases, uncommon) }));
  const frequencies = new Map<string, number>();
  for (const match of matches)
    for (const phrase of match.phrases.keys())
      frequencies.set(phrase, (frequencies.get(phrase) ?? 0) + 1);

  const ranked = matches.flatMap(match =>
  {
    const phrase = [...match.phrases].sort(([a], [b]) => frequencies.get(a)! - frequencies.get(b)!)[0];
    if (phrase && frequencies.get(phrase[0])! <= uncommonLimit)
      return [{ id: match.id, span: phrase[1], rank: 1 + 1 / frequencies.get(phrase[0])! }];
    return match.pair ? [{ id: match.id, span: match.pair, rank: 1 }] : [];
  }).sort((a, b) => b.rank - a.rank || b.id - a.id);

  const excerpts: RecallExcerpt[] = [];
  const seen = new Set<string>();
  for (const match of ranked)
  {
    const { text, ...source } = index.passages[match.id];
    const excerpt = quote(text, match.span);
    if (!excerpt || seen.has(excerpt)) continue;
    excerpts.push({ ...source, text: excerpt });
    seen.add(excerpt);
  }
  return excerpts;
}
