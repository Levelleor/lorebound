import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateCompactionCost, flashOffPeak } from '../../src/lib/compactionCosts.ts';

test('Flash off-peak costs account for subsequent reuse in the break-even point', () =>
{
  const scenario = { chunk: 42000, changedSuffix: 30558, retained: .2, reuse: 1, futureRequests: 170 };
  assert.equal(estimateCompactionCost(scenario, flashOffPeak).breakEven, 170);
  assert.equal(estimateCompactionCost({ ...scenario, reuse: .95 }, flashOffPeak).breakEven, 49);
  assert.equal(estimateCompactionCost(scenario, { cached: 0, uncached: 0, output: 1 }).breakEven, null);
});
