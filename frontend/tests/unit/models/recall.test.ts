import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ContextLimits } from '../../../src/lib/contextLimits.ts';
import type { GenerationDetails } from '../../../src/lib/generationDiagnostics.ts';
import type { LoreEntry } from '../../../src/lib/lorebook.ts';
import { generateLocal, type ModelProfile } from '../../../src/lib/models.ts';

const floorboard = 'The innkeeper hid the Glass Compass beneath the loose floorboard.';
const query = 'I look for the glass-compass.';
const recent = 'The road ends at a bridge.';

const parts = [
  { start: 0, end: 560, text: 'Cold wind blew. '.repeat(35) },
  { start: 560, end: 560 + recent.length, text: recent }
];
const source = (order: number, text: string) => ({
  turnId: `t-${order}`, turnOrder: order, passageId: `p-${order}`, text
});
const limits: ContextLimits = { preset: 'custom', authorNotes: 300, history: 225, lorebook: 300, playerInput: 300 };
const lore: LoreEntry[] = [{ id: 'bridge', revision: 1, kind: 'place', title: 'Bridge', description: 'Stone bridge.', activation: 'include', triggers: [] }];
const input = { input: query, history: parts.map(part => part.text) };

test('Generation captures sent quotes and cancels a request after an awaited story check', async () =>
{
  const profile: ModelProfile = { id: 'local', kind: 'custom', name: 'Local model', model: 'fixture',
    timeoutMs: 1000, baseUrl: 'http://localhost:8000/v1', contextWindowTokens: 256, contextLimits: limits };
  const candidates = { protectedStart: 560, excerpts: [source(1, floorboard)] };
  const abort = new AbortController();
  let details: GenerationDetails | undefined;
  let sent: string[] = [];
  const mock: typeof fetch = async (_url, options) =>
  {
    sent = JSON.parse(String(options?.body)).messages.map((message: { content: string }) => message.content);
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'You find it.' }, finish_reason: 'stop' }] });
  };
  await generateLocal(profile, input, abort.signal, mock, undefined, value => { details = value; },
    undefined, undefined, lore, parts, undefined, { candidates, beforeDispatch: async () => {} });
  assert.ok(sent.some(text => text.includes(floorboard)));
  assert.deepEqual(details?.requests?.[0].excerpts, candidates.excerpts);
  await assert.rejects(generateLocal(profile, input, abort.signal, async () => assert.fail('Dispatched after Stop'),
    undefined, undefined, undefined, undefined, lore, parts, undefined, {
      candidates, beforeDispatch: async () => { abort.abort(); }
    }), /abort/i);
});
