import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, firefox } from 'playwright';
import { expectLongDraftToScrollInPlace, expectProposalActionsToFitLongDraft } from './draft-layout.mjs';
import { narrationControls, openNarration } from './fixtures.mjs';
import { expectRestoredDraftToFitBundledFonts } from './fonts.mjs';
import { expectShelfToFitStoryLayout } from './shelf-layout.mjs';

for (const [browserType, prefix] of [[firefox, 'narration'], [chromium, 'narration-chromium']])
{
  test(`${browserType.name()} keeps narration and long drafts in a fixed composer`, async t =>
  {
    const { page, artifacts, read, settings, requests, verifyRestart } = await openNarration(t, browserType);
    const controls = narrationControls(page);
    const { openStyle, fillStyle, save, storyView } = controls;
    const capture = name => page.screenshot({ path: join(artifacts, `${prefix}-${name}.png`) });
    const before = await read();

    await expectRestoredDraftToFitBundledFonts(page);
    await expectShelfToFitStoryLayout(page, controls, capture);
    await expectLongDraftToScrollInPlace(page, controls, capture);

    await page.setViewportSize({ width: 1440, height: 900 });
    await openStyle();
    await fillStyle();
    await page.getByLabel('Story input', { exact: true }).press('Control+Enter');
    assert.equal(requests.length, 0, 'Unsaved shelf edits cannot silently generate with older settings');
    assert.equal(await page.getByRole('button', { name: 'Generate continuation', exact: true }).isDisabled(), true);
    await save();
    const saved = await settings();
    assert.equal(saved.revision, 1);
    assert.deepEqual(await read(), before, 'Style saves do not change accepted history/version');
    assert.equal(await page.getByLabel('Story input', { exact: true }).inputValue(), 'Retain the lantern input.');
    await page.getByRole('status', { name: 'Draft status' }).getByText('Draft saved · Not accepted story.', { exact: true }).waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await openStyle();
    assert.equal(await page.getByLabel('Genre', { exact: true }).inputValue(), 'Harbour mystery');
    assert.equal(await page.getByLabel('Custom style instructions', { exact: true }).inputValue(), saved.style.instructions);
    await page.getByLabel('Tone', { exact: true }).fill('Unsaved tone discarded by Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('region', { name: 'Narration style', exact: true }).waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('button', { name: 'Narration style', exact: true }).evaluate(element => document.activeElement === element), true, 'Escape restores focus');
    assert.deepEqual(await settings(), saved, 'Escape discards unsaved preferences');
    await openStyle();
    await page.getByRole('button', { name: 'Narration style', exact: true }).click();
    await page.getByRole('region', { name: 'Narration style', exact: true }).waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('button', { name: 'Narration style', exact: true }).getAttribute('aria-expanded'), 'false');
    await storyView();

    await expectProposalActionsToFitLongDraft(page, capture);
    assert.deepEqual(await read(), before, 'Oversized proposal/discard does not change canon');
    await verifyRestart();
  });
}
