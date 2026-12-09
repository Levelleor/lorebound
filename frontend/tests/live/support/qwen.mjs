import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { availablePort } from '../../integration/support/host.mjs';

const model = 'Qwen3-4B-Q4_K_M';

export async function startQwen()
{
  const modelPath = process.env.LOREBOUND_QWEN_MODEL ?? join(homedir(), 'ai-models', `${model}.gguf`);
  const executable = process.env.LOREBOUND_LLAMA_SERVER ?? 'llama-server';
  await access(modelPath).catch(cause => {
    throw new Error(`Cannot read Qwen weights at ${modelPath}. Set LOREBOUND_QWEN_MODEL to the GGUF path.`, { cause });
  });
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(executable, [
    '--model', modelPath, '--alias', model, '--host', '127.0.0.1', '--port', String(port),
    '--ctx-size', '8192', '--parallel', '1', '--device', 'none', '--n-gpu-layers', '0',
    '--threads', '8', '--reasoning', 'off', '--seed', '42'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let startupError;
  const capture = chunk => { output = (output + chunk).slice(-12000); };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.once('error', error => { startupError = error; });
  const closed = new Promise(resolve => child.once('close', resolve));

  async function stop()
  {
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    child.kill();
    try { await closed; }
    finally { clearTimeout(force); }
  }

  try
  {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null)
    {
      if (startupError) throw startupError;
      const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(750) }).catch(() => null);
      if (response?.ok) return { baseUrl: `${origin}/v1`, model, stop };
      await delay(250);
    }
    throw new Error('The local model did not become ready.');
  }
  catch (cause)
  {
    await stop();
    throw new Error(`Could not start ${executable} for ${modelPath}\n${output}`, { cause });
  }
}
