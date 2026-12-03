import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { handle } from './app.js';

// Minimal .env loader for local development (Vercel injects env vars in production).
for (const file of ['.env.local', '.env']) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const port = Number(process.env.API_PORT || 3001);
createServer((req, res) => {
  if (!req.url?.startsWith('/api')) { res.statusCode = 404; res.end('Not found'); return; }
  void handle(req, res);
}).listen(port, () => console.log(`[prosmack] API listening on http://localhost:${port}/api`));
