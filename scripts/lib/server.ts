// Starts the production server as one plain Node process (tsx as a loader, no wrapper process),
// so killing it really frees the port on Windows too.

import { spawn, type ChildProcess } from 'node:child_process';
import { repoPath } from './paths';

export function spawnServer(port: number, publicUrl = ''): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: repoPath('server'),
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), PUBLIC_URL: publicUrl },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}
