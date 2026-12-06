// Draws the game scene: sky, dorm building, windows, effects, HUD and the overlays
// (hint, out of hearts, "back online" countdown, game over).
// Reads the world, never changes it. Speed is made visible here: speed lines at the screen
// edges, parallax sky and side towers, and above 3x start speed a 1 px camera jitter and a
// brighter window glow. All of that is render-only: taps are hit-tested in world coordinates.

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { drawEffects, shakeOffset, type Effects } from './effects';
import { drawText, textWidth } from './font';
import { starterIndex, windowVariant } from './building';
import {
  BASE_Y,
  BUILDING_LEFT,
  BUILDING_RIGHT,
  BUILDING_WIDTH,
  floorTopY,
  FLOOR_HEIGHT,
  HUD_HEIGHT,
  visibleFloors,
  windowRect,
  type Rect,
} from './layout';
import { formatElapsed, speedMultiplier, targetClimbSpeed, TUNING } from './logic';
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
import {
  currentSpeed,
  floorsReached,
  heartSlots,
  markOf,
  planOf,
  windowState,
  type World,
} from './world';

/** How long a boosted student cheers before going back to work. */
const CHEER_MS = 1200;
/** How long a window flashes red after a tap that cost a heart. */
const MISTAP_FLASH_MS = 350;
/** Speed lines appear above this climb speed (floors per second). */
const SPEED_LINES_FROM = 2.4;
/** Above this climb speed (floors per second): 1 px camera jitter and a brighter glow. */
const FAST_FROM = 3.6;
/** Dawn colours creep in from this floor up (subtle, never full daylight). */
const DAWN_FROM_FLOOR = 100;
const DAWN_FULL_FLOOR = 500;
const DAWN_MAX = 0.6;

/** Cheap integer hash for stable pseudo-random decoration (speed lines, tower windows). */
function hash(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

export interface Overlay {
  /** Shown for the first seconds of a run. */
  hint: string | null;
  /** Hearts are gone and the revival question is open (or about to be). */
  down: boolean;
  /** "BACK ONLINE!" countdown after a correct revival: 1 -> 0, or null. */
  resume: number | null;
  gameOver: { title: string; subtitle: string | null; floors: number; score: number } | null;
  /** Real time since the screen opened: animations keep running while the world waits. */
  clockMs: number;
}

/** How fast the climb is right now in floors per second (0 before start). */
function speedNow(world: World): number {
  return world.started ? currentSpeed(world) : 0;
}

export function renderGame(
  ctx: CanvasRenderingContext2D,
  world: World,
  fx: Effects,
  overlay: Overlay,
): void {
  const speed = speedNow(world);
  const fast = speed >= FAST_FROM && world.phase === 'playing';
  const offset = shakeOffset(fx);
  if (fast && fx.shakeMs <= 0) offset.x += jitter(overlay.clockMs);
  ctx.save();
  ctx.translate(offset.x, offset.y);
  drawBackground(ctx, world, overlay.clockMs);
  drawBuilding(ctx, world, overlay.clockMs, fast);
  drawSpeedLines(ctx, world.climb, speed);
  drawEffects(ctx, fx, world.climb);
  if (!world.started && world.phase === 'playing') drawStarterHint(ctx, world, overlay.clockMs);
  ctx.restore();
  if (world.phase === 'playing') drawStartHint(ctx, world, overlay.clockMs);

  if (fx.flash > 0) {
    ctx.globalAlpha = fx.flash * 0.35;
    ctx.fillStyle = PALETTE.windowHot;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    ctx.globalAlpha = 1;
  }
  if (fx.speedFlashMs > 0) {
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = PALETTE.white;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    ctx.globalAlpha = 1;
  }
  drawHud(ctx, world, fx);
  if (overlay.hint) drawHint(ctx, overlay.hint, world.timeMs);
  if (overlay.down) drawDown(ctx);
  if (overlay.resume !== null) drawResume(ctx, overlay.resume);
  if (overlay.gameOver) drawGameOver(ctx, overlay.gameOver);
}

// ---- Background ----

function drawBackground(ctx: CanvasRenderingContext2D, world: World, clockMs: number): void {
  // High up the night sky slowly warms towards dawn. Tied to height, not to a time limit.
  const height = (floorsReached(world) - DAWN_FROM_FLOOR) / (DAWN_FULL_FLOOR - DAWN_FROM_FLOOR);
  const dawn = Math.max(0, Math.min(1, height)) * DAWN_MAX;
  const sky = skyColors(1, dawn);
  drawSky(ctx, sky.top, sky.bottom);
  const climbPx = world.climb * FLOOR_HEIGHT;
  // Parallax: far stars at 10% of the climb, the city and the side towers at 50%.
  drawStars(ctx, clockMs, 1 - dawn * 0.5, climbPx * 0.1);
  drawMoon(ctx, 150, 34 + Math.min(200, climbPx * 0.03));
  drawSkyline(ctx, BASE_Y + climbPx * 0.5, 1);
  drawSideTowers(ctx, BASE_Y + climbPx * 0.5, climbPx * 0.5);
}

/**
 * Neighbouring towers at both screen edges, behind the dorm, endless upwards. They scroll at
 * half the climb speed, so the climb is felt even when few windows are lit.
 */
function drawSideTowers(ctx: CanvasRenderingContext2D, groundY: number, shiftPx: number): void {
  const width = 10;
  const rowHeight = 8;
  const top = 0;
  const bottom = Math.min(GAME_HEIGHT, Math.round(groundY));
  if (bottom <= top) return;
  const firstRow = Math.floor((top - shiftPx) / rowHeight) - 1;
  const lastRow = Math.ceil((bottom - shiftPx) / rowHeight);
  for (const [side, x0] of [
    [0, 0],
    [1, GAME_WIDTH - width],
  ] as const) {
    ctx.fillStyle = PALETTE.cityNear;
    ctx.fillRect(x0, top, width, bottom - top);
    for (let row = firstRow; row <= lastRow; row++) {
      const h = hash(row * 2 + side);
      if (h % 3 !== 0) continue;
      const y = Math.round(row * rowHeight + shiftPx);
      if (y < top || y + 2 > bottom) continue;
      ctx.fillStyle = h % 2 === 0 ? PALETTE.windowLit : PALETTE.windowWarm;
      ctx.fillRect(x0 + 2 + ((h >>> 4) % 2) * 4, y, 2, 2);
    }
  }
}

/** 1 px horizontal camera jitter, changing a few times a second (render only). */
function jitter(clockMs: number): number {
  return (hash(Math.floor(clockMs / 70)) % 3) - 1;
}

/**
 * Thin streaks rushing down at the left and right screen edges, beside the building's
 * windows (x 1-12 and 167-178). From SPEED_LINES_FROM, denser and longer as speed grows.
 */
function drawSpeedLines(ctx: CanvasRenderingContext2D, climb: number, speed: number): void {
  if (speed < SPEED_LINES_FROM) return;
  const strength = Math.min(1, (speed - SPEED_LINES_FROM) / 1.8);
  const perSide = 3 + Math.round(strength * 7);
  const length = 8 + Math.round(strength * 22);
  const span = GAME_HEIGHT + length;
  const scroll = climb * FLOOR_HEIGHT;
  ctx.globalAlpha = 0.3 + 0.35 * strength;
  ctx.fillStyle = PALETTE.white;
  for (let i = 0; i < perSide; i++) {
    for (const side of [0, 1]) {
      const h = hash(i * 2 + side + 101);
      const x = side === 0 ? 1 + (h % 12) : GAME_WIDTH - 2 - (h % 12);
      const rush = 1.3 + ((h >>> 8) % 8) / 10;
      const y = ((((h >>> 12) % span) + scroll * rush) % span) - length;
      ctx.fillRect(x, Math.round(y), 1, length);
    }
  }
  ctx.globalAlpha = 1;
}

// ---- Building ----

function drawBuilding(
  ctx: CanvasRenderingContext2D,
  world: World,
  clockMs: number,
  fast: boolean,
): void {
  for (const floor of visibleFloors(world.climb)) {
    const top = Math.round(floorTopY(floor, world.climb));
    if (top > GAME_HEIGHT || top + FLOOR_HEIGHT < 0) continue;
    drawFloorBody(ctx, floor, top);
    if (floor === 0) drawLobby(ctx, top, clockMs);
    drawFloorWindows(ctx, world, floor, clockMs, fast);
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

/** The dorm door, its sign and Kodee. The ground floor windows are drawn like any floor. */
function drawLobby(ctx: CanvasRenderingContext2D, top: number, clockMs: number): void {
  const doorX = GAME_WIDTH / 2 - 10;
  ctx.fillStyle = PALETTE.windowFrame;
  ctx.fillRect(doorX - 1, top + 9, 22, 24);
  ctx.fillStyle = PALETTE.windowLit;
  ctx.fillRect(doorX + 1, top + 11, 8, 22);
  ctx.fillRect(doorX + 11, top + 11, 8, 22);
  drawText(ctx, 'DORM', GAME_WIDTH / 2, top + 2, { color: PALETTE.windowLit, align: 'center' });
  // Kodee cheers from the entrance at the start of the run.
  drawKodee(ctx, 103, top + 19, Math.floor(clockMs / 250));
}

function drawStreet(ctx: CanvasRenderingContext2D, streetTop: number): void {
  if (streetTop > GAME_HEIGHT) return;
  ctx.fillStyle = PALETTE.sidewalk;
  ctx.fillRect(0, streetTop, GAME_WIDTH, 5);
  ctx.fillStyle = PALETTE.ground;
  ctx.fillRect(0, streetTop + 5, GAME_WIDTH, GAME_HEIGHT);
}

function drawFloorWindows(
  ctx: CanvasRenderingContext2D,
  world: World,
  floor: number,
  clockMs: number,
  fast: boolean,
): void {
  const { count } = planOf(world, floor);
  for (let index = 0; index < count; index++) {
    const rect = roundRect(windowRect(count, floor, index, world.climb));
    const variant = windowVariant(world.seed, floor, index);
    const state = windowState(world, floor, index);
    if (state === 'lit') drawGlow(ctx, rect, fast);
    ctx.fillStyle = PALETTE.windowFrame;
    ctx.fillRect(rect.x - 1, rect.y - 1, rect.w + 2, rect.h + 2);
    const mark = markOf(world, floor, index);
    if (state === 'dark') drawDarkWindow(ctx, rect, variant);
    else if (state === 'lit') drawLitWindow(ctx, rect, variant, clockMs);
    else if (state === 'boosted') {
      drawBoostedWindow(ctx, rect, variant, world.timeMs - (mark?.boostedAtMs ?? 0));
    } else drawMissedWindow(ctx, rect, variant);
    const sinceMisTap = world.timeMs - (mark?.misTapAtMs ?? -Infinity);
    if (sinceMisTap < MISTAP_FLASH_MS) drawMisTapFlash(ctx, rect, sinceMisTap);
  }
}

function roundRect(r: Rect): Rect {
  return { x: Math.round(r.x), y: Math.round(r.y), w: r.w, h: r.h };
}

/** Warm light spilling onto the bricks around a lit window: lit is readable at a glance. */
function drawGlow(ctx: CanvasRenderingContext2D, r: Rect, bright: boolean): void {
  ctx.globalAlpha = bright ? 0.5 : 0.35;
  ctx.fillStyle = PALETTE.windowWarm;
  ctx.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
  ctx.globalAlpha = 1;
}

function drawDarkWindow(ctx: CanvasRenderingContext2D, r: Rect, variant: number): void {
  ctx.fillStyle = PALETTE.windowDark;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  // Glass glint, and curtains on some windows, so the wall does not look copy-pasted.
  ctx.fillStyle = PALETTE.windowDarkGlint;
  ctx.fillRect(r.x + 2, r.y + 2, 1, 4);
  ctx.fillRect(r.x + 3, r.y + 2, 1, 2);
  if (variant % 3 === 0) {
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

function drawLitWindow(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  variant: number,
  timeMs: number,
): void {
  // Warm light: brighter top, a warmer band at the bottom like a desk lamp.
  ctx.fillStyle = PALETTE.windowLit;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = PALETTE.windowWarm;
  ctx.fillRect(r.x, r.y + r.h - 4, r.w, 4);
  // The laptop screen flickers a little, so lit windows feel alive.
  const typing = Math.floor((timeMs + variant * 37) / 300) % 2 === 0;
  drawStudent(ctx, { ...r, y: r.y + (typing ? 0 : 1) }, STUDENT_WORKING, variant);
}

function drawBoostedWindow(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  variant: number,
  sinceMs: number,
): void {
  const cheering = sinceMs < CHEER_MS;
  ctx.fillStyle = cheering
    ? PALETTE.windowBoosted
    : mixColor(PALETTE.windowBoosted, PALETTE.windowDark, 0.45);
  ctx.fillRect(r.x, r.y, r.w, r.h);
  const bounce = cheering && Math.floor(sinceMs / 120) % 2 === 0 ? -1 : 0;
  drawStudent(
    ctx,
    { ...r, y: r.y + bounce },
    cheering ? STUDENT_CHEERING : STUDENT_WORKING,
    variant,
  );
}

/** Only visible for a moment, when the window is already almost off the screen. */
function drawMissedWindow(ctx: CanvasRenderingContext2D, r: Rect, variant: number): void {
  ctx.fillStyle = PALETTE.windowBurnt;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  drawStudent(ctx, r, STUDENT_SLUMPED, variant);
}

function drawMisTapFlash(ctx: CanvasRenderingContext2D, r: Rect, sinceMs: number): void {
  ctx.globalAlpha = 0.85 * (1 - sinceMs / MISTAP_FLASH_MS);
  ctx.fillStyle = PALETTE.windowHot;
  ctx.fillRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2);
  ctx.globalAlpha = 1;
}

// ---- HUD ----

function drawHud(ctx: CanvasRenderingContext2D, world: World, fx: Effects): void {
  ctx.fillStyle = PALETTE.hudBg;
  ctx.fillRect(0, 0, GAME_WIDTH, HUD_HEIGHT);
  const style = { color: PALETTE.text, scale: 2, shadow: PALETTE.textShadow };
  drawText(ctx, `FL ${Math.floor(world.climb)}`, 4, 6, style);
  // Time played, counting up: there is no time limit.
  drawText(ctx, formatElapsed(world.timeMs), GAME_WIDTH / 2 + 4, 6, { ...style, align: 'center' });
  drawSpeedGauge(ctx, world);

  const slots = heartSlots(world);
  const wobble = fx.heartShakeMs > 0 ? (Math.floor(fx.heartShakeMs / 60) % 2 === 0 ? -1 : 1) : 0;
  for (let i = 0; i < slots; i++) {
    const x = GAME_WIDTH - 4 - (slots - i) * 9 + wobble;
    drawSprite(ctx, HEART, i < world.hearts ? HEART_FULL : HEART_EMPTY, x, 8);
  }
}

/** "X1.0" growing to "X2.3", with a small bar that fills up to the speed cap. */
function drawSpeedGauge(ctx: CanvasRenderingContext2D, world: World): void {
  const multiplier = speedMultiplier(world.preset, world.timeMs);
  const top = TUNING.maxClimbSpeedCap / world.preset.climbSpeedStart;
  const fill = top > 1 ? Math.max(0, Math.min(1, (multiplier - 1) / (top - 1))) : 1;
  const color =
    targetClimbSpeed(world.preset, world.timeMs) >= FAST_FROM ? PALETTE.accent : PALETTE.windowLit;
  const cx = 127;
  drawText(ctx, `X${multiplier.toFixed(1)}`, cx, 5, { color, align: 'center' });
  ctx.fillStyle = PALETTE.windowFrame;
  ctx.fillRect(cx - 8, 13, 16, 3);
  ctx.fillStyle = color;
  ctx.fillRect(cx - 8, 13, Math.max(1, Math.round(16 * fill)), 3);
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

/**
 * Before the first tap: the starter window pulses and a hint with a bobbing arrow points at
 * it, so the player knows where to tap. Nothing moves until then.
 */
function drawStarterHint(ctx: CanvasRenderingContext2D, world: World, clockMs: number): void {
  const plan = planOf(world, 0);
  const index = starterIndex(plan);
  if (index < 0) return;
  const r = roundRect(windowRect(plan.count, 0, index, world.climb));
  const pulse = (Math.sin(clockMs / 160) + 1) / 2;
  ctx.globalAlpha = 0.4 + 0.6 * pulse;
  ctx.fillStyle = PALETTE.white;
  const grow = Math.round(pulse * 2);
  const x = r.x - 3 - grow;
  const y = r.y - 3 - grow;
  const w = r.w + 6 + grow * 2;
  const h = r.h + 6 + grow * 2;
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
  ctx.globalAlpha = 1;

  // The text hint is drawn by drawStartHint (upper middle). Arrow pointing up at the starter
  // window, bobbing.
  const ax = Math.round(r.x + r.w / 2);
  const tip = r.y + r.h + 3 + (Math.floor(clockMs / 250) % 2);
  ctx.fillStyle = PALETTE.windowLit;
  for (let i = 0; i < 4; i++) ctx.fillRect(ax - i, tip + i, 1 + i * 2, 1);
  ctx.fillRect(ax - 1, tip + 4, 3, 4);
}

// S7 hook 2: the start hint. Fades in over 500 ms, fades out in 200 ms after the first tap.
const START_HINT = 'Tap a lit window to start the game';
const START_HINT_FADE_IN_MS = 500;
const START_HINT_FADE_OUT_MS = 200;

/**
 * Opacity of the start hint: fades in with the screen clock, then out over the first
 * 200 ms of play (world.timeMs counts from the first tap). 0 when it is not shown.
 */
export function startHintAlpha(started: boolean, clockMs: number, playMs: number): number {
  const fadeIn = Math.min(1, Math.max(0, clockMs / START_HINT_FADE_IN_MS));
  if (!started) return fadeIn;
  return fadeIn * Math.max(0, 1 - playMs / START_HINT_FADE_OUT_MS);
}

/**
 * The start hint sits in the gap between the window rows of floors 4 and 5 at the start
 * position, so it never covers a window.
 */
function drawStartHint(ctx: CanvasRenderingContext2D, world: World, clockMs: number): void {
  const alpha = startHintAlpha(world.started, clockMs, world.timeMs);
  if (alpha <= 0) return;
  const below = windowRect(1, 4, 0, 0).y;
  const above = windowRect(1, 5, 0, 0);
  // Lit windows have a 2 px frame: the box (7 px) must fit the 10 px left between frames.
  const textY = Math.round((above.y + above.h + below) / 2 - 2);
  const half = Math.ceil(textWidth(START_HINT) / 2) + 3;
  const cx = GAME_WIDTH / 2;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = PALETTE.hudBg;
  ctx.fillRect(cx - half, textY - 1, half * 2, 7);
  drawText(ctx, START_HINT, cx, textY, { color: PALETTE.windowLit, align: 'center' });
  ctx.globalAlpha = 1;
}

function drawGameOver(ctx: CanvasRenderingContext2D, info: NonNullable<Overlay['gameOver']>): void {
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = PALETTE.black;
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  ctx.globalAlpha = 1;
  const cx = GAME_WIDTH / 2;
  const shadow = PALETTE.textShadow;
  drawText(ctx, info.title, cx, 104, {
    color: PALETTE.windowLit,
    scale: 3,
    align: 'center',
    shadow,
  });
  if (info.subtitle) {
    drawText(ctx, info.subtitle, cx, 126, { color: PALETTE.text, align: 'center', shadow });
  }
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
}

function dim(ctx: CanvasRenderingContext2D, alpha: number): void {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = PALETTE.black;
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  ctx.globalAlpha = 1;
}

/** Behind the revival question (the quiz session draws the question itself). */
function drawDown(ctx: CanvasRenderingContext2D): void {
  dim(ctx, 0.55);
  drawText(ctx, 'OUT OF HEARTS!', GAME_WIDTH / 2, 60, {
    color: PALETTE.windowHot,
    scale: 2,
    align: 'center',
    shadow: PALETTE.textShadow,
  });
}

function drawResume(ctx: CanvasRenderingContext2D, left: number): void {
  dim(ctx, 0.35 * left);
  const cx = GAME_WIDTH / 2;
  drawText(ctx, 'BACK ONLINE!', cx, 120, {
    color: PALETTE.windowBoosted,
    scale: 2,
    align: 'center',
    shadow: PALETTE.textShadow,
  });
  drawSprite(ctx, HEART, HEART_FULL, cx - 7, 146, { scale: 2 });
  // Shrinking bar: play resumes when it is empty.
  ctx.fillStyle = PALETTE.windowFrame;
  ctx.fillRect(cx - 30, 166, 60, 3);
  ctx.fillStyle = PALETTE.windowBoosted;
  ctx.fillRect(cx - 30, 166, Math.ceil(60 * left), 3);
}
