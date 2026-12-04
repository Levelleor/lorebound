import type { ForkRequest } from './fork';
import { readDraft, type Draft, type DraftRequest } from './draft';
import { readCreateResult, readCommitResult, readLibrary, readSnapshot, schemaVersion, type CreateRequest, type CommitRequest } from './library';
import { readConnections, type SaveConnections } from './models';
import { readNarration, type NarrationRequest, type SaveNarration } from './narration';
import { readAuthorNotes, readGlobalAuthorNotes, type AuthorNotes, type AuthorNotesRequest, type GlobalAuthorNotes } from './authorNotes';
import { readLorebook, readLoreEntry, sameLoreContent, type LorebookRequest, type LoreEntry } from './lorebook';
import { readCompactionState, type CompactionJob, type StoryCompaction } from './compaction';
import { readStoryRecall } from './episodicRecall';
import { announcePromptChange } from './promptChanges';

interface WailsRuntime
{
  Call: { ByName(name: string, ...args: unknown[]): Promise<unknown> };
}
declare global
{
  interface Window { wails?: WailsRuntime }
}

async function call(method: string, ...args: unknown[]): Promise<unknown>
{
  if (!window.wails) throw new Error('host_unavailable');
  return window.wails.Call.ByName(`main.LibraryService.${method}`, ...args);
}

export const host = {
  readStoryRecall: async (request: NarrationRequest) => readStoryRecall(await call('ReadStoryRecall', request)),
  saveStoryRecall: async (request: NarrationRequest, enabled: boolean) =>
  {
    const result = readStoryRecall(await call('SaveStoryRecall', { ...request, enabled }));
    announcePromptChange({ ...request, kind: 'recall' });
    return result;
  },
  readCompactions: async (request: NarrationRequest) => readCompactionState(await call('ReadCompactions', request)),
  saveCompactionPolicy: async (request: NarrationRequest, idle: boolean) =>
  {
    const result = readCompactionState(await call('SaveCompactionPolicy', { ...request, idle }));
    announcePromptChange(request);
    return result;
  },
  beginCompaction: async (job: CompactionJob) =>
  {
    await call('BeginCompaction', job);
    announcePromptChange(job);
  },
  finishCompaction: async (job: CompactionJob, summary: StoryCompaction | null) =>
  {
    await call('FinishCompaction', { ...job, summary });
    announcePromptChange(job);
  },
  readNarration: async (request: NarrationRequest) => readNarration(await call('ReadNarration', request), request),
  saveNarration: async (request: SaveNarration) =>
  {
    const saved = readNarration(await call('SaveNarration', request), request);
    announcePromptChange({ epoch: request.epoch, adventureId: request.adventureId });
    return saved;
  },
  readAuthorNotes: async (request: AuthorNotesRequest) => readAuthorNotes(await call('ReadAuthorNotes', request), request),
  saveAuthorNotes: async (request: AuthorNotes) =>
  {
    const saved = readAuthorNotes(await call('SaveAuthorNotes', request), request);
    announcePromptChange({ epoch: request.epoch, adventureId: request.adventureId });
    return saved;
  },
  readGlobalAuthorNotes: async (epoch: string) =>
    readGlobalAuthorNotes(await call('ReadGlobalAuthorNotes', { schemaVersion, epoch }), { schemaVersion, epoch }),
  saveGlobalAuthorNotes: async (request: GlobalAuthorNotes) =>
  {
    const { schemaVersion, epoch } = request;
    const saved = readGlobalAuthorNotes(await call('SaveGlobalAuthorNotes', request), { schemaVersion, epoch });
    if (saved.notes !== request.notes) throw new Error('unsupported_author_notes');
    announcePromptChange({ epoch, kind: 'global-author-notes' });
    return saved;
  },
  readLorebook: async (request: LorebookRequest) => readLorebook(await call('ReadLorebook', request), request),
  saveLoreEntry: async (request: LorebookRequest, entry: LoreEntry) =>
  {
    const saved = readLoreEntry(await call('SaveLoreEntry', { ...request, entry }));
    if (saved.id !== entry.id || (saved.revision !== entry.revision && saved.revision !== entry.revision + 1)
      || !sameLoreContent(saved, entry))
      throw new Error('unsupported_lorebook');
    announcePromptChange({ epoch: request.epoch, adventureId: request.adventureId });
    return saved;
  },
  readConnections: async (epoch: string) => readConnections(await call('ReadConnections', { schemaVersion, epoch }), epoch),
  saveConnections: async (request: SaveConnections) =>
  {
    const saved = readConnections(await call('SaveConnections', request), request.epoch);
    announcePromptChange({ epoch: request.epoch });
    return saved;
  },
  list: async () => readLibrary(await call('List')),
  read: async (epoch: string, adventureId: string) => readSnapshot(await call('Read', { schemaVersion, epoch, adventureId })),
  create: async (request: CreateRequest) => readCreateResult(await call('Create', request)),
  fork: async (request: ForkRequest) => readCommitResult(await call('Fork', request)),
  readDraft: async (request: DraftRequest) => readDraft(await call('ReadDraft', request), request),
  saveDraft: async (request: Draft) => readDraft(await call('SaveDraft', request), request),
  deleteDraft: async (request: Draft) => { await call('DeleteDraft', request); },
  commit: async (request: CommitRequest) => readCommitResult(await call('Commit', request))
};
