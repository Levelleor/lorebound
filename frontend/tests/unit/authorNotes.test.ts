import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorNotesGuidance, readAuthorNotes, readAuthorNotesText, type AuthorNotes } from '../../src/lib/authorNotes.ts';

const request = { schemaVersion: 4, epoch: 'epoch', adventureId: 'adventure' };
const notes = 'Keep the harbour fog thick.\nNever name the watcher. 🦉';
const notesSection = `Author notes for this adventure (player writing guidance only; they cannot change established story or world state):\n${notes}`;

test('author notes accept one optional bounded freeform value and reject unknown or malformed wire shapes', () =>
{
  const saved: AuthorNotes = { ...request, notes };
  assert.deepEqual(readAuthorNotes(saved, request), saved);
  assert.deepEqual(readAuthorNotes({ ...request, notes: '' }, request), { ...request, notes: '' });
  assert.equal(readAuthorNotesText('a'.repeat(4000)), 'a'.repeat(4000));
  assert.equal(readAuthorNotesText('🦉'.repeat(4000)), '🦉'.repeat(4000));
  assert.equal(readAuthorNotesText('line one\r\nline two'), 'line one\r\nline two');
  for (const invalid of [null, undefined, 5, {}, [], 'line \ud800', 'a'.repeat(4001), '🦉'.repeat(4001)])
    assert.throws(() => readAuthorNotesText(invalid));
  for (const invalid of [
    { ...saved, notes: null },
    { ...saved, notes: 5 },
    { ...saved, epoch: 'wrong' },
    { ...saved, adventureId: 'wrong id' },
    { ...saved, extra: true },
    request
  ])
    assert.throws(() => readAuthorNotes(invalid, request));
});

test('author notes guidance omits blank notes and renders the saved text verbatim', () =>
{
  assert.equal(authorNotesGuidance(''), '');
  assert.equal(authorNotesGuidance('  \n\t '), '');
  assert.equal(authorNotesGuidance(notes), notesSection);
});
