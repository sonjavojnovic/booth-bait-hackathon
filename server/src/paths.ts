// Absolute paths to folders outside server/, independent of the current directory.
import { fileURLToPath } from 'node:url';

function fromRepoRoot(relative: string): string {
  return fileURLToPath(new URL(`../../${relative}`, import.meta.url));
}

export const paths = {
  config: fromRepoRoot('config/'),
  data: fromRepoRoot('data/'),
  clientDist: fromRepoRoot('client/dist/'),
};
