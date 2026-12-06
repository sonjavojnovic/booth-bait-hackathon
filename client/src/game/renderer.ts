// Draws the game scene: sky, dorm building, windows, effects, HUD and the game-over panel.
// Reads the world, never changes it.

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { drawEffects, shakeOffset, type Effects } from './effects';
import { drawText } from './font';
import {
  BASE_Y,
  BUILDING_LEFT,
  BUILDING_RIGHT,
  BUILDING_WIDTH,
  floorTopY,
  FLOOR_HEIGHT,
  HUD_HEIGHT,
  visibleFloors,
  windowCount,
  windowKey,
  windowRect,
  type Rect,
} from './layout';
import { remainingFraction, TUNING } from './logic';
import { mixColor, PALETTE } from './palette';
import { drawMoon, drawSky, drawSkyline, drawStars, skyColors } from './scenery';
import {
  drawKodee,
  drawSprite,
  HEART,
  HEART_EMPTY,
  HEART_FULL,
  STUDENT_CHEERING,
  STUDENT_COLORS,
  STUDENT_SLUMPED,
  STUDENT_WORKING,
} from './sprites';
import { deriveSeed } from './rng';
import type { LitWindow, World } from './world';

/** How long a boosted student cheers before going back to work. */
const CHEER_MS = 1200;

export interface Overlay {
  /** Shown for the first seconds of a run. */
  hint: string | null;
  gameOver: { title: string; floors: number; score: number; saving: boolean } | null;
}

export function renderGame(
  ctx: CanvasRenderingContext2D,
  world: World,
  fx: Effects,
  overlay: Overlay,
): void {
  const offset = shakeOffset(fx);
  ctx.save();
  ctx.translate(offset.x, offset.y);
  drawBackground(ctx, world);
  drawBuilding(ctx, world);
  drawEffects(ctx, fx, world.climb);
  ctx.restore();

  if (fx.flash > 0) {
    ctx.globalAlpha = fx.flash * 0.35;
    ctx.fillStyle = PALETTE.windowHot;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    ctx.globalAlpha = 1;
  }
  drawHud(ctx, world);
  if (overlay.hint) drawHint(ctx, overlay.hint, world.timeMs);
  if (overlay.gameOver) drawGameOver(ctx, overlay.gameOver);
}

// ---- Background ----

function drawBackground(ctx: CanvasRenderingContext2D, world: World): void {
  // The last 15 seconds the sky slowly turns to dawn: you made it through the night.
  const dawn = Math.max(0, (world.timeMs - (world.preset.maxRunMs - 15_000)) / 15_000);
  const sky = skyColors(1, dawn * 0.8);
  drawSky(ctx, sky.top, sky.bottom);
  const climbPx = world.climb * FLOOR_HEIGHT;
  drawStars(ctx, world.timeMs, 1 - dawn * 0.7, climbPx * 0.05);
  drawMoon(ctx, 150, 34 + Math.min(200, climbPx * 0.03));
  // The city sinks below us as we climb (parallax).
  drawSkyline(ctx, BASE_Y + climbPx * 0.35, 1);
}

// ---- Building ----

function drawBuilding(ctx: CanvasRenderingContext2D, world: World): void {
  for (const floor of visibleFloors(world.climb)) {
    const top = Math.round(floorTopY(floor, world.climb));
    if (top > GAME_HEIGHT || top + FLOOR_HEIGHT < 0) continue;
    drawFloorBody(ctx, floor, top);
    if (floor === 0) drawLobby(ctx, top, world.timeMs);
    else drawFloorWindows(ctx, world, floor);
  }
  drawStreet(ctx, Math.round(floorTopY(-1, world.climb)));
}

function drawFloorBody(ctx: CanvasRenderingContext2D, floor: number, top: number): void {
  ctx.fillStyle = floor % 2 === 0 ? PALETTE.brick : PALETTE.brickLight;
  ctx.fillRect(BUILDING_LEFT - 4, top, BUILDING_WIDTH + 8, FLOOR_HEIGHT);
  // Brick texture: a few darker rows.
  ctx.fillStyle = PALETTE.brickDark;
  for (let y = top + 3; y < top + FLOOR_HEIGHT - 4; y += 7) {
    ctx.fillRect(BUILDING_LEFT - 4, y, 3, 1);
    ctx.fillRect(BUILDING_RIGHT + 1, y, 3, 1);
  }
  // Ledge at the bottom of the floor.
  ctx.fillStyle = PALETTE.ledge;
  ctx.fillRect(BUILDING_LEFT - 6, top + FLOOR_HEIGHT - 3, BUILDING_WIDTH + 12, 3);
  // Floor number every 5 floors, on the side wall.
  if (floor > 0 && floor % 5 === 0) {
    drawText(ctx, String(floor), BUILDING_LEFT - 3, top + 1, { color: PALETTE.brickDark });
  }
}

function drawLobby(ctx: CanvasRenderingContext2D, top: number, timeMs: number): void {
  const doorX = GAME_WIDTH / 2 - 10;
  ctx.fillStyle = PALETTE.windowFrame;
  ctx.fillRect(doorX - 1, top + 9, 22, 24);
  ctx.fillStyle = PALETTE.windowLit;
  ctx.fillRect(doorX + 1, top + 11, 8, 22);
  ctx.fillRect(doorX + 11, top + 11, 8, 22);
  drawText(ctx, 'DORM', GAME_WIDTH / 2, top + 2, { color: PALETTE.windowLit, align: 'center' });
  // Lobby windows, always warmly lit.
  for (const x of [26, 48, 120, 142]) {
    ctx.fillStyle = PALETTE.windowFrame;
    ctx.fillRect(x - 1, top + 11, 14, 14);
    ctx.fillStyle = PALETTE.windowWarm;
    ctx.fillRect(x, top + 12, 12, 12);
  }
  // Kodee cheers from the entrance at the start of the run.
  drawKodee(ctx, 103, top + 19, Math.floor(timeMs / 250));
}

function drawStreet(ctx: CanvasRenderingContext2D, streetTop: number): void {
  if (streetTop > GAME_HEIGHT) return;
  ctx.fillStyle = PALETTE.sidewalk;
  ctx.fillRect(0, streetTop, GAME_WIDTH, 5);
  ctx.fillStyle = PALETTE.ground;
  ctx.fillRect(0, streetTop + 5, GAME_WIDTH, GAME_HEIGHT);
}

function drawFloorWindows(ctx: CanvasRenderingContext2D, world: World, floor: number): void {
  const count = windowCount(world.seed, floor);
  for (let index = 0; index < count; index++) {
    const rect = roundRect(windowRect(world.seed, floor, index, world.climb));
    const state = world.windows.get(windowKey(floor, index));
    ctx.fillStyle = PALETTE.windowFrame;
    ctx.fillRect(rect.x - 1, rect.y - 1, rect.w + 2, rect.h + 2);
    if (!state) drawDarkWindow(ctx, rect, deriveSeed(world.seed, floor * 8 + index));
    else if (state.status === 'lit') drawLitWindow(ctx, rect, state, world);
    else if (state.status === 'boosted') drawBoostedWindow(ctx, rect, state, world.timeMs);
    else drawBurntWindow(ctx, rect, state);
  }
}

function roundRect(r: Rect): Rect {
  return { x: Math.round(r.x), y: Math.round(r.y), w: r.w, h: r.h };
}

function drawDarkWindow(ctx: CanvasRenderingContext2D, r: Rect, hash: number): void {
  ctx.fillStyle = PALETTE.windowDark;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  // Glass glint, and curtains on some windows, so the wall does not look copy-pasted.
  ctx.fillStyle = PALETTE.windowDarkGlint;
  ctx.fillRect(r.x + 2, r.y + 2, 1, 4);
  if (hash % 3 === 0) {
    ctx.fillRect(r.x, r.y, 4, r.h);
    ctx.fillRect(r.x + r.w - 4, r.y, 4, r.h);
  }
}

function drawStudent(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  sprite: readonly string[],
  variant: number,
): void {
  drawSprite(ctx, sprite, STUDENT_COLORS, r.x + 1, r.y + 2, { flip: variant % 2 === 1 });
}

function drawLitWindow(ctx: CanvasRenderingContext2D, r: Rect, w: LitWindow, world: World): void {
  const left = remainingFraction(w.litAtMs, world.timeMs, TUNING.legacyBurnoutMs);
  // Yellow -> orange -> red as time runs out, blinking at the very end.
  const color =
    left > 0.5
      ? PALETTE.windowLit
      : left > 0.25
        ? mixColor(PALETTE.windowWarm, PALETTE.windowLit, (left - 0.25) * 4)
        : Math.floor(world.timeMs / 100) % 2 === 0
          ? PALETTE.windowHot
          : PALETTE.windowWarm;
  // Pop-in: the light grows from the middle for the first 80 ms.
  const age = world.timeMs - w.litAtMs;
  const grow = Math.min(1, age / 80);
  const h = Math.max(2, Math.round(r.h * grow));
  ctx.fillStyle = color;
  ctx.fillRect(r.x, r.y + Math.round((r.h - h) / 2), r.w, h);
  if (grow >= 1) drawStudent(ctx, r, STUDENT_WORKING, w.variant);
  // Timer bar on the ledge under the window.
  ctx.fillStyle = PALETTE.windowFrame;
  ctx.fillRect(r.x, r.y + r.h + 2, r.w, 2);
  ctx.fillStyle = color;
  ctx.fillRect(r.x, r.y + r.h + 2, Math.ceil(r.w * left), 2);
}

function drawBoostedWindow(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  w: LitWindow,
  timeMs: number,
): void {
  const since = timeMs - (w.endedAtMs ?? timeMs);
  const cheering = since < CHEER_MS;
  ctx.fillStyle = cheering
    ? PALETTE.windowBoosted
    : mixColor(PALETTE.windowBoosted, PALETTE.windowDark, 0.45);
  ctx.fillRect(r.x, r.y, r.w, r.h);
  const bounce = cheering && Math.floor(since / 120) % 2 === 0 ? -1 : 0;
  drawStudent(
    ctx,
    { ...r, y: r.y + bounce },
    cheering ? STUDENT_CHEERING : STUDENT_WORKING,
    w.variant,
  );
}

function drawBurntWindow(ctx: CanvasRenderingContext2D, r: Rect, w: LitWindow): void {
  ctx.fillStyle = PALETTE.windowBurnt;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  drawStudent(ctx, r, STUDENT_SLUMPED, w.variant);
  // Red X across the window.
  ctx.fillStyle = PALETTE.burnX;
  for (let i = 0; i < 12; i++) {
    const x = r.x + 3 + i;
    ctx.fillRect(x, r.y + 5 + i, 2, 1);
    ctx.fillRect(x, r.y + 16 - i, 2, 1);
  }
}

// ---- HUD ----

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function drawHud(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.fillStyle = PALETTE.hudBg;
  ctx.fillRect(0, 0, GAME_WIDTH, HUD_HEIGHT);
  const style = { color: PALETTE.text, scale: 2, shadow: PALETTE.textShadow };
  drawText(ctx, `FL ${Math.floor(world.climb)}`, 4, 6, style);

  const remaining = world.preset.maxRunMs - world.timeMs;
  const urgent = remaining < 10_000 && Math.floor(world.timeMs / 250) % 2 === 0;
  drawText(ctx, formatTime(remaining), GAME_WIDTH / 2 + 8, 6, {
    ...style,
    align: 'center',
    color: urgent ? PALETTE.accent : PALETTE.text,
  });

  const max = TUNING.legacyMaxBurnouts;
  const left = max - world.burnouts;
  for (let i = 0; i < max; i++) {
    const x = GAME_WIDTH - 4 - (max - i) * 9;
    drawSprite(ctx, HEART, i < left ? HEART_FULL : HEART_EMPTY, x, 8);
  }
}

function drawHint(ctx: CanvasRenderingContext2D, text: string, timeMs: number): void {
  if (Math.floor(timeMs / 400) % 2 === 1) return;
  ctx.fillStyle = PALETTE.hudBg;
  ctx.fillRect(0, HUD_HEIGHT + 4, GAME_WIDTH, 13);
  drawText(ctx, text, GAME_WIDTH / 2, HUD_HEIGHT + 8, {
    color: PALETTE.windowLit,
    align: 'center',
  });
}

function drawGameOver(ctx: CanvasRenderingContext2D, info: NonNullable<Overlay['gameOver']>): void {
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = PALETTE.black;
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  ctx.globalAlpha = 1;
  const cx = GAME_WIDTH / 2;
  const shadow = PALETTE.textShadow;
  drawText(ctx, info.title, cx, 110, {
    color: PALETTE.windowLit,
    scale: 3,
    align: 'center',
    shadow,
  });
  drawText(ctx, `FLOOR ${info.floors}`, cx, 140, {
    color: PALETTE.text,
    scale: 3,
    align: 'center',
    shadow,
  });
  drawText(ctx, `SCORE ~${info.score}`, cx, 168, {
    color: PALETTE.sparkleAlt,
    scale: 2,
    align: 'center',
    shadow,
  });
  if (info.saving) {
    drawText(ctx, 'SAVING...', cx, 200, { color: PALETTE.text, scale: 1, align: 'center' });
  }
}
