package store

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestGlobalAuthorNotesUpgradeReopenAndFork(t *testing.T) {
	s, path, fork := forkFixture(t)
	ctx := context.Background()
	request := GlobalAuthorNotesRequest{SchemaVersion: SchemaVersion, Epoch: fork.Epoch}
	adventure := authorNotesRequest(fork.Epoch, fork.SourceAdventureID, "Write in first person.")
	if _, err := s.SaveAuthorNotes(ctx, adventure); err != nil {
		t.Fatal(err)
	}
	before := readStory(t, s, fork.Epoch, fork.SourceAdventureID)
	if _, err := s.db.Exec(revertGlobalAuthorNotes + `PRAGMA user_version=15;`); err != nil {
		t.Fatal(err)
	}
	s.Close()
	upgraded, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer upgraded.Close()
	if got, err := upgraded.ReadGlobalAuthorNotes(ctx, request); err != nil || got.Notes != "" {
		t.Fatalf("upgraded library should start with empty global notes: %v %v", got, err)
	}
	note := strings.Repeat("🦉", 4000)
	saved, err := upgraded.SaveGlobalAuthorNotes(ctx, SaveGlobalAuthorNotesRequest{request, note})
	if err != nil || saved.Notes != note {
		t.Fatal("could not save a note at the Unicode limit", err)
	}
	if after := readStory(t, upgraded, fork.Epoch, fork.SourceAdventureID); !reflect.DeepEqual(after, before) {
		t.Fatal("global notes changed the story")
	}
	if _, err := upgraded.Fork(ctx, fork); err != nil {
		t.Fatal(err)
	}
	upgraded.Close()

	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if got, err := reopened.ReadGlobalAuthorNotes(ctx, request); err != nil || got != saved {
		t.Fatal("reopening lost the current global notes", err)
	}
	if got, err := reopened.SaveGlobalAuthorNotes(ctx, SaveGlobalAuthorNotesRequest{request, ""}); err != nil || got.Notes != "" {
		t.Fatal("could not clear global notes", got, err)
	}
	if got, err := reopened.ReadGlobalAuthorNotes(ctx, request); err != nil || got.Notes != "" {
		t.Fatal("clearing global notes did not persist", got, err)
	}
	for _, id := range []string{fork.SourceAdventureID, fork.AdventureID} {
		got, err := reopened.ReadAuthorNotes(ctx, ReadRequest{SchemaVersion, fork.Epoch, id})
		if err != nil || got.Notes != adventure.Notes {
			t.Fatal("existing adventure notes lost across upgrade, Fork or global save", id, got, err)
		}
	}
}

func TestGlobalAuthorNotesRejectInvalidSaves(t *testing.T) {
	s, _, library := createStory(t)
	ctx := context.Background()
	request := GlobalAuthorNotesRequest{SchemaVersion: SchemaVersion, Epoch: library.Epoch}
	if got, err := s.ReadGlobalAuthorNotes(ctx, request); err != nil || got.Notes != "" {
		t.Fatal("new library should start empty", got, err)
	}
	if _, err := s.SaveGlobalAuthorNotes(ctx, SaveGlobalAuthorNotesRequest{request, "Keep this note."}); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{strings.Repeat("🦉", 4001), string([]byte{0xff})} {
		if _, err := s.SaveGlobalAuthorNotes(ctx, SaveGlobalAuthorNotesRequest{request, value}); !errors.Is(err, ErrInvalidRequest) {
			t.Fatal("invalid note accepted", err)
		}
	}
	wrongEpoch := GlobalAuthorNotesRequest{SchemaVersion: SchemaVersion, Epoch: "wrong"}
	if _, err := s.ReadGlobalAuthorNotes(ctx, wrongEpoch); !errors.Is(err, ErrWrongEpoch) {
		t.Fatal("wrong-epoch read accepted", err)
	}
	if _, err := s.SaveGlobalAuthorNotes(ctx, SaveGlobalAuthorNotesRequest{wrongEpoch, "Too late."}); !errors.Is(err, ErrWrongEpoch) {
		t.Fatal("wrong-epoch save accepted", err)
	}
	for _, encoded := range []string{
		`{"schemaVersion":4,"epoch":"epoch"}`, `{"schemaVersion":4,"epoch":"epoch","notes":null}`,
		`{"schemaVersion":4,"epoch":"epoch","notes":"\ud800"}`, `{"schemaVersion":4,"epoch":"epoch","notes":"","adventureId":"story"}`,
	} {
		var save SaveGlobalAuthorNotesRequest
		if err := json.Unmarshal([]byte(encoded), &save); !errors.Is(err, ErrInvalidRequest) {
			t.Fatal("invalid wire request accepted", encoded, err)
		}
	}
	if got, err := s.ReadGlobalAuthorNotes(ctx, request); err != nil || got.Notes != "Keep this note." {
		t.Fatal("failed save changed the previous note", got, err)
	}
}
