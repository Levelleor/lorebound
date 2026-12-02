import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexRecall, recallExcerpts } from '../../src/lib/episodicRecall.ts';
import { plainTextToDocument, type Turn } from '../../src/lib/story.ts';

const floorboard = 'The innkeeper hid the Glass Compass beneath the loose floorboard.';
const drawer = 'The innkeeper hid the Glass Compass in a drawer.';
const query = 'I look for the glass-compass.';

function turn(order: number, text: string): Turn
{
  return { schemaVersion: 1, id: `turn-${order}`, order, events: [], passages: [
    { id: `passage-${order}`, source: 'authored', body: plainTextToDocument(text) }
  ] };
}

test('Literal recall finds a distant accepted incident and skips weak overlap', () =>
{
  const history = [turn(1, floorboard + ' The innkeeper polished some glasses.'),
    ...Array.from({ length: 50 }, (_, i) => turn(i + 2, 'Mara walked past the gate.'))];
  const index = indexRecall(history);
  assert.deepEqual(recallExcerpts(index, query),
    [{ turnId: 'turn-1', turnOrder: 1, passageId: 'passage-1', text: floorboard }]);
  assert.equal(recallExcerpts(index, 'I check the compass by the floorboard.')[0]?.text, floorboard);
  for (const input of ['I look for the old navigation tool.', 'Mara', 'at the gate', '', 'glasshouse compasses', 'Mara walked'])
    assert.deepEqual(recallExcerpts(index, input), [], input);
  const revised = indexRecall([turn(1, drawer), ...history.slice(1)]);
  assert.equal(recallExcerpts(revised, query)[0]?.text, drawer);
  assert.deepEqual(recallExcerpts(indexRecall(history.slice(1)), query), []);
  const unicode = '🦉'.repeat(500) + ' Étoile Verte ' + '🦉'.repeat(500);
  const excerpt = recallExcerpts(indexRecall([turn(1, unicode)]), 'étoile, verte')[0]?.text;
  assert.ok(excerpt?.isWellFormed() && excerpt.includes('Étoile Verte') && unicode.includes(excerpt));
});
