// The 'game' screen: wires the world, loop, input, effects, sound and renderer together.
// At 0 hearts it freezes and asks the revival question (client/src/quiz/revival.ts).
// At the end it shows the game-over panel for 1.5 s and goes to the results screen,
// which sends POST /api/run/:id/finish. There is no time limit: the run ends on hearts
// (or, never in practice, on the 15-minute backstop: "Sunrise!").

import type { ScreenContext, Screen } from '../main';
import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { showRevival } from '../quiz/revival';
import { playSound } from './audio';
import {
  createEffects,
  crossMark,
  heartShake,
  popText,
  shake,
  smokePuff,
  sparkleBurst,
  speedFlash,
  updateEffects,
  type Effects,
} from './effects';
import { guardCanvas, listenForTaps } from './input';
import { HUD_HEIGHT, windowRect, type WindowRef } from './layout';
import { scorePreview } from './logic';
import { createLoop } from './loop';
import { PALETTE } from './palette';
import { renderGame, type Overlay } from './renderer';
import type { GameStartData, ResultsHandoff } from './session';
import {
  canRevive,
  createWorld,
  endRun,
  planOf,
  revive,
  runSummary,
  stepWorld,
  tapAt,
  useRevival,
  type World,
  type WorldEvent,
} from './world';

const GAME_OVER_FREEZE_MS = 1500;
/** "Back online!" countdown after a correct revival answer. */
const RESUME_MS = 1000;
const HINT_MS = 3500;
const FADE_IN_MS = 350;

/** What the screen is doing on top of the world's own phase. */
type ScreenPhase = 'play' | 'revival' | 'resume' | 'over';

interface RunState {
  start: GameStartData;
  world: World;
  fx: Effects;
  phase: ScreenPhase;
  /** Time spent in the current 'resume' or 'over' phase. */
  phaseMs: number;
  /** Real time since the screen opened (the world's clock waits for the first tap). */
  screenMs: number;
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
    run.screenMs += dtMs;
    switch (run.phase) {
      case 'play':
        updateEffects(run.fx, dtMs);
        for (const event of stepWorld(run.world, dtMs)) handleEvent(run, event);
        break;
      case 'revival':
        break; // Frozen: the world and the effects wait for the answer.
      case 'resume':
        updateEffects(run.fx, dtMs);
        run.phaseMs += dtMs;
        if (run.phaseMs >= RESUME_MS) setPhase(run, 'play');
        break;
      case 'over':
        updateEffects(run.fx, dtMs);
        run.phaseMs += dtMs;
        if (run.phaseMs >= GAME_OVER_FREEZE_MS) router.go('results', resultsHandoff(run));
        break;
    }
  }

  function render(): void {
    if (!run) return;
    renderGame(view.ctx, run.world, run.fx, overlayFor(run));
    if (run.screenMs < FADE_IN_MS) {
      view.ctx.globalAlpha = 1 - run.screenMs / FADE_IN_MS;
      view.ctx.fillStyle = PALETTE.black;
      view.ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      view.ctx.globalAlpha = 1;
    }
  }

  function onTap(x: number, y: number): void {
    if (!run || run.phase !== 'play') return;
    for (const event of tapAt(run.world, x, y)) handleEvent(run, event);
  }

  function handleEvent(state: RunState, event: WorldEvent): void {
    playEffects(state, event);
    if (event.type === 'outOfHearts') askRevival(state);
    else if (event.type === 'timeUp') gameOver(state);
  }

  /** Hearts are gone: one revival question if the run still has one, else game over. */
  function askRevival(state: RunState): void {
    if (!canRevive(state.world) || !useRevival(state.world)) {
      endRun(state.world);
      gameOver(state);
      return;
    }
    setPhase(state, 'revival');
    showRevival(state.start.runId)
      .catch(() => 'over' as const)
      .then((outcome) => {
        if (run !== state) return; // The screen was left meanwhile.
        if (outcome === 'revived') {
          revive(state.world);
          playSound('revived');
          setPhase(state, 'resume');
        } else {
          endRun(state.world);
          gameOver(state);
        }
      });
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
        phase: 'play',
        phaseMs: 0,
        screenMs: 0,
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

function setPhase(run: RunState, phase: ScreenPhase): void {
  run.phase = phase;
  run.phaseMs = 0;
}

function gameOver(run: RunState): void {
  setPhase(run, 'over');
  shake(run.fx, 3, 300);
  playSound('gameOver');
}

function resultsHandoff(run: RunState): ResultsHandoff {
  return {
    runId: run.start.runId,
    clientRunId: run.start.clientRunId,
    summary: { clientRunId: run.start.clientRunId, ...runSummary(run.world) },
  };
}

function windowCenter(world: World, ref: WindowRef): { x: number; y: number } {
  const r = windowRect(planOf(world, ref.floor).count, ref.floor, ref.index, world.climb);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

function playEffects(run: RunState, event: WorldEvent): void {
  const { fx, world } = run;
  switch (event.type) {
    case 'boost': {
      const c = windowCenter(world, event.ref);
      sparkleBurst(fx, c.x, c.y, world.climb);
      popText(fx, '+AIR', c.x, c.y - 10, world.climb);
      shake(fx, 1, 90);
      playSound('boost');
      break;
    }
    case 'misTap':
      // The red flash on the window itself is drawn from the world's mark.
      heartShake(fx);
      shake(fx, 1, 120);
      fx.flash = 0.5;
      playSound('buzz');
      break;
    case 'missed': {
      // The window is already off the screen: show the X and smoke at the bottom edge.
      const x = windowCenter(world, event.ref).x;
      const y = GAME_HEIGHT - 10;
      smokePuff(fx, x, y, null);
      crossMark(fx, x, y);
      popText(fx, 'MISSED!', x, y - 14, null, PALETTE.windowHot);
      heartShake(fx);
      shake(fx, 2, 200);
      fx.flash = 1;
      playSound('missed');
      break;
    }
    case 'speedUp':
      popText(fx, 'SPEED UP!', GAME_WIDTH / 2, HUD_HEIGHT + 14, null, PALETTE.windowLit);
      speedFlash(fx);
      playSound('whoosh');
      break;
    case 'outOfHearts':
    case 'timeUp':
      break;
  }
}

function overlayFor(run: RunState): Overlay {
  const { world } = run;
  const overlay: Overlay = {
    hint: null,
    down: false,
    resume: null,
    gameOver: null,
    clockMs: run.screenMs,
  };
  // Before the first tap the renderer points at the starter window itself.
  if (run.phase === 'play' && world.started && world.timeMs < HINT_MS) {
    overlay.hint = 'TAP THE LIT WINDOWS!';
  }
  if (run.phase === 'revival') overlay.down = true;
  if (run.phase === 'resume') overlay.resume = 1 - run.phaseMs / RESUME_MS;
  if (run.phase === 'over') {
    const summary = runSummary(world);
    overlay.gameOver = {
      title: world.over === 'time' ? 'SUNRISE!' : 'LIGHTS OUT!',
      subtitle: world.over === 'time' ? 'YOU BEAT THE NIGHT' : null,
      floors: summary.floors,
      score: scorePreview(summary, world.heartsGranted > 0, world.preset),
    };
  }
  return overlay;
}
