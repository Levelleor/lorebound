import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const executable = fileURLToPath(new URL('../../../../bin/lorebound', import.meta.url));

export async function availablePort()
{
  const socket = createServer();
  return new Promise((resolve, reject) =>
  {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () =>
    {
      const { port } = socket.address();
      socket.close(error => error ? reject(error) : resolve(port));
    });
  });
}

export async function openHost(t, { binary = executable, cwd } = {})
{
  const directory = await mkdtemp(join(tmpdir(), 'lorebound-browser-'));
  let host;
  let closed;
  const logs = [];

  async function stop()
  {
    if (!host) return;
    const force = setTimeout(() => host.kill('SIGKILL'), 3000);
    host.kill();
    try
    {
      await closed;
    }
    finally
    {
      clearTimeout(force);
      host = undefined;
    }
  }

  t.after(async () =>
  {
    try
    {
      await stop();
    }
    finally
    {
      await rm(directory, { recursive: true, force: true });
    }
  });

  const port = await availablePort();
  const base = `http://127.0.0.1:${port}`;

  async function start()
  {
    const process = spawn(binary, ['-data-dir', directory, '-port', String(port)], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    host = process;
    let output = '';
    let startupError;
    logs.push(() => output);
    process.stdout.on('data', chunk => { output += chunk; });
    process.stderr.on('data', chunk => { output += chunk; });
    process.on('error', error => { startupError = error; });
    closed = new Promise(resolve => process.once('close', resolve));

    for (let attempt = 0; attempt < 50; attempt++)
    {
      if (startupError) throw startupError;
      if (process.exitCode !== null || process.signalCode !== null) break;
      // Wails emits this after binding. A health check alone could hit another listener.
      if (output.includes('Server mode starting'))
      {
        const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(500) }).catch(() => null);
        if (response?.ok) return;
      }
      await delay(100);
    }
    throw new Error(`Lorebound host failed to start on ${base}\n${output}`);
  }

  await start();
  return {
    base,
    directory,
    logs: () => logs.map(read => read()).join('\n'),
    async restart()
    {
      await stop();
      await start();
    }
  };
}
