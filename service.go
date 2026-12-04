package main

import (
	"context"
	"github.com/Levelleor/lorebound/internal/store"
)

// LibraryService exposes only typed adventure-library operations, never SQL or paths.
type LibraryService struct{ store *store.Store }

func (s *LibraryService) List() (store.Library, error) { return s.store.List(context.Background()) }
func (s *LibraryService) Read(req store.ReadRequest) (store.Snapshot, error) {
	return s.store.Read(context.Background(), req)
}
func (s *LibraryService) Create(req store.CreateRequest) (store.CreateResult, error) {
	return s.store.Create(context.Background(), req)
}
func (s *LibraryService) Commit(req store.CommitRequest) (store.CommitResult, error) {
	return s.store.Commit(context.Background(), req)
}
func (s *LibraryService) Fork(req store.ForkRequest) (store.ForkResult, error) {
	return s.store.Fork(context.Background(), req)
}
func (s *LibraryService) ReadDraft(req store.DraftRequest) (store.Draft, error) {
	return s.store.ReadDraft(context.Background(), req)
}
func (s *LibraryService) SaveDraft(req store.SaveDraftRequest) (store.Draft, error) {
	return s.store.SaveDraft(context.Background(), req)
}

func (s *LibraryService) DeleteDraft(req store.SaveDraftRequest) error {
	return s.store.DeleteDraft(context.Background(), req)
}

func (s *LibraryService) ReadConnections(req store.ConnectionsRequest) (store.Connections, error) {
	return s.store.ReadConnections(context.Background(), req)
}

func (s *LibraryService) SaveConnections(req store.SaveConnectionsRequest) (store.Connections, error) {
	return s.store.SaveConnections(context.Background(), req)
}

func (s *LibraryService) ReadNarration(req store.ReadRequest) (store.NarrationSettings, error) {
	return s.store.ReadNarration(context.Background(), req)
}

func (s *LibraryService) SaveNarration(req store.SaveNarrationRequest) (store.NarrationSettings, error) {
	return s.store.SaveNarration(context.Background(), req)
}

func (s *LibraryService) ReadAuthorNotes(req store.ReadRequest) (store.AuthorNotes, error) {
	return s.store.ReadAuthorNotes(context.Background(), req)
}

func (s *LibraryService) SaveAuthorNotes(req store.SaveAuthorNotesRequest) (store.AuthorNotes, error) {
	return s.store.SaveAuthorNotes(context.Background(), req)
}

func (s *LibraryService) ReadGlobalAuthorNotes(req store.GlobalAuthorNotesRequest) (store.GlobalAuthorNotes, error) {
	return s.store.ReadGlobalAuthorNotes(context.Background(), req)
}

func (s *LibraryService) SaveGlobalAuthorNotes(req store.SaveGlobalAuthorNotesRequest) (store.GlobalAuthorNotes, error) {
	return s.store.SaveGlobalAuthorNotes(context.Background(), req)
}

func (s *LibraryService) ReadLorebook(req store.ReadRequest) (store.Lorebook, error) {
	return s.store.ReadLorebook(context.Background(), req)
}

func (s *LibraryService) SaveLoreEntry(req store.SaveLoreEntryRequest) (store.LoreEntry, error) {
	return s.store.SaveLoreEntry(context.Background(), req)
}

func (s *LibraryService) ReadStoryRecall(req store.ReadRequest) (store.StoryRecall, error) {
	return s.store.ReadStoryRecall(context.Background(), req)
}

func (s *LibraryService) SaveStoryRecall(req store.SaveStoryRecallRequest) (store.StoryRecall, error) {
	return s.store.SaveStoryRecall(context.Background(), req)
}

func (s *LibraryService) ReadCompactions(req store.ReadRequest) (store.CompactionState, error) {
	return s.store.ReadCompactions(context.Background(), req)
}

func (s *LibraryService) SaveCompactionPolicy(req store.CompactionPolicy) (store.CompactionState, error) {
	return s.store.SaveCompactionPolicy(context.Background(), req)
}

func (s *LibraryService) BeginCompaction(req store.CompactionJob) error {
	return s.store.BeginCompaction(context.Background(), req)
}

func (s *LibraryService) FinishCompaction(req store.FinishCompactionRequest) error {
	return s.store.FinishCompaction(context.Background(), req)
}
