// Owner: S4 revival + results. Registers the 'results' screen.
// The revival overlay is not a screen: the game calls showRevival() from ./revival.

import type { ScreenContext } from '../main';
import { prefetchRevival, showRevival } from './revival';
import { createResultsScreen } from './resultsScreen';

export function registerQuizScreens(context: ScreenContext): void {
  context.router.register('results', createResultsScreen(context));

  // DEV ONLY: try the overlay from the browser console without losing all hearts:
  //   allnighterRevival.prefetch('<runId>'); await allnighterRevival.show('<runId>')
  if (import.meta.env.DEV) {
    Object.assign(window, {
      allnighterRevival: { prefetch: prefetchRevival, show: showRevival },
    });
  }
}
