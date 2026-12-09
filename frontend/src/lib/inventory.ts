import { exactKeys, isID, isObject } from './valueValidation.ts';

export type ItemPlacement = { kind: 'unknown' | 'unplaced' } | { kind: 'character' | 'location' | 'container'; id: string };
export interface Item
{
  id: string;
  name: string | null;
  placement: ItemPlacement;
}

export type InventoryEffect =
  | { type: 'item_named'; payload: { itemId: string; name: string } }
  | { type: 'item_placed'; payload: { itemId: string; placement: ItemPlacement } };

export function readInventoryEffect(type: unknown, payload: unknown): InventoryEffect | null
{
  if (!isObject(payload) || !isID(payload.itemId)) return null;
  const { itemId } = payload;
  if (type === 'item_named')
  {
    const { name } = payload;
    if (!exactKeys(payload, ['itemId', 'name']) || typeof name !== 'string' || !name.isWellFormed() || !/\P{White_Space}/u.test(name) || [...name].length > 160) return null;
    return { type, payload: { itemId, name } };
  }
  if (type !== 'item_placed' || !exactKeys(payload, ['itemId', 'placement']) || !isObject(payload.placement)) return null;
  const { kind, id } = payload.placement;
  if ((kind === 'unknown' || kind === 'unplaced') && exactKeys(payload.placement, ['kind']))
    return { type, payload: { itemId, placement: { kind } } };
  if ((kind === 'character' || kind === 'location' || kind === 'container') && isID(id) && exactKeys(payload.placement, ['kind', 'id']))
    return { type, payload: { itemId, placement: { kind, id } } };
  return null;
}

export function applyInventoryEffect(items: Map<string, Item>, effect: InventoryEffect): void
{
  const id = effect.payload.itemId;
  const current: Item = items.get(id) ?? { id, name: null, placement: { kind: 'unknown' } };
  const next = effect.type === 'item_named' ? { ...current, name: effect.payload.name } : { ...current, placement: effect.payload.placement };
  items.set(id, next);
}
