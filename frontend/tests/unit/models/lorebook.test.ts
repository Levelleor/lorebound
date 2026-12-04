import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loreContext, type LoreEntry } from '../../../src/lib/lorebook.ts';
import { generateLocal, type ModelProfile } from '../../../src/lib/models.ts';
import type { GenerationDetails } from '../../../src/lib/generationDiagnostics.ts';

const first: LoreEntry = { id: 'internal-observatory-id', revision: 1, kind: 'place', title: 'Observatory', description: 'The shutters open at dusk.', activation: 'include', triggers: [] };
const excluded: LoreEntry = { ...first, id: 'internal-other-id', title: 'Secret Shoal', description: 'Unselected lore.', activation: 'exclude' };
const second: LoreEntry = { ...first, id: 'internal-bell-id', kind: 'object', title: 'Bell', description: 'One toll.' };
const profile: ModelProfile = { id: 'profile', name: 'Test connection', kind: 'custom', baseUrl: 'http://localhost:8081/v1', model: 'fixture', timeoutMs: 1000 };
const input = { input: 'I head up the steps.', history: ['The sun is setting.'] };

test('Generation sends saved selected lore in order and retains the exact dispatched text', async () =>
{
  const entries = [{ ...first }, excluded, second];
  const expected = loreContext(entries);
  const updates: GenerationDetails[] = [];
  await generateLocal(profile, input, new AbortController().signal, async (_url, options) =>
  {
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(Object.keys(body).sort(), ['messages', 'model', 'stream']);
    assert.ok(body.messages[0].content.endsWith(`\n\n${expected.text}`));
    assert.ok(body.messages[0].content.indexOf('Keep the pace steady.') < body.messages[0].content.indexOf('Lorebook ('));
    assert.match(body.messages[1].content, /Accepted story so far:/);
    assert.equal(body.messages[2].content, input.input);
    assert.doesNotMatch(JSON.stringify(body), /Secret Shoal|Unselected lore|internal-/);
    entries[0].description = 'A later edit.';
    return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'The door creaks open.' } }] });
  }, undefined, details => updates.push(details), undefined, { global: '', adventure: 'Keep the pace steady.' }, entries);
  assert.match(expected.text, /\[Place\] Observatory\nThe shutters open at dusk\.\n\n\[Object\] Bell\nOne toll\./);
  assert.deepEqual(updates.map(update => update.lorebook), [expected, expected]);
});
