import type { IncomingMessage, ServerResponse } from 'node:http';
import { handle } from '../server/app.js';

// Single Vercel Serverless Function that serves every /api/* route (see vercel.json rewrites).
export default function handler(req: IncomingMessage, res: ServerResponse) {
  return handle(req, res);
}
