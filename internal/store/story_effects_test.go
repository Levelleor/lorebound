package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func inventoryEffect(turn Turn, position int, order int, effectType, payload string) json.RawMessage {
	passage := turn.Passages[position]
	return json.RawMessage(fmt.Sprintf(`{"schemaVersion":1,"id":"effect-%d","order":%d,"source":{"turnId":%q,"passageId":%q,"origin":%q},"domainOwner":"core.inventory","type":%q,"payload":%s}`,
		order, order, turn.ID, passage.ID, passage.Source, effectType, payload))
}

func TestStoryInventoryEffectsFollowAtomicHistoryBoundaries(t *testing.T) {
	ctx := context.Background()
	s, path, library := createStory(t)
	first := storyRequest(library.Epoch, "story", 0, "first")
	first.Turn.Events = []json.RawMessage{
		inventoryEffect(first.Turn, 0, 1, "item_named", `{"itemId":"key","name":"Brass key"}`),
		inventoryEffect(first.Turn, 0, 2, "item_placed", `{"itemId":"key","placement":{"kind":"character","id":"mara"}}`),
		inventoryEffect(first.Turn, 1, 3, "item_placed", `{"itemId":"key","placement":{"kind":"container","id":"chest"}}`),
	}
	second := storyRequest(library.Epoch, "story", 1, "second")
	second.Turn.Events = []json.RawMessage{
		inventoryEffect(second.Turn, 1, 4, "item_placed", `{"itemId":"key","placement":{"kind":"location","id":"tower"}}`),
	}
	if _, err := s.commit(ctx, first, true); err == nil {
		t.Fatal("injected failure did not roll back")
	}
	if got := readStory(t, s, library.Epoch, "story"); got.Adventure.Version != 0 || len(got.Turns) != 0 {
		t.Fatalf("failed commit saved prose or effects: %+v", got)
	}
	receipt, err := s.Commit(ctx, first)
	if err != nil || receipt.Replayed {
		t.Fatalf("save first turn: %+v %v", receipt, err)
	}
	if _, err = s.Commit(ctx, second); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	saved := readStory(t, s, library.Epoch, "story")
	if !reflect.DeepEqual(saved.Turns, []Turn{first.Turn, second.Turn}) {
		t.Fatalf("reopen changed turns: %+v", saved.Turns)
	}
	receipt.Replayed = true
	if got, err := s.Commit(ctx, first); err != nil || got != receipt {
		t.Fatalf("recover original receipt: %+v %v", got, err)
	}
	fork := ForkRequest{SchemaVersion: SchemaVersion, Epoch: library.Epoch, OperationID: "fork-copy", SourceAdventureID: "story",
		ExpectedVersion: 2, TurnID: first.Turn.ID, AdventureID: "fork", Title: "A separate future"}
	if _, err = s.Fork(ctx, fork); err != nil {
		t.Fatal(err)
	}
	undo := CommitRequest{SchemaVersion: SchemaVersion, Epoch: library.Epoch, AdventureID: "story", OperationID: "undo-second", ExpectedVersion: 2, Kind: "undo_story_turn", TurnID: second.Turn.ID}
	if _, err = s.Commit(ctx, undo); err != nil {
		t.Fatal(err)
	}
	if got := readStory(t, s, library.Epoch, "story"); !reflect.DeepEqual(got.Turns, []Turn{first.Turn}) {
		t.Fatalf("Undo changed the surviving effects: %+v", got.Turns)
	}
	body := document("A revised first passage.")
	edit := CommitRequest{SchemaVersion: SchemaVersion, Epoch: library.Epoch, AdventureID: "story", OperationID: "keep-edit", ExpectedVersion: 3,
		Kind: "edit_authored_passage", TurnID: first.Turn.ID, PassageID: first.Turn.Passages[0].ID, Body: &body, Later: "keep"}
	if _, err = s.Commit(ctx, edit); err != nil {
		t.Fatal(err)
	}
	if got := readStory(t, s, library.Epoch, "story"); !reflect.DeepEqual(got.Turns[0].Events, first.Turn.Events) {
		t.Fatalf("Keep Later Turns changed accepted effects: %+v", got.Turns[0].Events)
	}
	edit.OperationID, edit.ExpectedVersion, edit.Later = "truncate-edit", 4, "truncate"
	if _, err = s.Commit(ctx, edit); err != nil {
		t.Fatal(err)
	}
	got := readStory(t, s, library.Epoch, "story")
	if len(got.Turns[0].Passages) != 1 || !reflect.DeepEqual(got.Turns[0].Events, first.Turn.Events[:2]) {
		t.Fatalf("truncate did not remove only the generated passage and its effect: %+v", got.Turns)
	}
	if copied := readStory(t, s, library.Epoch, "fork"); !reflect.DeepEqual(copied.Turns, []Turn{first.Turn}) {
		t.Fatalf("source edits affected fork: %+v", copied.Turns)
	}
}

func TestStoryInventoryEffectValidationDoesNotWritePartialTurns(t *testing.T) {
	s, _, library := createStory(t)
	ctx := context.Background()
	req := storyRequest(library.Epoch, "story", 0, "first")
	valid := inventoryEffect(req.Turn, 0, 1, "item_placed", `{"itemId":"key","placement":{"kind":"unplaced"}}`)
	generated := inventoryEffect(req.Turn, 1, 2, "item_named", `{"itemId":"key","name":"Key"}`)
	bad := func(old, new string) json.RawMessage {
		return json.RawMessage(strings.Replace(string(valid), old, new, 1))
	}
	for _, test := range []struct {
		name   string
		events []json.RawMessage
	}{
		{"unsupported version", []json.RawMessage{bad(`"schemaVersion":1`, `"schemaVersion":2`)}},
		{"wrong origin", []json.RawMessage{bad(`"origin":"authored"`, `"origin":"generated"`)}},
		{"unknown passage", []json.RawMessage{bad(`"passageId":"authored-first"`, `"passageId":"missing"`)}},
		{"explicit null ID", []json.RawMessage{bad(`"kind":"unplaced"`, `"kind":"unplaced","id":null`)}},
		{"missing holder ID", []json.RawMessage{bad(`"kind":"unplaced"`, `"kind":"character"`)}},
		{"duplicate event ID", []json.RawMessage{valid, json.RawMessage(strings.Replace(string(generated), "effect-2", "effect-1", 1))}},
		{"duplicate event key", []json.RawMessage{bad(`"order":1`, `"order":2,"order":1`)}},
		{"source order reversed", []json.RawMessage{generated, bad(`"order":1`, `"order":3`)}},
		{"event order reversed", []json.RawMessage{generated, inventoryEffect(req.Turn, 1, 1, "item_named", `{"itemId":"key","name":"Key"}`)}},
	} {
		t.Run(test.name, func(t *testing.T) {
			req.Turn.Events = test.events
			if _, err := s.Commit(ctx, req); !errors.Is(err, ErrInvalidRequest) {
				t.Fatalf("invalid effect accepted: %v", err)
			}
			if got := readStory(t, s, library.Epoch, "story"); got.Adventure.Version != 0 || len(got.Turns) != 0 {
				t.Fatal("invalid effect partially wrote the turn")
			}
		})
	}
	req.Turn.Events = []json.RawMessage{valid}
	if _, err := s.Commit(ctx, req); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE turns SET events=? WHERE adventure_id='story'`, "["+string(bad(`"order":1`, `"order":2,"order":1`))+"]"); err != nil {
		t.Fatal(err)
	}
	got := readStory(t, s, library.Epoch, "story")
	if !reflect.DeepEqual(got.Turns[0].Passages, req.Turn.Passages) || !reflect.DeepEqual(got.Turns[0].Events, []json.RawMessage{nil}) {
		t.Fatalf("read lost prose or exposed a malformed event: %+v", got.Turns)
	}
	if _, err := s.Commit(ctx, storyRequest(library.Epoch, "story", 1, "later")); !errors.Is(err, ErrUnsupportedHistory) {
		t.Fatalf("write against malformed history: %v", err)
	}
}

func TestRecordLatestStoryItemsFencesAndRecoversTheOriginalTurn(t *testing.T) {
	ctx := context.Background()
	s, _, library := createStory(t)
	first := storyRequest(library.Epoch, "story", 0, "first")
	second := storyRequest(library.Epoch, "story", 1, "second")
	for _, req := range []CommitRequest{first, second} {
		if _, err := s.Commit(ctx, req); err != nil {
			t.Fatal(err)
		}
	}
	before := readStory(t, s, library.Epoch, "story")
	req := CommitRequest{SchemaVersion: SchemaVersion, Epoch: library.Epoch, AdventureID: "story", OperationID: "retry-items",
		ExpectedVersion: 2, Kind: "record_latest_story_items", TurnID: first.Turn.ID,
		Events: []json.RawMessage{inventoryEffect(first.Turn, 0, 1, "item_named", `{"itemId":"key","name":"Brass key"}`)}}
	if _, err := s.Commit(ctx, req); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("an older turn could be targeted: %v", err)
	}
	req.TurnID = second.Turn.ID
	if _, err := s.Commit(ctx, req); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("an event with the wrong provenance was accepted: %v", err)
	}
	req.Events = []json.RawMessage{inventoryEffect(second.Turn, 1, 1, "item_placed", `{"itemId":"key","placement":{"kind":"character","id":"mara"}}`)}
	req.ExpectedVersion = 1
	if _, err := s.Commit(ctx, req); !errors.Is(err, ErrStaleVersion) {
		t.Fatalf("a stale version was accepted: %v", err)
	}
	req.ExpectedVersion = 2
	if _, err := s.commit(ctx, req, true); err == nil {
		t.Fatal("the injected failure did not abort the transaction")
	}
	if got := readStory(t, s, library.Epoch, "story"); !reflect.DeepEqual(got, before) {
		t.Fatalf("a failed request changed the saved story: %+v", got)
	}
	receipt, err := s.Commit(ctx, req)
	if err != nil || receipt.Replayed || receipt.TurnID != second.Turn.ID || receipt.Version != 3 {
		t.Fatalf("the retry was not recorded: %+v %v", receipt, err)
	}
	receipt.Replayed = true
	if recovered, err := s.Commit(ctx, req); err != nil || recovered != receipt {
		t.Fatalf("replaying the retry did not return its receipt: %+v %v", recovered, err)
	}
	req.ExpectedVersion, req.OperationID = 3, "duplicate-retry"
	if _, err := s.Commit(ctx, req); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("a replacement for existing effects was accepted: %v", err)
	}
	var raw string
	if err := s.db.QueryRow(`SELECT events FROM turns WHERE adventure_id='story' AND id=?`, second.Turn.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if expected := "[" + string(req.Events[0]) + "]"; raw != expected {
		t.Fatalf("stored data should contain only typed events: %s", raw)
	}
	before.Adventure.Version = 3
	before.Turns[1].Events = req.Events
	if got := readStory(t, s, library.Epoch, "story"); !reflect.DeepEqual(got, before) {
		t.Fatalf("recording item effects changed the rest of the turn: %+v", got)
	}
}
