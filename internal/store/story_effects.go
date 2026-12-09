package store

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	json "encoding/json/v2"
	"strings"
	"unicode/utf8"
)

func recordLatestStoryItems(ctx context.Context, tx *sql.Tx, req CommitRequest, snapshot Snapshot) error {
	if len(snapshot.Turns) == 0 {
		return ErrInvalidRequest
	}
	latest := &snapshot.Turns[len(snapshot.Turns)-1]
	if latest.ID != req.TurnID || len(latest.Events) != 0 {
		return ErrInvalidRequest
	}
	latest.Events = req.Events
	if validateHistory(snapshot) == nil {
		return ErrInvalidRequest
	}
	events, err := json.Marshal(req.Events)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE turns SET events=? WHERE adventure_id=? AND id=?`, string(events), req.AdventureID, req.TurnID)
	return err
}

const maxEventOrder = 1<<53 - 1

type storyEffect struct {
	SchemaVersion int    `json:"schemaVersion"`
	ID            string `json:"id"`
	Order         int64  `json:"order"`
	Source        struct {
		TurnID    string `json:"turnId"`
		PassageID string `json:"passageId"`
		Origin    string `json:"origin"`
	} `json:"source"`
	DomainOwner string         `json:"domainOwner"`
	Type        string         `json:"type"`
	Payload     jsontext.Value `json:"payload"`
}

func readStoryEffect(raw []byte) (storyEffect, bool) {
	var effect storyEffect
	if err := json.Unmarshal(raw, &effect, json.RejectUnknownMembers(true)); err != nil || effect.SchemaVersion != 1 ||
		!identifier.MatchString(effect.ID) || effect.Order < 1 || effect.Order > maxEventOrder || effect.DomainOwner != "core.inventory" {
		return effect, false
	}
	switch effect.Type {
	case "item_named":
		var payload struct {
			ItemID string `json:"itemId"`
			Name   string `json:"name"`
		}
		return effect, json.Unmarshal(effect.Payload, &payload, json.RejectUnknownMembers(true)) == nil &&
			identifier.MatchString(payload.ItemID) && strings.TrimSpace(payload.Name) != "" && utf8.RuneCountInString(payload.Name) <= 160
	case "item_placed":
		var payload struct {
			ItemID    string `json:"itemId"`
			Placement struct {
				Kind string         `json:"kind"`
				ID   jsontext.Value `json:"id"`
			} `json:"placement"`
		}
		if err := json.Unmarshal(effect.Payload, &payload, json.RejectUnknownMembers(true)); err != nil || !identifier.MatchString(payload.ItemID) {
			return effect, false
		}
		switch payload.Placement.Kind {
		case "unknown", "unplaced":
			return effect, payload.Placement.ID == nil
		case "character", "location", "container":
			var id string
			return effect, json.Unmarshal(payload.Placement.ID, &id) == nil && identifier.MatchString(id)
		}
	}
	return effect, false
}

type storyHistoryValidation struct {
	turnOrder         int64
	lastEventOrder    int64
	passageAndTurnIDs map[string]bool
	eventIDs          map[string]bool
}

func (history *storyHistoryValidation) addTurn(turn Turn) bool {
	if !validTurn(turn) || turn.Order != history.turnOrder+1 || history.passageAndTurnIDs[turn.ID] {
		return false
	}
	history.turnOrder = turn.Order
	history.passageAndTurnIDs[turn.ID] = true
	for _, passage := range turn.Passages {
		if history.passageAndTurnIDs[passage.ID] {
			return false
		}
		history.passageAndTurnIDs[passage.ID] = true
	}
	// Events follow passage order so truncating prose also truncates its event suffix.
	position := 0
	for _, raw := range turn.Events {
		effect, valid := readStoryEffect(raw)
		if !valid || effect.Order <= history.lastEventOrder || history.eventIDs[effect.ID] || effect.Source.TurnID != turn.ID {
			return false
		}
		for position < len(turn.Passages) && turn.Passages[position].ID != effect.Source.PassageID {
			position++
		}
		if position == len(turn.Passages) || turn.Passages[position].Source != effect.Source.Origin {
			return false
		}
		history.lastEventOrder = effect.Order
		history.eventIDs[effect.ID] = true
	}
	return true
}
