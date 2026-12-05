// Pixel-art canvas: draws at 180x320 and scales up by a whole number so pixels stay sharp.

export const GAME_WIDTH = 180;
export const GAME_HEIGHT = 320;

export interface GameView {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Current scale in device pixels per game pixel. */
  scale(): number;
  /** Converts a pointer event to game coordinates (0..180, 0..320). */
  toGame(event: { clientX: number; clientY: number }): { x: number; y: number };
}

/** Largest whole-number scale that fits the window, counted in device pixels. */
export function integerScale(
  viewportWidth: number,
  viewportHeight: number,
  devicePixelRatio: number,
): number {
  const sx = (viewportWidth * devicePixelRatio) / GAME_WIDTH;
  const sy = (viewportHeight * devicePixelRatio) / GAME_HEIGHT;
  return Math.max(1, Math.floor(Math.min(sx, sy)));
}

export function setupCanvas(canvas: HTMLCanvasElement): GameView {
  canvas.width = GAME_WIDTH;
  canvas.height = GAME_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not supported');
  ctx.imageSmoothingEnabled = false;

  let scale = 1;
  const fit = (): void => {
    const dpr = window.devicePixelRatio || 1;
    scale = integerScale(window.innerWidth, window.innerHeight, dpr);
    canvas.style.width = `${(GAME_WIDTH * scale) / dpr}px`;
    canvas.style.height = `${(GAME_HEIGHT * scale) / dpr}px`;
  };
  fit();
  window.addEventListener('resize', fit);

  return {
    canvas,
    ctx,
    scale: () => scale,
    toGame(event) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / rect.width) * GAME_WIDTH,
        y: ((event.clientY - rect.top) / rect.height) * GAME_HEIGHT,
      };
    },
  };
}
