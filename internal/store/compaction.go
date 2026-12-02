package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type CompactionSettings struct {
	Protected int     `json:"protected"`
	Chunk     int     `json:"chunk"`
	Retained  float64 `json:"retained"`
	Merge     int     `json:"merge"`
	Merged    float64 `json:"merged"`
}

func (s CompactionSettings) valid() bool {
	return s.Protected >= 0 && s.Protected <= 1000000 && s.Chunk >= 1 && s.Chunk <= 1000000 &&
		s.Merge >= 1 && s.Merge <= 1000000 && s.Retained > 0 && s.Retained < 1 && s.Merged > 0 && s.Merged < 1
}

type CompactionSpan struct {
	PassageID string `json:"passageId"`
	Start     int    `json:"start"`
	End       int    `json:"end"`
	Digest    string `json:"digest,omitempty"`
}

type Compaction struct {
	ID       string           `json:"id"`
	Level    int              `json:"level"`
	Text     string           `json:"text"`
	Sources  []CompactionSpan `json:"sources"`
	Children []string         `json:"children"`
}

type CompactionState struct {
	Version   int64        `json:"version"`
	Revision  int64        `json:"revision"`
	Idle      bool         `json:"idle"`
	Running   bool         `json:"running"`
	Summaries []Compaction `json:"summaries"`
}

type CompactionPolicy struct {
	ReadRequest
	Idle bool `json:"idle"`
}

type CompactionJob struct {
	ReadRequest
	ID             string `json:"id"`
	Version        int64  `json:"version"`
	PolicyRevision int64  `json:"policyRevision"`
	ModelRevision  int64  `json:"modelRevision"`
	Idle           bool   `json:"idle"`
}

type FinishCompactionRequest struct {
	CompactionJob
	Summary *Compaction `json:"summary"`
}

var errCompactionBusy = errors.New("compaction_busy")

func addCompactions(tx *sql.Tx) error {
	_, err := tx.Exec(`
 ALTER TABLE model_profiles ADD COLUMN compaction TEXT;
 CREATE TABLE compaction_policy (
  adventure_id TEXT PRIMARY KEY REFERENCES adventures(id) ON DELETE CASCADE,
  idle INTEGER NOT NULL, revision INTEGER NOT NULL);
 CREATE TABLE compactions (
  adventure_id TEXT NOT NULL REFERENCES adventures(id) ON DELETE CASCADE,
  id TEXT NOT NULL, summary TEXT NOT NULL, PRIMARY KEY(adventure_id,id));
 CREATE TABLE compaction_jobs (
  adventure_id TEXT PRIMARY KEY REFERENCES adventures(id) ON DELETE CASCADE,
  id TEXT NOT NULL, expires INTEGER NOT NULL);
 PRAGMA user_version=14;`)
	return err
}

func readCompactionState(ctx context.Context, tx *sql.Tx, adventureID string) (CompactionState, error) {
	var state CompactionState
	state.Summaries = []Compaction{}
	err := tx.QueryRowContext(ctx, `SELECT a.version,COALESCE(p.idle,0),COALESCE(p.revision,0),
 EXISTS (SELECT 1 FROM compaction_jobs j WHERE j.adventure_id=a.id AND j.expires>?)
 FROM adventures a LEFT JOIN compaction_policy p ON p.adventure_id=a.id WHERE a.id=?`,
		time.Now().Unix(), adventureID).Scan(&state.Version, &state.Idle, &state.Revision, &state.Running)
	if errors.Is(err, sql.ErrNoRows) {
		return state, ErrNotFound
	}
	if err != nil {
		return state, err
	}
	state.Summaries, err = readCompactions(ctx, tx, adventureID)
	return state, err
}

func readCompactions(ctx context.Context, tx *sql.Tx, adventureID string) ([]Compaction, error) {
	rows, err := tx.QueryContext(ctx, `SELECT summary FROM compactions WHERE adventure_id=? ORDER BY rowid`, adventureID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	summaries := []Compaction{}
	for rows.Next() {
		var raw string
		var summary Compaction
		if err = rows.Scan(&raw); err != nil {
			return nil, err
		}
		if err = json.Unmarshal([]byte(raw), &summary); err != nil {
			return nil, err
		}
		summaries = append(summaries, summary)
	}
	return summaries, rows.Err()
}

func (s *Store) ReadCompactions(ctx context.Context, req ReadRequest) (CompactionState, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return CompactionState{}, err
	}
	defer tx.Rollback()
	if err = validateAdventureTarget(tx, req); err != nil {
		return CompactionState{}, err
	}
	state, err := readCompactionState(ctx, tx, req.AdventureID)
	if err != nil {
		return state, err
	}
	return state, tx.Commit()
}

func (s *Store) SaveCompactionPolicy(ctx context.Context, req CompactionPolicy) (CompactionState, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CompactionState{}, err
	}
	defer tx.Rollback()
	if err = validateAdventureTarget(tx, req.ReadRequest); err != nil {
		return CompactionState{}, err
	}
	state, err := readCompactionState(ctx, tx, req.AdventureID)
	if err != nil {
		return state, err
	}
	if req.Idle != state.Idle {
		_, err = tx.ExecContext(ctx, `INSERT INTO compaction_policy (adventure_id,idle,revision) VALUES(?,?,1)
 ON CONFLICT(adventure_id) DO UPDATE SET idle=excluded.idle,revision=revision+1`, req.AdventureID, req.Idle)
		if err != nil {
			return state, err
		}
		state.Idle = req.Idle
		state.Revision++
	}
	return state, tx.Commit()
}

func validateCompactionJob(ctx context.Context, tx *sql.Tx, job CompactionJob) error {
	var version, policy, model int64
	var idle bool
	if err := tx.QueryRowContext(ctx, `SELECT a.version,COALESCE(p.revision,0),COALESCE(p.idle,0),m.revision
 FROM adventures a LEFT JOIN compaction_policy p ON p.adventure_id=a.id CROSS JOIN model_settings m WHERE a.id=?`,
		job.AdventureID).Scan(&version, &policy, &idle, &model); err != nil {
		return err
	}
	if version != job.Version || policy != job.PolicyRevision || model != job.ModelRevision || (job.Idle && !idle) {
		return ErrStaleVersion
	}
	return nil
}

func (s *Store) BeginCompaction(ctx context.Context, job CompactionJob) error {
	if !identifier.MatchString(job.ID) {
		return ErrInvalidRequest
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = validateAdventureTarget(tx, job.ReadRequest); err != nil {
		return err
	}
	if err = validateCompactionJob(ctx, tx, job); err != nil {
		return err
	}
	now := time.Now().Unix()
	result, err := tx.ExecContext(ctx, `INSERT INTO compaction_jobs VALUES(?,?,?)
 ON CONFLICT(adventure_id) DO UPDATE SET id=excluded.id,expires=excluded.expires WHERE expires<=?`,
		job.AdventureID, job.ID, now+360, now)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return errCompactionBusy
	}
	return tx.Commit()
}

func (s *Store) FinishCompaction(ctx context.Context, req FinishCompactionRequest) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = validateAdventureTarget(tx, req.ReadRequest); err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `DELETE FROM compaction_jobs WHERE adventure_id=? AND id=?`, req.AdventureID, req.ID)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if req.Summary == nil {
		return tx.Commit()
	}
	if count != 1 {
		return ErrStaleVersion
	}
	if err := validateCompactionJob(ctx, tx, req.CompactionJob); err != nil {
		return err
	}
	snapshot := Snapshot{}
	if err := readHistory(ctx, tx, req.AdventureID, &snapshot); err != nil {
		return err
	}
	if !validHistory(snapshot) {
		return ErrUnsupportedHistory
	}
	summary := req.Summary
	if summary.ID != req.ID || !utf8.ValidString(summary.Text) || strings.TrimSpace(summary.Text) == "" ||
		utf8.RuneCountInString(summary.Text) > 20000 || len(summary.Sources) == 0 || summary.Level < 1 || summary.Children == nil {
		return ErrInvalidRequest
	}
	sources, err := readCompactions(ctx, tx, req.AdventureID)
	if err != nil {
		return err
	}
	if !stampCompaction(summary, passagesIn(snapshot.Turns)) || !validCompactionChildren(*summary, sources) {
		return ErrInvalidRequest
	}
	if err := writeCompaction(ctx, tx, req.AdventureID, *summary); err != nil {
		return err
	}
	return tx.Commit()
}

func passagesIn(turns []Turn) []Passage {
	var passages []Passage
	for _, turn := range turns {
		passages = append(passages, turn.Passages...)
	}
	return passages
}

func passageDigest(text string) string {
	hash := sha256.Sum256([]byte(text))
	return hex.EncodeToString(hash[:])
}

func stampCompaction(summary *Compaction, passages []Passage) bool {
	if len(summary.Sources) == 0 {
		return false
	}
	first := slices.IndexFunc(passages, func(p Passage) bool { return p.ID == summary.Sources[0].PassageID })
	if first < 0 || first+len(summary.Sources) > len(passages) {
		return false
	}
	for index, span := range summary.Sources {
		passage := passages[first+index]
		text := documentText(passage.Body)
		length := utf8.RuneCountInString(text)
		if span.PassageID != passage.ID || span.Start < 0 || span.End <= span.Start || span.End > length ||
			(index > 0 && span.Start != 0) || (index < len(summary.Sources)-1 && span.End != length) {
			return false
		}
		digest := passageDigest(text)
		if span.Digest != "" && span.Digest != digest {
			return false
		}
		summary.Sources[index].Digest = digest
	}
	return true
}

func validCompactionChildren(summary Compaction, saved []Compaction) bool {
	if summary.Level == 1 {
		return len(summary.Children) == 0
	}
	if len(summary.Children) < 2 {
		return false
	}
	var spans []CompactionSpan
	for _, id := range summary.Children {
		index := slices.IndexFunc(saved, func(entry Compaction) bool { return entry.ID == id })
		if index < 0 || saved[index].Level != summary.Level-1 {
			return false
		}
		for _, span := range saved[index].Sources {
			if len(spans) > 0 && spans[len(spans)-1].PassageID == span.PassageID && spans[len(spans)-1].End == span.Start {
				spans[len(spans)-1].End = span.End
			} else {
				spans = append(spans, span)
			}
		}
	}
	return reflect.DeepEqual(spans, summary.Sources)
}

func writeCompaction(ctx context.Context, tx *sql.Tx, adventureID string, summary Compaction) error {
	raw, err := json.Marshal(summary)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO compactions VALUES(?,?,?)`, adventureID, summary.ID, string(raw))
	return err
}

func retainCompactions(ctx context.Context, tx *sql.Tx, source, fork string, turns []Turn) error {
	saved, err := readCompactions(ctx, tx, source)
	if err != nil || len(saved) == 0 {
		return err
	}
	passages := passagesIn(turns)
	valid := []Compaction{}
	for _, summary := range saved {
		if stampCompaction(&summary, passages) && validCompactionChildren(summary, valid) {
			valid = append(valid, summary)
			if fork != "" {
				if err := writeCompaction(ctx, tx, fork, summary); err != nil {
					return err
				}
			}
		} else if fork == "" {
			if _, err := tx.ExecContext(ctx, `DELETE FROM compactions WHERE adventure_id=? AND id=?`, source, summary.ID); err != nil {
				return err
			}
		}
	}
	return nil
}
