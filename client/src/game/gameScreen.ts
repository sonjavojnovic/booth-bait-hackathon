// The 'game' screen: wires the world, loop, input, effects, sound and renderer together.
// On game over it freezes for 1.5 s, sends POST /api/run/:id/finish and goes to the quiz.

import type { FinishRunRequest } from '@allnighter/shared';
import type { ScreenContext, Screen } from '../main';
import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { playSound } from './audio';
import {
  createEffects,
  popText,
  shake,
  smokePuff,
  sparkleBurst,
  updateEffects,
  type Effects,
} from './effects';
import { guardCanvas, listenForTaps } from './input';
import { windowRect } from './layout';
import { scorePreview } from './logic';
import { createLoop } from './loop';
import { PALETTE } from './palette';
import { renderGame, type Overlay } from './renderer';
import { finishRun } from './runApi';
import type { GameStartData, QuizHandoff } from './session';
import {
  createWorld,
  runNumbers,
  stepWorld,
  tapAt,
  type LitWindow,
  type World,
  type WorldEvent,
} from './world';

const GAME_OVER_FREEZE_MS = 1500;
/** Longest we wait for the finish request before moving on to the quiz anyway. */
const FINISH_TIMEOUT_MS = 4000;
const HINT_MS = 3500;
const FADE_IN_MS = 350;

interface RunState {
  start: GameStartData;
  world: World;
  fx: Effects;
  overMs: number;
  handoff: QuizHandoff | null;
  finishDone: boolean;
}

function isGameStartData(data: unknown): data is GameStartData {
  return typeof data === 'object' && data !== null && 'runId' in data && 'preset' in data;
}

export function createGameScreen({ router, view }: ScreenContext): Screen {
  let run: RunState | null = null;
  const detach: Array<() => void> = [];
  const loop = createLoop(update, render);

  function update(dtMs: number): void {
    if (!run) return;
    updateEffects(run.fx, dtMs);
    if (!run.world.over) {
      for (const event of stepWorld(run.world, dtMs)) handleEvent(run, event);
      return;
    }
    run.overMs += dtMs;
    const frozenLongEnough = run.overMs >= GAME_OVER_FREEZE_MS;
    if (frozenLongEnough && run.finishDone && run.handoff) router.go('results', run.handoff);
  }

  function render(): void {
    if (!run) return;
    renderGame(view.ctx, run.world, run.fx, overlayFor(run));
    if (run.world.timeMs < FADE_IN_MS) {
      view.ctx.globalAlpha = 1 - run.world.timeMs / FADE_IN_MS;
      view.ctx.fillStyle = PALETTE.black;
      view.ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      view.ctx.globalAlpha = 1;
    }
  }

  function onTap(x: number, y: number): void {
    if (!run) return;
    const event = tapAt(run.world, x, y);
    if (event) handleEvent(run, event);
  }

  return {
    enter(data) {
      if (!isGameStartData(data)) {
        // Opened without a run (for example a reload): start over at the intro.
        router.go('intro');
        return;
      }
      run = {
        start: data,
        world: createWorld(data.seed, data.preset),
        fx: createEffects(),
        overMs: 0,
        handoff: null,
        finishDone: false,
      };
      detach.push(guardCanvas(view.canvas), listenForTaps(view, onTap));
      loop.start();
    },
    leave() {
      loop.stop();
      detach.splice(0).forEach((off) => off());
      run = null;
    },
  };
}

function windowCenter(run: RunState, w: LitWindow): { x: number; y: number } {
  const r = windowRect(run.world.seed, w.floor, w.index, run.world.climb);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

function handleEvent(run: RunState, event: WorldEvent): void {
  const { fx, world } = run;
  switch (event.type) {
    case 'boost': {
      const c = windowCenter(run, event.window);
      sparkleBurst(fx, c.x, c.y, world.climb);
      popText(fx, '+AIR', c.x, c.y - 10, world.climb);
      shake(fx, 1, 90);
      playSound('boost');
      break;
    }
    case 'burnout': {
      const c = windowCenter(run, event.window);
      // A window that scrolled away puffs at the bottom edge so the player sees it.
      const y = Math.min(c.y, GAME_HEIGHT - 8);
      smokePuff(fx, c.x, y, world.climb);
      popText(fx, 'BURNOUT!', c.x, y - 12, world.climb, PALETTE.windowHot);
      shake(fx, 2, 220);
      fx.flash = 1;
      playSound('burnout');
      break;
    }
    case 'gameOver':
      shake(fx, 3, 300);
      playSound('gameOver');
      sendFinish(run);
      break;
    case 'lit':
      break;
  }
}

/** Sends the result right away (in parallel with the freeze), never blocks the quiz. */
function sendFinish(run: RunState): void {
  // TODO(S2 hearts): compile-only mapping to the contract v2 body; burnouts stand in for
  // missed windows until the game has hearts.
  const numbers = runNumbers(run.world);
  const summary: FinishRunRequest = {
    clientRunId: run.start.clientRunId,
    floors: numbers.floors,
    boosts: run.world.boosts,
    misTaps: 0,
    missedWindows: numbers.burnouts,
    durationMs: numbers.survivalMs,
  };
  const handoff: QuizHandoff = {
    runId: run.start.runId,
    clientRunId: run.start.clientRunId,
    summary,
    boosts: run.world.boosts,
    result: null,
  };
  run.handoff = handoff;
  void finishRun(run.start.runId, summary, FINISH_TIMEOUT_MS).then((result) => {
    handoff.result = result;
    run.finishDone = true;
  });
}

function overlayFor(run: RunState): Overlay {
  const { world } = run;
  if (!world.over) {
    return { hint: world.timeMs < HINT_MS ? 'TAP THE LIT WINDOWS!' : null, gameOver: null };
  }
  const numbers = runNumbers(world);
  return {
    hint: null,
    gameOver: {
      title: world.over === 'time' ? 'SUNRISE!' : 'LIGHTS OUT!',
      floors: numbers.floors,
      score: scorePreview(numbers, world.preset),
      saving: run.overMs >= GAME_OVER_FREEZE_MS && !run.finishDone,
    },
  };
}
