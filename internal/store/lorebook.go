package store

import (
	"context"
	"database/sql"
	json "encoding/json/v2"
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	loreInclude   = "include"
	loreAutomatic = "automatic"
	loreExclude   = "exclude"
)

type LoreEntry struct {
	ID          string   `json:"id"`
	Revision    int64    `json:"revision"`
	Kind        string   `json:"kind"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Activation  string   `json:"activation"`
	Triggers    []string `json:"triggers"`
}

type Lorebook struct {
	ReadRequest
	Entries []LoreEntry `json:"entries"`
}

type SaveLoreEntryRequest struct {
	ReadRequest
	Entry LoreEntry `json:"entry"`
}

func (r *SaveLoreEntryRequest) UnmarshalJSON(data []byte) error {
	var value struct {
		ReadRequest
		Entry struct {
			ID          string   `json:"id"`
			Revision    *int64   `json:"revision"`
			Kind        string   `json:"kind"`
			Title       string   `json:"title"`
			Description *string  `json:"description"`
			Activation  string   `json:"activation"`
			Triggers    []string `json:"triggers"`
		} `json:"entry"`
	}
	if err := json.Unmarshal(data, &value, json.RejectUnknownMembers(true)); err != nil {
		return ErrInvalidRequest
	}
	entry := value.Entry
	if entry.Revision == nil || entry.Description == nil || entry.Triggers == nil {
		return ErrInvalidRequest
	}
	*r = SaveLoreEntryRequest{value.ReadRequest, LoreEntry{entry.ID, *entry.Revision, entry.Kind, entry.Title, *entry.Description, entry.Activation, entry.Triggers}}
	return nil
}

func (entry LoreEntry) valid() bool {
	switch entry.Kind {
	case "character", "place", "faction", "species", "object", "ability", "other":
	default:
		return false
	}
	switch entry.Activation {
	case loreInclude, loreAutomatic, loreExclude:
	default:
		return false
	}
	if entry.Triggers == nil || len(entry.Triggers) > 32 || (entry.Activation == loreAutomatic && len(entry.Triggers) == 0) {
		return false
	}
	for _, trigger := range entry.Triggers {
		if strings.TrimSpace(trigger) == "" || strings.ContainsAny(trigger, "\r\n") ||
			!utf8.ValidString(trigger) || utf8.RuneCountInString(trigger) > 160 {
			return false
		}
	}
	return identifier.MatchString(entry.ID) && entry.Revision >= 0 && entry.Revision <= 9007199254740991 &&
		utf8.ValidString(entry.Title) && utf8.RuneCountInString(entry.Title) <= 160 &&
		strings.TrimSpace(entry.Title) != "" && !strings.ContainsAny(entry.Title, "\r\n") &&
		utf8.ValidString(entry.Description) && utf8.RuneCountInString(entry.Description) <= 4000
}

func (entry LoreEntry) sameContent(other LoreEntry) bool {
	return entry.Kind == other.Kind && entry.Title == other.Title && entry.Description == other.Description &&
		entry.Activation == other.Activation && slices.Equal(entry.Triggers, other.Triggers)
}

func addLorebook(tx *sql.Tx) error {
	_, err := tx.Exec(`CREATE TABLE lore_entries (
 adventure_id TEXT NOT NULL REFERENCES adventures(id) ON DELETE CASCADE,
 id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), kind TEXT NOT NULL,
 title TEXT NOT NULL, description TEXT NOT NULL, included INTEGER NOT NULL CHECK(included IN (0,1)),
 PRIMARY KEY(adventure_id,id));
 PRAGMA user_version=10;`)
	return err
}

func addLorebookActivation(tx *sql.Tx) error {
	_, err := tx.Exec(`ALTER TABLE lore_entries ADD COLUMN activation TEXT NOT NULL DEFAULT 'exclude'
 CHECK(activation IN ('include','automatic','exclude'));
 ALTER TABLE lore_entries ADD COLUMN triggers TEXT NOT NULL DEFAULT '[]';
 UPDATE lore_entries SET activation='include' WHERE included=1;
 ALTER TABLE lore_entries DROP COLUMN included;
 PRAGMA user_version=13;`)
	return err
}

const loreEntryColumns = `id,revision,kind,title,description,activation,triggers`

func scanLoreEntry(row interface{ Scan(...any) error }) (LoreEntry, error) {
	var entry LoreEntry
	var triggers string
	if err := row.Scan(&entry.ID, &entry.Revision, &entry.Kind, &entry.Title, &entry.Description, &entry.Activation, &triggers); err != nil {
		return entry, err
	}
	if err := json.Unmarshal([]byte(triggers), &entry.Triggers); err != nil || !entry.valid() || entry.Revision == 0 {
		return LoreEntry{}, ErrUnsupportedLibrary
	}
	return entry, nil
}

func lorebookTarget(ctx context.Context, tx *sql.Tx, req ReadRequest) error {
	if err := validateAdventureTarget(tx, req); err != nil {
		return err
	}
	var exists int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM adventures WHERE id=?`, req.AdventureID).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func (s *Store) ReadLorebook(ctx context.Context, req ReadRequest) (Lorebook, error) {
	result := Lorebook{ReadRequest: req, Entries: []LoreEntry{}}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	if err := lorebookTarget(ctx, tx, req); err != nil {
		return result, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT `+loreEntryColumns+` FROM lore_entries WHERE adventure_id=? ORDER BY rowid`, req.AdventureID)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		entry, err := scanLoreEntry(rows)
		if err != nil {
			return result, err
		}
		result.Entries = append(result.Entries, entry)
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	return result, tx.Commit()
}

func (s *Store) SaveLoreEntry(ctx context.Context, req SaveLoreEntryRequest) (LoreEntry, error) {
	entry := req.Entry
	if !entry.valid() || entry.Revision == 9007199254740991 {
		return LoreEntry{}, ErrInvalidRequest
	}
	triggers, err := json.Marshal(entry.Triggers)
	if err != nil {
		return LoreEntry{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return LoreEntry{}, err
	}
	defer tx.Rollback()
	if err := lorebookTarget(ctx, tx, req.ReadRequest); err != nil {
		return LoreEntry{}, err
	}
	current, err := scanLoreEntry(tx.QueryRowContext(ctx, `SELECT `+loreEntryColumns+` FROM lore_entries WHERE adventure_id=? AND id=?`, req.AdventureID, entry.ID))
	next := entry
	next.Revision++
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if entry.Revision != 0 {
			return LoreEntry{}, ErrStaleVersion
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO lore_entries (adventure_id,`+loreEntryColumns+`) VALUES (?,?,?,?,?,?,?,?)`,
			req.AdventureID, next.ID, next.Revision, next.Kind, next.Title, next.Description, next.Activation, string(triggers))
	case err != nil:
		return LoreEntry{}, err
	case (current.Revision == entry.Revision || current.Revision == next.Revision) && current.sameContent(entry):
		return current, tx.Commit()
	case current.Revision != entry.Revision:
		return LoreEntry{}, ErrStaleVersion
	default:
		_, err = tx.ExecContext(ctx, `UPDATE lore_entries SET revision=?,kind=?,title=?,description=?,activation=?,triggers=? WHERE adventure_id=? AND id=?`,
			next.Revision, next.Kind, next.Title, next.Description, next.Activation, string(triggers), req.AdventureID, next.ID)
	}
	if err != nil {
		return LoreEntry{}, err
	}
	return next, tx.Commit()
}
