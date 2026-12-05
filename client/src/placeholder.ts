// Temporary screen that shows a title and goes to the next screen on tap.
// Replace it with real screens; delete this file when nothing uses it.

import { GAME_HEIGHT, GAME_WIDTH, type GameView } from './canvas';
import type { Router, Screen, ScreenName } from './main';

export function drawCenteredText(view: GameView, lines: string[]): void {
  const { ctx } = view;
  ctx.fillStyle = '#0b0b1a';
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  ctx.fillStyle = '#f4f4f8';
  ctx.font = '10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const top = GAME_HEIGHT / 2 - ((lines.length - 1) * 14) / 2;
  lines.forEach((line, i) => ctx.fillText(line, GAME_WIDTH / 2, top + i * 14));
}

export function createPlaceholderScreen(
  view: GameView,
  router: Router,
  title: string,
  next: ScreenName,
): Screen {
  const onTap = (): void => router.go(next);
  return {
    enter() {
      drawCenteredText(view, [title, '(placeholder)', '', `tap -> ${next}`]);
      view.canvas.addEventListener('pointerdown', onTap);
    },
    leave() {
      view.canvas.removeEventListener('pointerdown', onTap);
    },
  };
}
