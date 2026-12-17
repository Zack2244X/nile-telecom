/**
 * Vercel serverless entry for Nile Telecom.
 *
 * Vercel runs this file as a Node.js function: the Express app is built once
 * per warm instance and every request is handed to it. Static frontend files
 * are served by the Vercel CDN from dist/ (see vercel.json).
 *
 * Storage model on Vercel: only /tmp is writable and it is emptied on every
 * cold start, so the SQLite file lives there and is re-seeded from the bundled
 * db/nile.db exactly like start.sh does on the Node hosting. This keeps the
 * demo fully functional, with the caveat that manual SQL edits do not survive
 * a cold start on Vercel (the ZCode hosting keeps $DATA_DIR per instance).
 */
import fs from 'node:fs';
import path from 'node:path';

type Handler = (req: unknown, res: unknown) => void;

let bootPromise: Promise<Handler> | null = null;

async function boot(): Promise<Handler> {
  const dataDir = process.env.DATA_DIR && fs.existsSync(process.env.DATA_DIR) ? process.env.DATA_DIR : '/tmp';
  process.env.DATA_DIR = dataDir;
  fs.mkdirSync(dataDir, { recursive: true });

  if (!process.env.DATABASE_PATH) {
    process.env.DATABASE_PATH = path.join(dataDir, 'nile.db');
  }
  if (!fs.existsSync(process.env.DATABASE_PATH)) {
    const seed = path.join(process.cwd(), 'db', 'nile.db');
    if (fs.existsSync(seed)) {
      fs.copyFileSync(seed, process.env.DATABASE_PATH);
      console.log('[nile] seeded database to', process.env.DATABASE_PATH);
    } else {
      console.warn('[nile] seed db/nile.db not found - starting with an empty database');
    }
  }

  if (!process.env.JWT_SECRETS_FILE) {
    process.env.JWT_SECRETS_FILE = path.join(dataDir, '.jwt-secrets.json');
  }

  const { getDb } = await import('../server/db/sqlite.js');
  getDb();
  const { createApp } = await import('../server/app.js');
  return createApp() as unknown as Handler;
}

export default async function handler(req: unknown, res: unknown) {
  if (!bootPromise) {
    bootPromise = boot();
  }
  const app = await bootPromise;
  return app(req, res);
}
