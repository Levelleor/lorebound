import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item } from '../../../src/lib/inventory.ts';
import { plainTextToDocument } from '../../../src/lib/story.ts';
import { interpretStoryItems, parseItemClaims } from '../../../src/lib/storyItems.ts';
import { turn } from '../support/story.ts';

test('Grounded item changes survive unsupported evidence and ambiguous references in the same reply', async () =>
{
  const candidate = turn(1);
  candidate.passages[0].body = plainTextToDocument('Ivo hands the compass to Mara. Mara picks up the Iron Key. Ivo hands it to Mara. I pick up the Red Marble.');
  candidate.passages[1].body = plainTextToDocument('Mara hands the key to Ivo.');
  const inventory = new Map<string, Item>([
    ['brass', { id: 'brass', name: 'Brass Compass', placement: { kind: 'unplaced' } }],
    ['silver', { id: 'silver', name: 'Silver Compass', placement: { kind: 'unplaced' } }]
  ]);
  const claims = JSON.stringify({ changes: [
    { line: 'a1', item: 'compass', holder: 'Mara' },
    { line: 'a2', item: 'Iron Key', holder: 'Mara' },
    { line: 'a2', item: 'Iron Key', holder: 'Ada' },
    { line: 'a3', item: 'it', holder: 'Mara' },
    { line: 'a4', item: 'Red Marble', holder: 'I' },
    { line: 'g1', item: 'the key', holder: 'Ivo' },
    { line: 'g1', item: 'Iron Key', holder: 'Mara' },
    { line: 'g2', item: 'Pearl Ring', holder: 'Mara' }
  ] });
  let id = 0;
  const events = await interpretStoryItems(async () => claims, [], candidate, inventory, () => `id-${++id}`, new AbortController().signal);
  assert.deepEqual(events.map(event => [event.type, event.order, event.source.origin, event.payload.itemId]), [
    ['item_named', 1, 'authored', 'id-1'], ['item_placed', 2, 'authored', 'id-1'], ['item_placed', 3, 'generated', 'id-1']
  ]);
  assert.deepEqual(events[0].payload, { itemId: 'id-1', name: 'Iron Key' });
  assert.notDeepEqual(events[1].payload, events[2].payload);
  assert.equal(inventory.size, 2, 'Interpretation must not mutate the accepted inventory');
});

test('A valid empty interpretation is distinct from invalid output', () =>
{
  assert.deepEqual(parseItemClaims('```json\n{"changes":[]}\n```'), []);
  assert.throws(() => parseItemClaims('{"changes":[{"source":"passage-id","item":"Key"}]}'), /invalid_item_interpretation/);
  assert.throws(() => parseItemClaims('{"events":[]}'), /invalid_item_interpretation/);
});
