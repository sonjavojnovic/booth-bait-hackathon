// Owner: S4 quiz. Registers the 'quiz' and 'results' screens.

import type { ScreenContext } from '../main';
import { createPlaceholderScreen } from '../placeholder';

export function registerQuizScreens({ router, view }: ScreenContext): void {
  // TODO(S4 quiz): replace the placeholders with the real quiz and results screens.
  router.register('quiz', createPlaceholderScreen(view, router, 'QUIZ', 'results'));
  router.register('results', createPlaceholderScreen(view, router, 'RESULTS', 'intro'));
}
