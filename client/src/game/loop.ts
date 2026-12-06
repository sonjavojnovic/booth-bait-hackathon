// Fixed-timestep game loop on requestAnimationFrame.
// update() always gets the same dt (so the simulation is the same on 60 Hz and 120 Hz phones);
// render() runs once per frame.

export const STEP_MS = 1000 / 60;
/** After a long pause (tab in background) do not try to catch up more than this. */
const MAX_FRAME_MS = 250;

export interface Loop {
  start(): void;
  stop(): void;
}

export function createLoop(update: (dtMs: number) => void, render: () => void): Loop {
  let rafId = 0;
  let last = 0;
  let accumulator = 0;
  let running = false;

  const frame = (now: number): void => {
    if (!running) return;
    accumulator += Math.min(MAX_FRAME_MS, now - last);
    last = now;
    while (accumulator >= STEP_MS) {
      update(STEP_MS);
      accumulator -= STEP_MS;
    }
    render();
    rafId = requestAnimationFrame(frame);
  };

  return {
    start() {
      if (running) return;
      running = true;
      last = performance.now();
      accumulator = 0;
      rafId = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(rafId);
    },
  };
}
