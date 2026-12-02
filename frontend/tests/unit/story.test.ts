import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentToText, plainTextToDocument, readDocument, reconstruct } from '../../src/lib/story.ts';
import { readSnapshot, type Snapshot } from '../../src/lib/library.ts';
import { blank, turn } from './support/story.ts';

test('IDEA-0040/R02: structured prose roundtrips paragraphs, hard breaks, Unicode and literal HTML', () => {
  const text = '<script>alert("text only")</script>\nA line.\n\n\nA second paragraph. 🦉';
  const document = plainTextToDocument(text);
  assert.equal(documentToText(document), text);
  assert.equal(document.content[0].content[1].type, 'hard_break');
  assert.equal(documentToText(plainTextToDocument('a\r\nb\rc')), 'a\nb\nc');
  for (const invalid of ['', ' \n\n ', 'a'.repeat(20001), '\ud800', ...Array.from({ length: 1 }, () => 'a\n'.repeat(2001))]) assert.throws(() => plainTextToDocument(invalid), /invalid_passage_document/);
  assert.equal(documentToText(plainTextToDocument('🦉'.repeat(20000))).length, 40000);
  for (const invalid of [
    { schemaVersion: 4, type: 'doc', content: document.content },
    { ...document, html: '<b>hidden</b>' },
    { schemaVersion: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'raw\nline' }] }] },
    { schemaVersion: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'hard_break', text: 'hidden' }] }] }
  ]) assert.throws(() => readDocument(invalid));
});

test('IDEA-0039/R04 + IDEA-0040/R01: pure replay preserves distinct passage identity and total order', () => {
  const snapshot = { ...blank(), adventure: { ...blank().adventure, version: 2 }, turns: [turn(1), turn(2)] };
  const before = JSON.stringify(snapshot);
  const projection = reconstruct(readSnapshot(snapshot));
  assert.deepEqual(reconstruct(structuredClone(snapshot)), projection);
  assert.equal(projection.version, 2);
  assert.equal(projection.epoch, 'epoch');
  assert.equal(projection.passages.length, 4);
  assert.equal(JSON.stringify(snapshot), before, 'Replay never mutates source');
  assert.deepEqual(projection.passages.map(passage => passage.source), ['authored', 'generated', 'authored', 'generated']);
  for (const mutate of [
    (s: Snapshot) => { s.turns[1].id = s.turns[0].id; },
    (s: Snapshot) => { s.turns[1].order = 1; },
    (s: Snapshot) => { s.turns[1].passages[1].id = s.turns[0].passages[0].id; },
    (s: Snapshot) => { s.turns[1].passages[1].source = 'authored'; },
    (s: Snapshot) => { s.adventure.version = 1; }
  ]) { const invalid = structuredClone(snapshot); mutate(invalid); assert.throws(() => readSnapshot(invalid)); }
});

test('DEV-003G: replay supports authored-only turns and rejects empty, generated-only and malformed history', () =>
{
  const snapshot = { ...blank(), adventure: { ...blank().adventure, version: 2 }, turns: [turn(1), turn(2)] };
  snapshot.turns[1].passages.splice(1);
  assert.deepEqual(reconstruct(snapshot).passages, snapshot.turns.flatMap(turn => turn.passages));
  for (const passages of [[], [snapshot.turns[0].passages[1]], [...snapshot.turns[0].passages, snapshot.turns[0].passages[0]]])
  {
    const invalid = structuredClone(snapshot);
    invalid.turns[1].passages = passages;
    assert.throws(() => reconstruct(invalid));
  }
  const duplicate = structuredClone(snapshot);
  duplicate.turns[1].passages[0].id = duplicate.turns[0].passages[0].id;
  assert.throws(() => reconstruct(duplicate));
});
