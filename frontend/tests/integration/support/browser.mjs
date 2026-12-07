import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { firefox } from 'playwright';
import { openHost } from './host.mjs';
import { captureLibrary, expectLibraryReopened } from './persistence.mjs';

export async function browserFixture(t, { browserType = firefox, allowProvider = false, hostOptions } = {})
{
  const host = await openHost(t, hostOptions);
  const artifactDir = process.env.LOREBOUND_ARTIFACT_DIR;
  const artifacts = artifactDir ? resolve(artifactDir) : host.directory;
  await mkdir(artifacts, { recursive: true });
  const browser = await browserType.launch();
  const errors = [];
  const unexpectedRequests = [];

  function checkBrowser()
  {
    assert.deepEqual(errors, [], 'No uncaught browser exceptions');
    assert.deepEqual(unexpectedRequests, [], 'No unexpected off-host requests');
  }

  t.after(async () =>
  {
    try
    {
      await browser.close();
      checkBrowser();
    }
    finally
    {
      if (artifactDir && (!t.passed || errors.length || unexpectedRequests.length))
      {
        const name = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 100);
        await writeFile(resolve(artifacts, `${name}-host.log`), host.logs());
      }
    }
  });

  async function makeContext(options, providerAllowed)
  {
    const context = await browser.newContext(options);
    // Only provider fixtures may make off-host requests, and only to loopback.
    context.on('request', request =>
    {
      const { origin, hostname, protocol } = new URL(request.url());
      if (origin === host.base || (providerAllowed && hostname === '127.0.0.1' && protocol === 'http:')) return;
      unexpectedRequests.push(request.url());
    });
    context.on('weberror', error => errors.push(error.error().message));
    return context;
  }

  const newContext = options => makeContext(options, allowProvider);
  const newPage = async () => (await newContext()).newPage();

  async function verifyRestart()
  {
    for (const context of browser.contexts()) await context.close();
    const before = await makeContext(undefined, false);
    const expected = await captureLibrary(await before.newPage(), host.base);
    await before.close();
    await host.restart();
    const after = await makeContext(undefined, false);
    await expectLibraryReopened(await after.newPage(), host.base, expected);
    await after.close();
  }

  return { base: host.base, artifacts, newPage, newContext, verifyRestart };
}
