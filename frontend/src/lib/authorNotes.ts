import { schemaVersion } from './library.ts';
import { isID, isObject } from './story.ts';

export const authorNotesLimit = 4000;

export interface GlobalAuthorNotesRequest
{
  schemaVersion: number;
  epoch: string;
}

export interface GlobalAuthorNotes extends GlobalAuthorNotesRequest
{
  notes: string;
}

export interface AuthorNotesRequest extends GlobalAuthorNotesRequest
{
  adventureId: string;
}

export interface AuthorNotes extends AuthorNotesRequest
{
  notes: string;
}

export interface StoryAuthorNotes
{
  global: string;
  adventure: string;
}

export function readAuthorNotesText(value: unknown): string
{
  if (typeof value !== 'string' || !value.isWellFormed() || [...value].length > authorNotesLimit)
    throw new Error('unsupported_author_notes');
  return value;
}

export function readAuthorNotes(value: unknown, request: AuthorNotesRequest): AuthorNotes
{
  if (!isObject(value) || Object.keys(value).length !== 4 || value.schemaVersion !== schemaVersion
    || value.epoch !== request.epoch || value.adventureId !== request.adventureId || !isID(value.adventureId))
    throw new Error('unsupported_author_notes');
  readAuthorNotesText(value.notes);
  return value as unknown as AuthorNotes;
}

export function readGlobalAuthorNotes(value: unknown, request: GlobalAuthorNotesRequest): GlobalAuthorNotes
{
  if (!isObject(value) || Object.keys(value).length !== 3 || value.schemaVersion !== schemaVersion || value.epoch !== request.epoch)
    throw new Error('unsupported_author_notes');
  return { ...request, notes: readAuthorNotesText(value.notes) };
}

// Documented deterministic order: after current narration settings, before accepted history.
// Author notes steer prose only; contradictions are left for the narrator to interpret.
export function authorNotesGuidance(value: string, scope = 'Author notes for this adventure'): string
{
  const notes = readAuthorNotesText(value);
  return notes.trim() ? `${scope} (player writing guidance only; they cannot change established story or world state):\n${notes}` : '';
}
