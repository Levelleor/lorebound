import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { browserFixture } from '../support/browser.mjs';
import { createAdventure } from '../support/library.mjs';

test('The extracted release saves an explicitly accepted Simulation turn and reopens it after restart', async t =>
{
  const cwd = process.env.LOREBOUND_PACKAGE_DIR;
  assert.ok(cwd, 'Set LOREBOUND_PACKAGE_DIR to the extracted release directory');
  const { base, newPage, verifyRestart } = await browserFixture(t, {
    hostOptions: { binary: join(cwd, 'lorebound'), cwd }
  });
  const page = await newPage();
  await createAdventure(page, base, 'The observatory');
  await page.getByRole('button', { name: 'Model settings' }).click();
  await page.getByRole('button', { name: 'Use Simulation · No AI', exact: true }).click();

  const passage = 'I open the observatory door and step inside.';
  await page.getByLabel('Story input').fill(passage);
  await page.getByRole('button', { name: 'Generate continuation', exact: true }).click();
  const accept = page.getByRole('button', { name: 'Accept turn', exact: true });
  await accept.waitFor();
  const acceptedTurn = page.locator('.accepted-turn');
  assert.equal(await acceptedTurn.count(), 0);
  await accept.click();
  await acceptedTurn.getByText(passage, { exact: true }).waitFor();
  await page.getByText('✓ Saved', { exact: true }).waitFor();
  await verifyRestart();
});
