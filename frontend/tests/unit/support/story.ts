import { plainTextToDocument, type Turn } from '../../../src/lib/story.ts';
import type { Snapshot } from '../../../src/lib/library.ts';

export function blank(): Snapshot
{
  return { schemaVersion: 4, epoch: 'epoch', adventure: { id: 'adventure', title: 'Story', version: 0 }, baseline: { schemaVersion: 1 }, turns: [] };
}

export function turn(order: number, suffix = String(order)): Turn
{
  return {
    schemaVersion: 1, id: `turn-${suffix}`, order,
    passages: [
      { id: `authored-${suffix}`, source: 'authored', body: plainTextToDocument(`A passage ${order}.\nA line.\n\nA paragraph.`) },
      { id: `generated-${suffix}`, source: 'generated', body: plainTextToDocument('A provisional response.') }
    ], events: []
  };
}
