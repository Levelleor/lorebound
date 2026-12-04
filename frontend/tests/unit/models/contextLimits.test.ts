import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ContextLimits } from '../../../src/lib/contextLimits.ts';
import type { LoreEntry } from '../../../src/lib/lorebook.ts';
import { generateLocal, type ModelProfile } from '../../../src/lib/models.ts';
import type { GenerationDetails } from '../../../src/lib/generationDiagnostics.ts';

const profile: ModelProfile = { id: 'local', name: 'Local', kind: 'custom', baseUrl: 'http://localhost:8080/v1', model: 'fixture', timeoutMs: 1000 };
const entry: LoreEntry = { id: 'short', revision: 1, kind: 'object', title: '🗝 Key', description: 'A small key.', activation: 'include', triggers: [] };
const limits: ContextLimits = { preset: 'custom', authorNotes: 0, history: 0, lorebook: 0, playerInput: 1 };

test('Generation rejects oversized author notes and player input before any provider dispatch', async () =>
{
  for (const [notes, playerInput, section] of [['🦉', 'x', 'author notes'], ['', '🗝🗝', 'player input']])
  {
    let details: GenerationDetails | undefined;
    await assert.rejects(generateLocal({ ...profile, contextLimits: limits }, { input: playerInput, history: [] },
      new AbortController().signal, async () => assert.fail('unexpected provider dispatch'), undefined,
      value => { details = value; }, undefined, { global: notes, adventure: notes }, [entry]), new RegExp(`The ${section} section has \\d+ characters and its limit is [01]`));
    assert.ok(details?.context?.blocked);
    assert.equal(details?.requests, undefined);
    assert.deepEqual(details?.authorNotes, { global: notes, adventure: notes });
  }
});
