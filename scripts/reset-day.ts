// npm run reset-day: backs up the database, then archives tonight's event and starts a new one
// (same as the "Reset" button in /admin). Archived runs are kept in the database and the CSV.
//
//   npm run reset-day                          # asks for confirmation
//   npm run reset-day -- --name "Day 2" --yes  # new event name, no question
//   npm run reset-day -- --url http://localhost:8081
//
// The admin PIN comes from the ADMIN_PIN env variable or config/event.json. It is never printed.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { ADMIN_PIN_HEADER, ROUTES, type AdminSettings } from '@allnighter/shared';
import { backupDatabase } from './backup';
import { postJson } from './lib/http';
import { repoPath } from './lib/paths';

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

function adminPin(): string {
  if (process.env.ADMIN_PIN) return process.env.ADMIN_PIN;
  const event = JSON.parse(readFileSync(repoPath('config/event.json'), 'utf8')) as {
    adminPin?: string;
  };
  if (!event.adminPin)
    throw new Error('No admin PIN: set ADMIN_PIN or adminPin in config/event.json');
  return event.adminPin;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const base = (argValue(argv, 'url') ?? 'http://localhost:8080').replace(/\/+$/, '');
  const headers = { [ADMIN_PIN_HEADER]: adminPin() };

  const response = await fetch(`${base}${ROUTES.adminSettings}`, { headers });
  if (response.status === 401) throw new Error('Wrong admin PIN (ADMIN_PIN / config/event.json).');
  if (!response.ok)
    throw new Error(`Server answered ${response.status}. Is it running at ${base}?`);
  const settings = (await response.json()) as AdminSettings;
  const newName = argValue(argv, 'name') ?? settings.eventName;

  console.log(`Current event: "${settings.eventName}". New event: "${newName}".`);
  console.log('The board starts empty. Old runs stay in the database and the CSV export.');
  if (!argv.includes('--yes')) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const typed = await rl.question('Type RESET to continue: ');
    rl.close();
    if (typed.trim() !== 'RESET') {
      console.log('Cancelled.');
      return;
    }
  }

  console.log(`Backup: ${await backupDatabase()}`);
  const result = await postJson<{ eventId: number; eventName: string }>(
    `${base}${ROUTES.adminReset}`,
    { clientRunId: randomUUID(), confirm: settings.eventName, eventName: newName },
    headers,
  );
  console.log(`Done: new event #${result.eventId} "${result.eventName}". The board is empty.`);
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exit(1);
});
