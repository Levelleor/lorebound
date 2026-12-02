import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isModelServer } from '../../src/lib/modelServers.ts';

test('DEV-004F: server metadata rejects inherited, array and unknown kinds', () =>
{
  for (const value of ['toString', '__proto__', ['lmstudio'], 'future-server', null])
    assert.equal(isModelServer(value), false);
});
