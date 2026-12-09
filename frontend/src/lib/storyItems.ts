import { applyInventoryEffect, type InventoryEffect, type Item } from './inventory.ts';
import { documentToText, readStoryEvent, type Passage, type StoryEvent, type Turn } from './story.ts';
import { exactKeys, isObject } from './valueValidation.ts';

interface ItemClaim
{
  line: string;
  item: string;
  holder: string;
}

interface Sentence
{
  label: string;
  passage: Passage;
  text: string;
}

interface ItemMessage { role: 'system' | 'user'; content: string }

export type ItemInterpreter = (messages: ItemMessage[], signal: AbortSignal) => Promise<string>;

const instructions = `You are a continuity editor reading numbered lines of a fictional story. Find only events in which a named person physically acquired an item. For each line ask: Did something actually change hands or get picked up? Who received the item? If you cannot answer both from the line, OMIT it. Watch for negatives: reaching for an item is not picking it up, a failed attempt changes nothing, plans and requests tell you what someone wants to happen in the future. In a handoff the receiver is the new holder.
Return JSON only, with each result under changes having line (the exact sentence label such as a1 or g2), item (item words from that sentence), and holder (receiver name from that sentence). If nothing changed, return {"changes":[]}.
Example: a2 Jo hands the candle to Ed. => {"changes":[{"line":"a2","item":"candle","holder":"Ed"}]}`;

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
const unresolvedReference = /^(?:i|me|you|he|him|she|her|they|them|we|us|it|this|that|one|something|anything|someone|somebody|anyone|anybody)$/iu;
const article = /^(?:the|an?)\s+/iu;

function storySentences(turn: Turn): Sentence[]
{
  return turn.passages.flatMap(passage => [...segmenter.segment(documentToText(passage.body))]
    .map(({ segment }, index) => ({ label: `${passage.source[0]}${index + 1}`, passage, text: segment.trim() })));
}

function itemMessages(sentences: Sentence[]): ItemMessage[]
{
  const passages = (['authored', 'generated'] as const).map(source =>
  {
    const lines = sentences.filter(sentence => sentence.passage.source === source).map(sentence => `${sentence.label} ${sentence.text}`);
    return `${source === 'authored' ? 'Authored' : 'Generated'}:\n${lines.join('\n')}`;
  });
  return [{ role: 'system', content: instructions }, { role: 'user', content: passages.join('\n\n') }];
}

export function parseItemClaims(text: string): ItemClaim[]
{
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]+)\n```$/i.exec(trimmed);
  const value: unknown = JSON.parse(fenced?.[1] ?? trimmed);
  if (!isObject(value) || !exactKeys(value, ['changes']) || !Array.isArray(value.changes) || value.changes.length > 24)
    throw new Error('invalid_item_interpretation');

  function phrase(value: unknown): value is string
  {
    return typeof value === 'string' && value.isWellFormed() && value === value.trim() && /\p{L}/u.test(value) && [...value].length <= 160;
  }

  return value.changes.map((claim: unknown) =>
  {
    if (!isObject(claim) || !exactKeys(claim, ['line', 'item', 'holder']) || typeof claim.line !== 'string'
      || !/^[ag][1-9]\d{0,4}$/.test(claim.line) || !phrase(claim.item) || !phrase(claim.holder))
      throw new Error('invalid_item_interpretation');
    return { line: claim.line, item: claim.item, holder: claim.holder };
  });
}

function nameKey(name: string): string
{
  return name.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
}

async function holderId(name: string): Promise<string>
{
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nameKey(name)));
  return `character-${Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

function containsPhrase(sentence: string, phrase: string): boolean
{
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${escaped}(?![\\p{L}\\p{N}\\p{M}])`, 'u').test(sentence);
}

export async function interpretStoryItems(interpret: ItemInterpreter, turns: readonly Turn[], turn: Turn,
  inventory: ReadonlyMap<string, Item>, newId: () => string, signal: AbortSignal): Promise<StoryEvent[]>
{
  const sentences = storySentences(turn);
  const claims = parseItemClaims(await interpret(itemMessages(sentences), signal));
  signal.throwIfAborted();
  const items = new Map(inventory);
  const lastEvent = turns.findLast(previous => previous.events.length)?.events.at(-1);
  let order = readStoryEvent(lastEvent)?.order ?? 0;
  const events: StoryEvent[] = [];
  for (const { label, passage, text } of sentences)
  {
    for (const claim of claims.filter(claim => claim.line === label))
    {
      const itemName = nameKey(claim.item).replace(article, '');
      if (unresolvedReference.test(itemName) || unresolvedReference.test(claim.holder)
        || !containsPhrase(text, claim.item) || !containsPhrase(text, claim.holder)) continue;
      const matches = [...items.values()].filter(item =>
      {
        const known = item.name ? nameKey(item.name).replace(article, '') : '';
        return known === itemName || known.endsWith(` ${itemName}`);
      });
      if (matches.length > 1) continue;
      const current = matches[0];
      const placement = { kind: 'character', id: await holderId(claim.holder) } as const;
      signal.throwIfAborted();
      if (current?.placement.kind === 'character' && current.placement.id === placement.id) continue;
      const itemId = current?.id ?? newId();
      const effects: InventoryEffect[] = [{ type: 'item_placed', payload: { itemId, placement } }];
      if (!current) effects.unshift({ type: 'item_named', payload: { itemId, name: claim.item } });
      for (const effect of effects)
      {
        const event: StoryEvent = { schemaVersion: 1, id: newId(), order: ++order, domainOwner: 'core.inventory',
          source: { turnId: turn.id, passageId: passage.id, origin: passage.source }, ...effect };
        if (!readStoryEvent(event)) throw new Error('invalid_item_interpretation');
        events.push(event);
        applyInventoryEffect(items, effect);
      }
    }
  }
  return events;
}
