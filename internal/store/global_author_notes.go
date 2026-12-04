package store

import (
	"context"
	"database/sql"
	json "encoding/json/v2"
)

type GlobalAuthorNotesRequest struct {
	SchemaVersion int    `json:"schemaVersion"`
	Epoch         string `json:"epoch"`
}

type GlobalAuthorNotes struct {
	GlobalAuthorNotesRequest
	Notes string `json:"notes"`
}

type SaveGlobalAuthorNotesRequest GlobalAuthorNotes

func (r *SaveGlobalAuthorNotesRequest) UnmarshalJSON(data []byte) error {
	var value struct {
		GlobalAuthorNotesRequest
		Notes *string `json:"notes"`
	}
	if err := json.Unmarshal(data, &value, json.RejectUnknownMembers(true)); err != nil || value.Notes == nil {
		return ErrInvalidRequest
	}
	*r = SaveGlobalAuthorNotesRequest{GlobalAuthorNotesRequest: value.GlobalAuthorNotesRequest, Notes: *value.Notes}
	return nil
}

func addGlobalAuthorNotes(tx *sql.Tx) error {
	_, err := tx.Exec(`ALTER TABLE library_meta ADD COLUMN global_author_notes TEXT NOT NULL DEFAULT '';
 PRAGMA user_version=16;`)
	return err
}

func (s *Store) ReadGlobalAuthorNotes(ctx context.Context, req GlobalAuthorNotesRequest) (GlobalAuthorNotes, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return GlobalAuthorNotes{}, err
	}
	defer tx.Rollback()
	if err := validateLibraryTarget(tx, req.SchemaVersion, req.Epoch); err != nil {
		return GlobalAuthorNotes{}, err
	}
	result := GlobalAuthorNotes{GlobalAuthorNotesRequest: req}
	if err := tx.QueryRowContext(ctx, `SELECT global_author_notes FROM library_meta WHERE id=1`).Scan(&result.Notes); err != nil {
		return GlobalAuthorNotes{}, err
	}
	if !validAuthorNotes(result.Notes) {
		return GlobalAuthorNotes{}, ErrUnsupportedLibrary
	}
	return result, tx.Commit()
}

func (s *Store) SaveGlobalAuthorNotes(ctx context.Context, req SaveGlobalAuthorNotesRequest) (GlobalAuthorNotes, error) {
	if !validAuthorNotes(req.Notes) {
		return GlobalAuthorNotes{}, ErrInvalidRequest
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return GlobalAuthorNotes{}, err
	}
	defer tx.Rollback()
	if err := validateLibraryTarget(tx, req.SchemaVersion, req.Epoch); err != nil {
		return GlobalAuthorNotes{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE library_meta SET global_author_notes=? WHERE id=1`, req.Notes); err != nil {
		return GlobalAuthorNotes{}, err
	}
	return GlobalAuthorNotes(req), tx.Commit()
}
