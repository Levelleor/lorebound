package store

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"unicode/utf8"
)

func TestCompactionOwnershipAndHistoryBoundaries(t *testing.T) {
	s, path, fork := forkFixture(t)
	ctx := context.Background()
	target := ReadRequest{SchemaVersion, fork.Epoch, fork.SourceAdventureID}
	before := readStory(t, s, target.Epoch, target.AdventureID)
	policy, err := s.SaveCompactionPolicy(ctx, CompactionPolicy{target, true})
	if err != nil || !policy.Idle || policy.Revision != 1 {
		t.Fatalf("policy: %+v %v", policy, err)
	}
	job := CompactionJob{ReadRequest: target, ID: "first", Version: before.Adventure.Version, PolicyRevision: policy.Revision}
	spans := func(turns []Turn) []CompactionSpan {
		result := []CompactionSpan{}
		for _, passage := range passagesIn(turns) {
			result = append(result, CompactionSpan{PassageID: passage.ID, End: utf8.RuneCountInString(documentText(passage.Body))})
		}
		return result
	}
	save := func(id string, level int, children []string, turns []Turn) {
		t.Helper()
		job.ID = id
		if err := s.BeginCompaction(ctx, job); err != nil {
			t.Fatal(err)
		}
		unowned := job
		unowned.ID = "other-job"
		if err := s.BeginCompaction(ctx, unowned); !errors.Is(err, errCompactionBusy) {
			t.Fatalf("second open job: %v", err)
		}
		if err := s.FinishCompaction(ctx, FinishCompactionRequest{job, &Compaction{id, level, "Older events.", spans(turns), children}}); err != nil {
			t.Fatal(err)
		}
	}
	save("first", 1, []string{}, before.Turns[:1])
	save("later", 1, []string{}, before.Turns[1:])
	save("merged", 2, []string{"first", "later"}, before.Turns)
	job.ID = "late"
	if err := s.BeginCompaction(ctx, job); err != nil {
		t.Fatal(err)
	}

	if _, err := s.Fork(ctx, fork); err != nil {
		t.Fatal(err)
	}
	forkTarget := ReadRequest{SchemaVersion, fork.Epoch, fork.AdventureID}
	copied, err := s.ReadCompactions(ctx, forkTarget)
	if err != nil || !copied.Idle || copied.Running || len(copied.Summaries) != 1 || copied.Summaries[0].ID != "first" {
		t.Fatalf("forked summary data: %+v %v", copied, err)
	}
	if got := readStory(t, s, fork.Epoch, fork.AdventureID); !reflect.DeepEqual(got.Turns, before.Turns[:2]) {
		t.Fatal("fork must copy verbatim canonical prose")
	}
	if result, err := s.Fork(ctx, fork); err != nil || !result.Replayed {
		t.Fatalf("fork replay: %+v %v", result, err)
	}

	if _, err := s.Commit(ctx, undoRequest(before, "undo-compacted")); err != nil {
		t.Fatal(err)
	}
	if err := s.FinishCompaction(ctx, FinishCompactionRequest{job, &Compaction{"late", 1, "Stale output", spans(before.Turns[2:]), []string{}}}); !errors.Is(err, ErrStaleVersion) {
		t.Fatalf("stale output: %v", err)
	}
	if err := s.FinishCompaction(ctx, FinishCompactionRequest{CompactionJob: job}); err != nil {
		t.Fatal(err)
	}
	state, err := s.ReadCompactions(ctx, target)
	if err != nil || !reflect.DeepEqual(state.Summaries, copied.Summaries) || state.Running {
		t.Fatalf("undo summary data: %+v %v", state, err)
	}
	s.Close()
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if got, err := reopened.ReadCompactions(ctx, forkTarget); err != nil || !reflect.DeepEqual(got, copied) {
		t.Fatalf("restart lost forked summaries: %+v %v", got, err)
	}
	if _, err := reopened.Commit(ctx, editRequest(readStory(t, reopened, fork.Epoch, fork.AdventureID), 1, "edit-compacted", "truncate")); err != nil {
		t.Fatal(err)
	}
	if got, err := reopened.ReadCompactions(ctx, forkTarget); err != nil || len(got.Summaries) != 0 {
		t.Fatalf("edited fork kept invalid summaries: %+v %v", got, err)
	}
	if got, err := reopened.ReadCompactions(ctx, target); err != nil || !reflect.DeepEqual(got, state) {
		t.Fatalf("fork edit affected source: %+v %v", got, err)
	}
}
