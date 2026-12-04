package store

import (
	"context"
	"errors"
	"testing"
)

func TestStoryRecallUpgradeAndFork(t *testing.T) {
	s, path, fork := forkFixture(t)
	ctx := context.Background()
	target := ReadRequest{SchemaVersion, fork.Epoch, fork.SourceAdventureID}
	if _, err := s.SaveCompactionPolicy(ctx, CompactionPolicy{target, true}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(revertGlobalAuthorNotes + `ALTER TABLE compaction_policy DROP COLUMN recall; PRAGMA user_version=14`); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	before := readStory(t, s, target.Epoch, target.AdventureID)
	state, err := s.ReadStoryRecall(ctx, target)
	if err != nil || state.Enabled || state.Version != before.Adventure.Version {
		t.Fatalf("default after upgrade: %+v %v", state, err)
	}
	if _, err := s.SaveStoryRecall(ctx, SaveStoryRecallRequest{ReadRequest: target}); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("missing enabled: %v", err)
	}
	enabled := true
	if saved, err := s.SaveStoryRecall(ctx, SaveStoryRecallRequest{target, &enabled}); err != nil || !saved.Enabled || saved.Version != state.Version {
		t.Fatalf("save: %+v %v", saved, err)
	}
	if policy, err := s.ReadCompactions(ctx, target); err != nil || !policy.Idle || policy.Revision != 1 {
		t.Fatalf("recall affected compaction policy: %+v %v", policy, err)
	}
	wrong := ReadRequest{SchemaVersion, "other-epoch", target.AdventureID}
	if _, err := s.SaveStoryRecall(ctx, SaveStoryRecallRequest{wrong, &enabled}); !errors.Is(err, ErrWrongEpoch) {
		t.Fatalf("wrong epoch: %v", err)
	}
	if _, err := s.Fork(ctx, fork); err != nil {
		t.Fatal(err)
	}
	disabled := false
	branch := ReadRequest{SchemaVersion, fork.Epoch, fork.AdventureID}
	if got, err := s.ReadStoryRecall(ctx, branch); err != nil || !got.Enabled {
		t.Fatalf("fork did not copy setting: %+v %v", got, err)
	}
	if _, err := s.SaveStoryRecall(ctx, SaveStoryRecallRequest{branch, &disabled}); err != nil {
		t.Fatal(err)
	}
	if got, err := s.ReadStoryRecall(ctx, target); err != nil || !got.Enabled {
		t.Fatalf("fork changed source setting: %+v %v", got, err)
	}
}
