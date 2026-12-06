// npm run backup: copies data/allnighter.db to data/allnighter-backup-YYYYMMDD-HHMMSS.db.
// Uses SQLite's online backup, so it is safe while the server is running (WAL mode).

import { existsSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { repoPath } from './lib/paths';

export function backupFileName(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `allnighter-backup-${stamp}.db`;
}

/** Writes the backup and returns its path. Throws if there is no database yet. */
export async function backupDatabase(now = new Date()): Promise<string> {
  const source = repoPath('data/allnighter.db');
  if (!existsSync(source))
    throw new Error('No database yet (data/allnighter.db). Nothing to back up.');
  const target = repoPath(`data/${backupFileName(now)}`);
  const db = new Database(source, { fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  return target;
}

async function main(): Promise<void> {
  const target = await backupDatabase();
  const kb = (statSync(target).size / 1024).toFixed(0);
  console.log(`Backup written: ${target} (${kb} KB)`);
  console.log('Copy it to a USB stick or cloud folder if you want it off this laptop.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error: unknown) => {
    console.error((error as Error).message);
    process.exit(1);
  });
}
