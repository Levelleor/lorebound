import { once } from 'node:events';
import { createServer } from 'node:http';

export async function startModelServer(t, handler)
{
  const server = createServer(handler);
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;

  t.after(async () =>
  {
    await new Promise((resolve, reject) =>
    {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

export async function readRequestText(request)
{
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

export function allowModelOrigin(response, origin, methods = 'POST, OPTIONS')
{
  if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Methods', methods);
  response.setHeader('Access-Control-Allow-Headers', 'content-type');
}

export function isItemInterpretation(body)
{
  return body?.messages?.[0]?.content?.startsWith('You are a continuity editor') ?? false;
}

export function replyWithNoItemChanges(body, response, native = false)
{
  if (!isItemInterpretation(body)) return false;
  const message = { role: 'assistant', content: '{"changes":[]}' };
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(native ? { message, done: true, done_reason: 'stop' }
    : { choices: [{ message, finish_reason: 'stop' }] }));
  return true;
}
