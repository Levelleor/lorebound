import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConnections, readProfile, type ModelProfile } from '../../../src/lib/models.ts';
import type { ContextLimits } from '../../../src/lib/contextLimits.ts';

const profile: ModelProfile = { id: 'local', name: 'Local model', kind: 'llamacpp', baseUrl: 'http://127.0.0.1:8081/v1', model: 'chosen-model', timeoutMs: 1000 };

const limits: ContextLimits = { preset: 'custom', authorNotes: 0, history: 0, lorebook: 0, playerInput: 1 };

test('DEV-004A: fixed nonsecret settings reject unknown fields and invalid selections', () =>
{
  const settings = { schemaVersion: 4, epoch: 'epoch', revision: 1, mode: 'local', activeProfileId: 'local', profiles: [profile] };
  assert.deepEqual(readConnections(settings, 'epoch'), settings);
  for (const value of [{ ...settings, epoch: 'wrong' }, { ...settings, activeProfileId: 'missing' }, { ...settings, profiles: [profile, profile] }, { ...settings, profiles: [{ ...profile, apiKey: 'secret' }] }])
    assert.throws(() => readConnections(value, 'epoch'));
  for (const malformed of [['local'], ['simulation'], ['llamacpp'], ['custom'], {}, null])
  {
    assert.throws(() => readConnections({ ...settings, mode: malformed }, 'epoch'));
    assert.throws(() => readConnections({ ...settings, profiles: [{ ...profile, kind: malformed }] }, 'epoch'));
  }
});

test('Model profiles read prior shapes and reject malformed context settings', () =>
{
  assert.deepEqual(readProfile(profile), profile);
  assert.deepEqual(readProfile({ ...profile, contextLimits: limits }).contextLimits, limits);
  for (const contextLimits of [null, { ...limits, preset: 'global' }, { ...limits, history: .5 }, { ...limits, lorebook: -1 }, { ...limits, playerInput: 0 }])
    assert.throws(() => readProfile({ ...profile, contextLimits }), /context limits are invalid/);
});

test('Model profile context capacity and reply allowance are optional whole numbers', () =>
{
  const configured = { ...profile, contextWindowTokens: 12000, replyReserveTokens: 0 };
  assert.deepEqual(readProfile(configured), configured);
  for (const settings of [{ contextWindowTokens: null }, { contextWindowTokens: 0 }, { contextWindowTokens: 1.5 },
    { replyReserveTokens: -1 }, { contextWindowTokens: 10, replyReserveTokens: 11 }])
    assert.throws(() => readProfile({ ...profile, ...settings }), /whole tokens/);
});
