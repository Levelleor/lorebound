package store

import (
	"context"
	"database/sql"
	"errors"
)

type StoryRecall struct {
	Version int64 `json:"version"`
	Enabled bool  `json:"enabled"`
}

type SaveStoryRecallRequest struct {
	ReadRequest
	Enabled *bool `json:"enabled"`
}

func addStoryRecall(tx *sql.Tx) error {
	_, err := tx.Exec(`ALTER TABLE compaction_policy ADD COLUMN recall INTEGER NOT NULL DEFAULT 0 CHECK(recall IN (0,1));
 PRAGMA user_version=15;`)
	return err
}

func readStoryRecall(ctx context.Context, tx *sql.Tx, req ReadRequest) (StoryRecall, error) {
	var state StoryRecall
	if err := validateAdventureTarget(tx, req); err != nil {
		return state, err
	}
	err := tx.QueryRowContext(ctx, `SELECT a.version,COALESCE(p.recall,0) FROM adventures a
 LEFT JOIN compaction_policy p ON p.adventure_id=a.id WHERE a.id=?`, req.AdventureID).Scan(&state.Version, &state.Enabled)
	if errors.Is(err, sql.ErrNoRows) {
		return state, ErrNotFound
	}
	return state, err
}

func (s *Store) ReadStoryRecall(ctx context.Context, req ReadRequest) (StoryRecall, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return StoryRecall{}, err
	}
	defer tx.Rollback()
	state, err := readStoryRecall(ctx, tx, req)
	if err != nil {
		return state, err
	}
	return state, tx.Commit()
}

func (s *Store) SaveStoryRecall(ctx context.Context, req SaveStoryRecallRequest) (StoryRecall, error) {
	if req.Enabled == nil {
		return StoryRecall{}, ErrInvalidRequest
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return StoryRecall{}, err
	}
	defer tx.Rollback()
	state, err := readStoryRecall(ctx, tx, req.ReadRequest)
	if err != nil {
		return state, err
	}
	if state.Enabled != *req.Enabled {
		_, err = tx.ExecContext(ctx, `INSERT INTO compaction_policy (adventure_id,idle,revision,recall) VALUES(?,0,0,?)
 ON CONFLICT(adventure_id) DO UPDATE SET recall=excluded.recall`, req.AdventureID, *req.Enabled)
		if err != nil {
			return state, err
		}
		state.Enabled = *req.Enabled
	}
	return state, tx.Commit()
}
