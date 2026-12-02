import assert from 'node:assert/strict';

export const draftSaved = page => page.getByRole('status', { name: 'Draft status' })
  .getByText('Draft saved · Not accepted story.', { exact: true });

export function callLibrary(page, method, ...args)
{
  return page.evaluate(({ method, args }) => window.wails.Call.ByName(`main.LibraryService.${method}`, ...args), { method, args });
}

export async function openLibrary(page, base)
{
  assert.equal((await page.goto(base))?.status(), 200);
  await page.getByRole('status').getByText('Library ready', { exact: true }).waitFor();
}

export async function createAdventure(page, base, title)
{
  await openLibrary(page, base);
  await page.getByLabel('Adventure title').fill(title);
  await page.getByRole('button', { name: 'Start blank adventure' }).click();
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  await page.getByLabel('Story input').waitFor();
  return new URL(page.url()).searchParams.get('adventure');
}

export function storyDocument(text)
{
  return { schemaVersion: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

export async function seedTurns(page, adventureId, count)
{
  const { schemaVersion, epoch } = await callLibrary(page, 'List');
  for (let order = 1; order <= count; order++)
  {
    const passages = [
      { id: `authored-${order}`, source: 'authored', body: storyDocument(`The party enters room ${order}.`) },
      { id: `generated-${order}`, source: 'generated', body: storyDocument(`The door closes behind them in room ${order}.`) }
    ];
    await callLibrary(page, 'Commit', {
      schemaVersion, epoch, adventureId, operationId: crypto.randomUUID(), expectedVersion: order - 1,
      kind: 'append_story_turn', turn: { schemaVersion: 1, id: `turn-${order}`, order, events: [], passages }
    });
  }
  await page.reload();
  await page.locator('.accepted-turn').nth(count - 1).waitFor();
}
