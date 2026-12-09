import type { Snapshot } from './library.ts';
import { applyInventoryEffect, readInventoryEffect, type InventoryEffect, type Item } from './inventory.ts';
import { exactKeys, isID, isObject } from './valueValidation.ts';

export { isID, isObject } from './valueValidation.ts';

export interface TextNode { type: 'text'; text: string }
export interface HardBreak { type: 'hard_break' }
export interface Paragraph { type: 'paragraph'; content: (TextNode | HardBreak)[] }
export interface PassageDocument { schemaVersion: 1; type: 'doc'; content: Paragraph[] }
export interface Passage { id: string; source: 'authored' | 'generated'; body: PassageDocument }
export interface EventEnvelope {
  schemaVersion: number;
  id: string;
  order: number;
  source: { turnId: string; passageId: string; origin: 'authored' | 'generated' };
  domainOwner: string;
  type: string;
  payload: unknown;
}
export type StoryEvent = EventEnvelope & InventoryEffect & { schemaVersion: 1; domainOwner: 'core.inventory' };
export interface Turn { schemaVersion: 1; id: string; order: number; passages: Passage[]; events: unknown[] }
export interface Projection {
  epoch: string; adventureId: string; version: number; passages: Passage[];
  inventory: ReadonlyMap<string, Item> | null;
  blocked: boolean; error: string;
}

export function readDocument(value: unknown): PassageDocument {
  const invalid = () => { throw new Error('invalid_passage_document'); };
  if (!isObject(value) || !exactKeys(value, ['schemaVersion', 'type', 'content']) || value.schemaVersion !== 1 || value.type !== 'doc' || !Array.isArray(value.content) || value.content.length === 0 || value.content.length > 1000) return invalid();
  let nodeCount = 0;
  let text = '';
  for (const paragraph of value.content) {
    if (!isObject(paragraph) || !exactKeys(paragraph, ['type', 'content']) || paragraph.type !== 'paragraph' || !Array.isArray(paragraph.content)) return invalid();
    for (const node of paragraph.content) {
      if (++nodeCount > 2000 || !isObject(node)) return invalid();
      if (node.type === 'text' && exactKeys(node, ['type', 'text']) && typeof node.text === 'string' && node.text.length > 0 && !/[\r\n]/.test(node.text) && node.text.isWellFormed()) text += node.text;
      else if (node.type === 'hard_break' && exactKeys(node, ['type'])) text += '\n';
      else return invalid();
    }
    text += '\n\n';
  }
  if (!text.trim() || [...text.slice(0, -2)].length > 20000) return invalid();
  return value as unknown as PassageDocument;
}

export function plainTextToDocument(text: string): PassageDocument {
  if (typeof text !== 'string' || !text.isWellFormed()) throw new Error('invalid_passage_document');
  const normalized = text.replace(/\r\n?/g, '\n');
  const content: Paragraph[] = normalized.split('\n\n').map(paragraph => {
    const nodes: (TextNode | HardBreak)[] = [];
    paragraph.split('\n').forEach((line, index) => {
      if (index > 0) nodes.push({ type: 'hard_break' });
      if (line) nodes.push({ type: 'text', text: line });
    });
    return { type: 'paragraph', content: nodes };
  });
  return readDocument({ schemaVersion: 1, type: 'doc', content });
}
export function documentToText(document: PassageDocument): string {
  readDocument(document);
  return document.content.map(paragraph => paragraph.content.map(node => node.type === 'text' ? node.text : '\n').join('')).join('\n\n');
}

export function acceptedPromptHistory(projection: Projection): string[]
{
  return projection.passages.map(passage => documentToText(passage.body));
}

export function readTurns(value: unknown, version: number): Turn[]
{
  if (!Array.isArray(value) || !Number.isSafeInteger(version) || value.length > version) throw new Error('unsupported_story_history');
  const ids = new Set<string>();
  const add = (id: unknown) =>
  {
    if (!isID(id) || ids.has(id)) throw new Error('unsupported_story_history');
    ids.add(id);
  };
  value.forEach((turn, index) =>
  {
    if (!isObject(turn) || !exactKeys(turn, ['schemaVersion', 'id', 'order', 'passages', 'events']) || turn.schemaVersion !== 1 || turn.order !== index + 1 || !Array.isArray(turn.passages) || (turn.passages.length < 1 || turn.passages.length > 2) || !Array.isArray(turn.events)) throw new Error('unsupported_story_history');
    add(turn.id);
    turn.passages.forEach((passage, position) =>
    {
      if (!isObject(passage) || !exactKeys(passage, ['id', 'source', 'body']) || passage.source !== (position === 0 ? 'authored' : 'generated')) throw new Error('unsupported_story_history');
      add(passage.id);
      readDocument(passage.body);
    });
  });
  return value as Turn[];
}

export function readStoryEvent(raw: unknown): StoryEvent | null
{
  if (!isObject(raw) || !exactKeys(raw, ['schemaVersion', 'id', 'order', 'source', 'domainOwner', 'type', 'payload'])
    || raw.schemaVersion !== 1 || raw.domainOwner !== 'core.inventory' || !isID(raw.id)
    || typeof raw.order !== 'number' || !Number.isSafeInteger(raw.order) || raw.order < 1
    || !isObject(raw.source) || !exactKeys(raw.source, ['turnId', 'passageId', 'origin'])) return null;
  const { turnId, passageId, origin } = raw.source;
  if (!isID(turnId) || !isID(passageId) || (origin !== 'authored' && origin !== 'generated')) return null;
  const effect = readInventoryEffect(raw.type, raw.payload);
  if (!effect) return null;
  return { schemaVersion: 1, id: raw.id, order: raw.order, domainOwner: raw.domainOwner, source: { turnId, passageId, origin }, ...effect };
}

export function replayStoryEffects(turns: readonly Turn[]): { inventory: ReadonlyMap<string, Item> | null; unsupportedTurn: number | null }
{
  const inventory = new Map<string, Item>();
  const eventIDs = new Set<string>();
  let lastOrder = 0;
  for (const turn of turns)
  {
    let lastPosition = 0;
    for (const raw of turn.events)
    {
      const event = readStoryEvent(raw);
      if (!event || event.order <= lastOrder || eventIDs.has(event.id) || event.source.turnId !== turn.id)
        return { inventory: null, unsupportedTurn: turn.order };
      const position = turn.passages.findIndex(passage => passage.id === event.source.passageId && passage.source === event.source.origin);
      if (position < lastPosition) return { inventory: null, unsupportedTurn: turn.order };
      lastPosition = position;
      lastOrder = event.order;
      eventIDs.add(event.id);
      applyInventoryEffect(inventory, event);
    }
  }
  return { inventory, unsupportedTurn: null };
}

export function reconstruct(snapshot: Snapshot): Projection {
  const turns = readTurns(snapshot.turns, snapshot.adventure.version);
  const { inventory, unsupportedTurn } = replayStoryEffects(turns);
  return {
    epoch: snapshot.epoch, adventureId: snapshot.adventure.id, version: snapshot.adventure.version,
    passages: turns.flatMap(turn => turn.passages), inventory, blocked: unsupportedTurn !== null,
    error: unsupportedTurn !== null ? `This adventure contains story effects this version cannot read (turn ${unsupportedTurn}). Your saved prose is available read-only. Use a compatible version of Lorebound to continue.` : ''
  };
}
