// npm run size: gzipped size of client/dist, total and for the player page (what a phone loads).
// Fails when the total is over the 300 KB budget (weak 3G/4G at the booth).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { repoPath } from './lib/paths';

const BUDGET_KB = 300;
const dist = repoPath('client/dist');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const gzKb = (path: string) => gzipSync(readFileSync(path), { level: 9 }).length / 1024;

function main(): void {
  if (!existsSync(join(dist, 'index.html'))) {
    console.error('No build: run npm run build first.');
    process.exit(1);
  }
  const files = walk(dist).filter((f) => !f.endsWith('.map'));
  const sizes = new Map(files.map((f) => [`/${relative(dist, f).split('\\').join('/')}`, gzKb(f)]));

  // The player page = what the service worker precaches (index.html, its JS/CSS, icons).
  const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
  const precache = JSON.parse(/const PRECACHE = (\[.*?\]);/.exec(sw)?.[1] ?? '[]') as string[];
  const player = [...precache, '/sw.js'].reduce((sum, path) => sum + (sizes.get(path) ?? 0), 0);
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);

  for (const [path, kb] of [...sizes].sort((a, b) => b[1] - a[1])) {
    console.log(`${kb.toFixed(1).padStart(7)} KB  ${path}`);
  }
  console.log('');
  console.log(`Player page (first load, gzipped): ${player.toFixed(1)} KB`);
  console.log(
    `Everything in client/dist (gzipped): ${total.toFixed(1)} KB (budget ${BUDGET_KB} KB)`,
  );
  if (total > BUDGET_KB) {
    console.error('Over budget!');
    process.exit(1);
  }
}

main();
