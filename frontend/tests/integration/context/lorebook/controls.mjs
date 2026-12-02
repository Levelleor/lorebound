export function lorebookControls(page)
{
  const button = (name, target = page) => target.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const panel = page.getByRole('tabpanel', { name: 'Context', exact: true });
  const promptTotal = panel.locator('.prompt-total');
  const promptRow = name => panel.locator('.prompt-breakdown > div').filter({ has: page.getByText(name, { exact: true }) });
  const activationRow = (title, target = panel) => target.getByRole('list', { name: 'Lorebook activation' })
    .getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });
  const activation = (target = page) => target.getByLabel('Story activation', { exact: true });
  const triggers = (target = page) => target.getByLabel('Keywords and aliases', { exact: true });
  const estimate = text => Math.ceil(Buffer.byteLength(text) / 4);
  const drawer = (target = page) => target.getByRole('dialog', { name: 'Lorebook' });
  const open = async (target = page) =>
  {
    await button('Lorebook', target).click();
    await drawer(target).waitFor();
    await target.waitForFunction(() => document.querySelector('.lore-editor')?.getAttribute('aria-busy') === 'false');
  };
  const save = async (target = page) =>
  {
    await button('Save entry', target).click();
    await drawer(target).getByText('Entry saved.', { exact: true }).waitFor();
  };
  const close = async (target = page) =>
  {
    await button('Close', target).click();
    await drawer(target).waitFor({ state: 'hidden' });
  };
  const proposal = page.getByRole('region', { name: 'Proposed turn', exact: true });
  const inspector = page.locator('.generation-inspector');

  async function inspect()
  {
    if (!(await inspector.evaluate(element => element.open))) await inspector.locator(':scope > summary').click();
    return inspector.locator('.lorebook-guidance').textContent();
  }

  return { button, tab, panel, promptTotal, promptRow, activationRow, activation, triggers, estimate, drawer, open, save, close, proposal, inspector, inspect };
}
