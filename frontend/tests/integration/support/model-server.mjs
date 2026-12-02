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
