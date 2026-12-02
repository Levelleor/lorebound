import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loreContext, readLorebook, type LoreEntry } from '../../src/lib/lorebook.ts';
import { estimatePromptTokens } from '../../src/lib/contextLimits.ts';

const request = { schemaVersion: 4, epoch: 'epoch', adventureId: 'adventure' };
const first: LoreEntry = { id: 'internal-observatory-id', revision: 1, kind: 'place', title: 'Observatory', description: 'The shutters open at dusk.', activation: 'include', triggers: [] };
const excluded: LoreEntry = { ...first, id: 'internal-other-id', title: 'Secret Shoal', description: 'Unselected lore.', activation: 'exclude' };
const second: LoreEntry = { ...first, id: 'internal-bell-id', kind: 'object', title: 'Bell', description: 'One toll.' };

test('Lorebook reads validate scope, identity and contents before generation', () =>
{
  assert.deepEqual(loreContext([excluded]), { entries: [], text: '' });
  assert.deepEqual(readLorebook({ ...request, entries: [] }, request).entries, []);
  for (const invalid of [
    { ...request, epoch: 'stale', entries: [] },
    { ...request, entries: [first, first] },
    { ...request, entries: [{ ...first, kind: 'constructor' }] },
    { ...request, entries: [{ ...first, revision: 0 }] },
    { ...request, entries: [{ ...first, description: '\ud800' }] },
    { ...request, entries: [{ ...first, activation: 'unknown' }] },
    { ...request, entries: [{ ...first, activation: 'automatic' }] },
    { ...request, entries: [{ ...first, triggers: null }] },
    { ...request, entries: [{ ...first, triggers: ['\ud800'] }] }
  ]) assert.throws(() => readLorebook(invalid, request), /unsupported_lorebook/);
});

test('Automatic lore matches only literal whole words and phrases in player input and the latest accepted passage', () =>
{
  const automatic: LoreEntry = { ...second, activation: 'automatic', triggers: ['Old Bell', 'C++', 'Café'] };
  const entry = (trigger: string): LoreEntry => ({ ...automatic, id: trigger, title: trigger, triggers: [trigger] });
  const context = loreContext([automatic, entry('ash'), entry('sigil'), { ...excluded, triggers: ['old bell'] }, first],
    1000, undefined, 'The Old\tBELL! C++? Ashore ash_bell', 'Cafe\u0301.');
  assert.deepEqual(context.entries.map(({ title, result, matches }) => ({ title, result, matches })), [
    { title: 'Observatory', result: 'included', matches: [] },
    { title: 'Bell', result: 'included', matches: [
      { trigger: 'Old Bell', source: 'input' }, { trigger: 'C++', source: 'input' }, { trigger: 'Café', source: 'passage' }
    ] },
    { title: 'Secret Shoal', result: 'excluded', matches: [{ trigger: 'old bell', source: 'input' }] }
  ]);
  assert.doesNotMatch(context.text, /Old Bell|C\+\+|Café|Secret Shoal/);

  const unmatched = loreContext([automatic, entry('dusk')], undefined, undefined, 'bell');
  assert.deepEqual(unmatched.entries, [], 'The entry title is not an implicit alias');
  assert.deepEqual(loreContext([first, entry('dusk')]).entries.map(entry => entry.title), ['Observatory'], 'Lore descriptions cannot trigger other entries');
});

test('Manual includes spend the lore budget before automatic matches, with later whole entries still eligible', () =>
{
  const large: LoreEntry = { ...first, id: 'large', title: 'Large', activation: 'automatic', triggers: ['bell'], description: 'x'.repeat(500) };
  const small: LoreEntry = { ...second, activation: 'automatic', triggers: ['bell'] };
  const fit = loreContext([first, small], undefined, undefined, 'bell');
  const limit = [...fit.text].length + 2;
  const budgeted = loreContext([large, small, first], limit, undefined, 'bell');
  assert.equal(budgeted.text, fit.text);
  assert.deepEqual(budgeted.entries.map(entry => [entry.title, entry.result]), [
    ['Observatory', 'included'], ['Large', 'characters'], ['Bell', 'included']
  ]);
  const onlyManual = loreContext([large, small, first], undefined, estimatePromptTokens(loreContext([first]).text + '\n\n'), 'bell');
  assert.deepEqual(onlyManual.entries.map(entry => [entry.title, entry.result]), [
    ['Observatory', 'included'], ['Large', 'tokens'], ['Bell', 'tokens']
  ]);
});
