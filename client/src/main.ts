// Entry for index.html: sets up the canvas and a tiny screen router.

import { setupCanvas, type GameView } from './canvas';
import { registerGameScreens } from './game';
import { registerQuizScreens } from './quiz';

export type ScreenName = 'intro' | 'game' | 'quiz' | 'results';

export interface Screen {
  /** Called when the screen is shown. `data` comes from go(name, data). */
  enter(data?: unknown): void;
  /** Called before the next screen is shown: remove listeners, stop loops. */
  leave?(): void;
}

export interface Router {
  register(name: ScreenName, screen: Screen): void;
  go(name: ScreenName, data?: unknown): void;
}

/** What every screen module receives. */
export interface ScreenContext {
  router: Router;
  view: GameView;
}

export function createRouter(): Router {
  const screens = new Map<ScreenName, Screen>();
  let current: Screen | undefined;
  return {
    register(name, screen) {
      screens.set(name, screen);
    },
    go(name, data) {
      const next = screens.get(name);
      if (!next) throw new Error(`Unknown screen: ${name}`);
      current?.leave?.();
      current = next;
      next.enter(data);
    },
  };
}

function start(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('Missing <canvas id="game">');
  const context: ScreenContext = { router: createRouter(), view: setupCanvas(canvas) };
  registerGameScreens(context);
  registerQuizScreens(context);
  context.router.go('intro');
}

start();
