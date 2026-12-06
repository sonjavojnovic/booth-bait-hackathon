// Pointer input in internal game coordinates, plus guards against mobile browser jank
// (scrolling, pull-to-refresh, double-tap zoom, long-press menu).

import type { GameView } from '../canvas';

export type TapHandler = (x: number, y: number) => void;

/** Calls `onTap` on every pointer down (multi-touch works). Returns a function that detaches. */
export function listenForTaps(view: GameView, onTap: TapHandler): () => void {
  const onPointerDown = (event: PointerEvent): void => {
    event.preventDefault();
    const { x, y } = view.toGame(event);
    onTap(x, y);
  };
  view.canvas.addEventListener('pointerdown', onPointerDown);
  return () => view.canvas.removeEventListener('pointerdown', onPointerDown);
}

const preventDefault = (event: Event): void => event.preventDefault();

/**
 * Blocks scroll, zoom and the context menu on the canvas while a screen runs.
 * touchstart is only blocked while the game runs, because other screens may rely on clicks.
 */
export function guardCanvas(canvas: HTMLCanvasElement): () => void {
  const opts: AddEventListenerOptions = { passive: false };
  canvas.addEventListener('touchstart', preventDefault, opts);
  canvas.addEventListener('touchmove', preventDefault, opts);
  canvas.addEventListener('contextmenu', preventDefault);
  canvas.addEventListener('dblclick', preventDefault);
  // iOS Safari pinch zoom.
  document.addEventListener('gesturestart', preventDefault, opts);
  return () => {
    canvas.removeEventListener('touchstart', preventDefault);
    canvas.removeEventListener('touchmove', preventDefault);
    canvas.removeEventListener('contextmenu', preventDefault);
    canvas.removeEventListener('dblclick', preventDefault);
    document.removeEventListener('gesturestart', preventDefault);
  };
}
