import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { initSocketServer } from './socket.js';

const PORT = Number(process.env.PORT ?? 3000);
const JWT_SECRET = process.env.JWT_SECRET ?? (process.env.NODE_ENV === 'production' ? '' : 'dev-only-secret-change-me-please-32ch');
if (JWT_SECRET.length < 32) {
  console.error('Set JWT_SECRET (32+ characters).');
  process.exit(1);
}

const page = await readFile(new URL('../public/index.html', import.meta.url));

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000) throw new Error('Body too large');
  }
  return JSON.parse(raw || '{}');
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const httpServer = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    return;
  }

  // Demo login: in a real app this token comes from your auth API (see fastify-otp-auth).
  if (req.method === 'POST' && req.url === '/api/demo-login') {
    try {
      const { name } = await readJson(req);
      const fullName = typeof name === 'string' ? name.trim().slice(0, 30) : '';
      if (!fullName) return send(res, 400, { error: 'Name is required' });
      const token = jwt.sign({ fullName }, JWT_SECRET, { subject: randomUUID(), expiresIn: '2h' });
      return send(res, 200, { token });
    } catch {
      return send(res, 400, { error: 'Invalid JSON' });
    }
  }

  send(res, 404, { error: 'Not found' });
});

initSocketServer(httpServer, { jwtSecret: JWT_SECRET });
httpServer.listen(PORT, () => console.log(`Chat running on http://localhost:${PORT}`));
