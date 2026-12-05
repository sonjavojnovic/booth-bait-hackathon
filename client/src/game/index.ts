// Owner: S2 game. Registers the 'intro' and 'game' screens.

import type { ScreenContext } from '../main';
import { createPlaceholderScreen } from '../placeholder';

export function registerGameScreens({ router, view }: ScreenContext): void {
  // TODO(S2 game): replace the placeholders with the real intro and game screens.
  router.register('intro', createPlaceholderScreen(view, router, 'ALL-NIGHTER', 'game'));
  router.register('game', createPlaceholderScreen(view, router, 'GAME', 'quiz'));
}
