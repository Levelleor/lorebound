import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InventoryEffect } from '../../../src/lib/inventory.ts';
import type { CommitRequest } from '../../../src/lib/library.ts';
import { SessionSaveRecovery } from '../../../src/lib/saveRecovery.ts';
import { reconstruct, type StoryEvent, type Turn } from '../../../src/lib/story.ts';
import { blank, turn } from '../support/story.ts';

function eventFor(sourceTurn: Turn, position: number, order: number, effect: InventoryEffect): StoryEvent
{
  const passage = sourceTurn.passages[position];
  return {
    schemaVersion: 1, id: `effect-${order}`, order, domainOwner: 'core.inventory',
    source: { turnId: sourceTurn.id, passageId: passage.id, origin: passage.source }, ...effect
  };
}

test('Story inventory replay updates one item and supports sparse identities and distinct placement states', () =>
{
  const first = turn(1);
  const second = turn(2);
  const third = turn(3);
  first.events = [
    eventFor(first, 0, 1, { type: 'item_named', payload: { itemId: 'key', name: 'Brass key' } }),
    eventFor(first, 1, 2, { type: 'item_placed', payload: { itemId: 'key', placement: { kind: 'character', id: 'mara' } } })
  ];
  second.events = [
    eventFor(second, 1, 4, { type: 'item_placed', payload: { itemId: 'key', placement: { kind: 'container', id: 'chest' } } }),
    eventFor(second, 1, 5, { type: 'item_placed', payload: { itemId: 'ring', placement: { kind: 'location', id: 'tower' } } })
  ];
  third.events = [
    eventFor(third, 0, 6, { type: 'item_placed', payload: { itemId: 'key', placement: { kind: 'unknown' } } }),
    eventFor(third, 0, 7, { type: 'item_placed', payload: { itemId: 'ring', placement: { kind: 'unplaced' } } })
  ];
  const start = blank();
  const snapshot = { ...start, adventure: { ...start.adventure, version: 3 }, turns: [first, second, third] };
  assert.deepEqual(reconstruct({ ...snapshot, turns: [first] }).inventory?.get('key'),
    { id: 'key', name: 'Brass key', placement: { kind: 'character', id: 'mara' } });
  const prefix = reconstruct({ ...snapshot, turns: [first, second] });
  assert.deepEqual([...prefix.inventory!.values()], [
    { id: 'key', name: 'Brass key', placement: { kind: 'container', id: 'chest' } },
    { id: 'ring', name: null, placement: { kind: 'location', id: 'tower' } }
  ]);
  assert.deepEqual([...reconstruct(snapshot).inventory!.values()], [
    { id: 'key', name: 'Brass key', placement: { kind: 'unknown' } },
    { id: 'ring', name: null, placement: { kind: 'unplaced' } }
  ]);
  assert.deepEqual(reconstruct(structuredClone(snapshot)), reconstruct(snapshot));
});

test('An unreadable effect withholds the entire inventory projection while keeping prose readable', () =>
{
  const start = blank();
  const first = turn(1);
  const second = turn(2);
  const placed = eventFor(first, 0, 1, { type: 'item_placed', payload: { itemId: 'key', placement: { kind: 'character', id: 'mara' } } });
  first.events = [placed];
  const valid = eventFor(second, 1, 2, { type: 'item_named', payload: { itemId: 'key', name: 'Brass key' } });
  const snapshot = { ...start, adventure: { ...start.adventure, version: 2 }, turns: [first, second] };
  for (const invalid of [
    null,
    { ...valid, schemaVersion: 2 },
    { ...valid, source: { ...valid.source, origin: 'authored' } },
    { ...valid, source: { ...valid.source, turnId: first.id } },
    { ...valid, order: placed.order },
    { ...valid, id: placed.id },
    { ...valid, payload: { itemId: 'key', name: '\u0085' } },
    { ...valid, type: 'item_placed', payload: { itemId: 'key', placement: { kind: 'unknown', id: null } } }
  ])
  {
    second.events = [invalid];
    const projection = reconstruct(snapshot);
    assert.equal(projection.blocked, true);
    assert.equal(projection.inventory, null);
    assert.match(projection.error, /turn 2/);
    assert.deepEqual(projection.passages, [...first.passages, ...second.passages]);
  }
});

test('A confirmed save journal recovers the exact item effects of the original turn', () =>
{
  const storage = new Map<string, string>();
  const journal = () => new SessionSaveRecovery(() => ({
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
    removeItem: key => { storage.delete(key); }
  }));
  const accepted = turn(2);
  const effect = eventFor(accepted, 1, 7, { type: 'item_named', payload: { itemId: 'key', name: 'Brass key' } });
  accepted.events = [effect];
  const request: CommitRequest = {
    schemaVersion: 4, epoch: 'epoch', adventureId: 'story', expectedVersion: 3, operationId: 'append',
    kind: 'append_story_turn', turn: accepted
  };
  journal().save(request);
  assert.deepEqual(journal().load('story'), request);
  journal().clear(request);
  assert.equal(journal().load('story'), null);
  accepted.events = [{ ...effect, source: { ...effect.source, passageId: 'other-passage' } }];
  assert.throws(() => journal().save(request), /invalid_save_recovery/);
});
