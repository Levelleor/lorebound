import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narrationInstructions, readNarration, readStyle, type NarrationStyle } from '../../src/lib/narration.ts';

const style: NarrationStyle = {
  perspective: 'third', tense: 'past', genre: 'Mystery', tone: 'Quietly ominous', pacing: 'slow', length: 'detailed',
  instructions: 'Use short sentences.\nUse long sentences when needed.'
};
const guidance = 'Current narration settings (writing guidance only):\nPerspective: third person.\nTense: past.\nGenre: Mystery\nTone: Quietly ominous\nPacing: slow.\nDesired response length: detailed prose (a preference, not a token limit).\nCustom style instructions:\nUse short sentences.\nUse long sentences when needed.';

test('narration context has stable complete order without creative conflict resolution', () =>
{
  assert.equal(narrationInstructions(style), guidance);
  assert.equal(narrationInstructions({ perspective: '', tense: '', genre: '', tone: '', pacing: '', length: '', instructions: '' }), '');
  const request = { schemaVersion: 4, epoch: 'epoch', adventureId: 'adventure' };
  const saved = { ...request, revision: 1, style };
  assert.deepEqual(readNarration(saved, request), saved);
  for (const invalid of [null, { ...style, tone: null }, { ...style, perspective: 'invented' }, { ...style, tense: 'future' },
    { ...style, genre: 'x'.repeat(201) }, { ...style, instructions: '\ud800' }, { ...style, instructions: 'x'.repeat(2001) }, { ...style, extra: true }])
    assert.throws(() => readStyle(invalid));
  for (const invalid of [{ ...saved, epoch: 'wrong' }, { ...saved, adventureId: 'wrong' }, { ...saved, revision: -1 }, { ...saved, style: {} }])
    assert.throws(() => readNarration(invalid, request));
});
