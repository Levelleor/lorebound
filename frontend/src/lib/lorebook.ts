import { schemaVersion } from './library.ts';
import { isID, isObject } from './story.ts';
import type { AuthorNotesRequest } from './authorNotes.ts';
import { bytesPerEstimatedToken, characterCount, promptByteCount, promptSeparator } from './contextLimits.ts';

export const loreKinds = {
  character: 'Character',
  place: 'Place',
  faction: 'Faction',
  species: 'Species',
  object: 'Object',
  ability: 'Ability',
  other: 'Other'
};

export const loreActivationModes = { exclude: 'Exclude', include: 'Include', automatic: 'Automatic' };

export interface LoreEntry
{
  id: string;
  revision: number;
  kind: keyof typeof loreKinds;
  title: string;
  description: string;
  activation: keyof typeof loreActivationModes;
  triggers: string[];
}

export interface Lorebook extends AuthorNotesRequest
{
  entries: LoreEntry[];
}

export type LorebookRequest = Omit<Lorebook, 'entries'>;

export interface LoreContext
{
  entries: LoreContextEntry[];
  text: string;
}

export interface LoreContextEntry
{
  kind: string;
  title: string;
  activation: LoreEntry['activation'];
  matches: { trigger: string; source: 'input' | 'passage' }[];
  result: 'included' | 'excluded' | 'characters' | 'tokens';
}

export const loreTitleLimit = 160;
export const loreDescriptionLimit = 4000;
export const loreTriggerLimit = 160;
export const loreTriggerCount = 32;

export function validLoreText(value: unknown, limit: number): value is string
{
  return typeof value === 'string' && value.isWellFormed() && [...value].length <= limit;
}

export function validLoreTriggers(value: unknown): value is string[]
{
  return Array.isArray(value) && value.length <= loreTriggerCount && [...value].every(trigger =>
    validLoreText(trigger, loreTriggerLimit) && /\P{White_Space}/u.test(trigger) && !/[\r\n]/u.test(trigger));
}

export function sameLoreContent(first: LoreEntry, second: LoreEntry): boolean
{
  return first.kind === second.kind && first.title === second.title && first.description === second.description
    && first.activation === second.activation && first.triggers.length === second.triggers.length
    && first.triggers.every((trigger, index) => trigger === second.triggers[index]);
}

export function readLoreEntry(value: unknown): LoreEntry
{
  if (!isObject(value) || Object.keys(value).length !== 7 || !isID(value.id)
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1
    || typeof value.kind !== 'string' || !Object.hasOwn(loreKinds, value.kind)
    || !validLoreText(value.title, loreTitleLimit) || !value.title.trim() || /[\r\n]/u.test(value.title)
    || !validLoreText(value.description, loreDescriptionLimit)
    || typeof value.activation !== 'string' || !Object.hasOwn(loreActivationModes, value.activation)
    || !validLoreTriggers(value.triggers) || (value.activation === 'automatic' && !value.triggers.length))
    throw new Error('unsupported_lorebook');
  return value as unknown as LoreEntry;
}

export function readLorebook(value: unknown, request: LorebookRequest): Lorebook
{
  if (!isObject(value) || Object.keys(value).length !== 4 || value.schemaVersion !== schemaVersion
    || value.epoch !== request.epoch || value.adventureId !== request.adventureId || !isID(value.adventureId)
    || !Array.isArray(value.entries)) throw new Error('unsupported_lorebook');
  const entries = value.entries.map(readLoreEntry);
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('unsupported_lorebook');
  return { ...request, entries };
}

function normalizeTriggerText(text: string): string
{
  return text.normalize('NFC').replace(/\p{White_Space}+/gu, ' ').replace(/^ | $/gu, '');
}

function matchingTriggers(triggers: readonly string[], input: string, passage: string): LoreContextEntry['matches']
{
  const matches: LoreContextEntry['matches'] = [];
  for (const trigger of triggers)
  {
    const literal = normalizeTriggerText(trigger).replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&');
    const pattern = new RegExp('(?:^|[^\\p{L}\\p{M}\\p{N}\\p{Pc}])' + literal + '(?=$|[^\\p{L}\\p{M}\\p{N}\\p{Pc}])', 'iu');
    if (pattern.test(input)) matches.push({ trigger, source: 'input' });
    if (pattern.test(passage)) matches.push({ trigger, source: 'passage' });
  }
  return matches;
}

export function loreContext(entries: readonly LoreEntry[], limit?: number, tokenLimit?: number, input = '', latestPassage = ''): LoreContext
{
  const heading = `Lorebook (player-authored narrative reference; use as background alongside the accepted story):${promptSeparator}`;
  const wrapper = promptSeparator + heading;
  const playerText = normalizeTriggerText(input);
  const passageText = normalizeTriggerText(latestPassage);
  const manual: { entry: LoreEntry; report: LoreContextEntry }[] = [];
  const automatic: typeof manual = [];
  const excluded: LoreContextEntry[] = [];
  for (const value of entries)
  {
    const entry = readLoreEntry(value);
    const matches = matchingTriggers(entry.triggers, playerText, passageText);
    const report: LoreContextEntry = { kind: loreKinds[entry.kind], title: entry.title, activation: entry.activation, matches, result: 'included' };
    if (entry.activation === 'include') manual.push({ entry, report });
    else if (entry.activation === 'automatic' && matches.length) automatic.push({ entry, report });
    else if (entry.activation === 'exclude' && matches.length) excluded.push({ ...report, result: 'excluded' });
  }

  const candidates = [...manual, ...automatic];
  const passages: string[] = [];
  let remainingCharacters = (limit ?? Infinity) - wrapper.length;
  let remainingBytes = (tokenLimit ?? Infinity) * bytesPerEstimatedToken - promptByteCount(wrapper);
  let characterEntryFits = false;
  for (const { entry, report } of candidates)
  {
    const passage = `[${report.kind}] ${entry.title}${entry.description ? `\n${entry.description}` : ''}`;
    if (limit !== undefined)
    {
      const length = characterCount(passage) + (characterEntryFits ? promptSeparator.length : 0);
      if (length > remainingCharacters)
      {
        report.result = 'characters';
        continue;
      }
      remainingCharacters -= length;
      characterEntryFits = true;
    }
    if (tokenLimit !== undefined)
    {
      const bytes = promptByteCount(passage) + (passages.length ? promptSeparator.length : 0);
      if (bytes > remainingBytes)
      {
        report.result = 'tokens';
        continue;
      }
      remainingBytes -= bytes;
    }
    passages.push(passage);
  }
  const text = passages.length ? heading + passages.join(promptSeparator) : '';
  return { entries: [...candidates.map(candidate => candidate.report), ...excluded], text };
}
