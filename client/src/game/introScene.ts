// Drawing for the intro: city skyline, the dorm, Kodee waving, title and caption.
// The day-to-night fade and the zoom into the dorm are driven by plain numbers (0..1).

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { drawText, textWidth } from './font';
import { BASE_Y } from './layout';
import { clamp } from './logic';
import { mixColor, PALETTE } from './palette';
import { createStream, STREAM } from './rng';
import { drawMoon, drawSky, drawSkyline, drawStars, drawSun, skyColors } from './scenery';
import { drawKodee, KODEE_HEIGHT } from './sprites';

export const INTRO_GROUND_Y = 272;
const DORM = { x: 62, w: 56, top: 128 };

export interface IntroFrame {
  timeMs: number;
  /** 0 = day, 1 = night. */
  night: number;
  /** 0 = whole city, 1 = zoomed into the dorm's ground floor. */
  zoom: number;
  showTitle: boolean;
  caption: string | null;
  status: string | null;
}

/** Smooth 0..1 ease in and out. */
export function easeInOut(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** Maps time in a range [from, to] to 0..1. */
export function progress(timeMs: number, from: number, to: number): number {
  return clamp((timeMs - from) / (to - from), 0, 1);
}

export function drawIntro(ctx: CanvasRenderingContext2D, f: IntroFrame): void {
  const z = easeInOut(f.zoom);
  ctx.save();
  // Zoom around the dorm's front door, moving it down to where the game's street is.
  const focusX = DORM.x + DORM.w / 2;
  const scale = 1 + 3 * z;
  ctx.translate(focusX, INTRO_GROUND_Y + (BASE_Y - INTRO_GROUND_Y) * z);
  ctx.scale(scale, scale);
  ctx.translate(-focusX, -INTRO_GROUND_Y);
  drawCity(ctx, f);
  ctx.restore();

  if (f.zoom > 0.75) {
    ctx.globalAlpha = (f.zoom - 0.75) * 4;
    ctx.fillStyle = PALETTE.black;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    ctx.globalAlpha = 1;
  }
  if (f.showTitle) drawTitle(ctx, f.timeMs);
  if (f.caption) drawCaption(ctx, f.caption, f.timeMs);
  if (f.status) drawStatus(ctx, f.status, f.timeMs);
}

function drawCity(ctx: CanvasRenderingContext2D, f: IntroFrame): void {
  const sky = skyColors(f.night);
  drawSky(ctx, sky.top, sky.bottom);
  drawStars(ctx, f.timeMs, (f.night - 0.4) / 0.6);
  // Sun sets while the moon rises.
  if (f.night < 0.9) drawSun(ctx, 140, 66 + f.night * 200);
  if (f.night > 0.3) drawMoon(ctx, 24, 70 - (f.night - 0.3) * 60);
  drawSkyline(ctx, INTRO_GROUND_Y, f.night);
  drawDorm(ctx, f.night);
  // Street.
  ctx.fillStyle = mixColor('#6d6a80', PALETTE.sidewalk, f.night);
  ctx.fillRect(-200, INTRO_GROUND_Y, GAME_WIDTH + 400, 6);
  ctx.fillStyle = mixColor('#4a4760', PALETTE.ground, f.night);
  ctx.fillRect(-200, INTRO_GROUND_Y + 6, GAME_WIDTH + 400, 200);
  // Kodee waves from the dorm roof (clear of the nickname form below).
  drawKodee(
    ctx,
    DORM.x + DORM.w / 2 - 15,
    DORM.top - 3 - KODEE_HEIGHT * 2,
    Math.floor(f.timeMs / 220),
    2,
  );
}

function drawDorm(ctx: CanvasRenderingContext2D, night: number): void {
  const { x, w, top } = DORM;
  ctx.fillStyle = mixColor('#9a6b8f', PALETTE.brick, night);
  ctx.fillRect(x, top, w, INTRO_GROUND_Y - top);
  ctx.fillStyle = mixColor('#7d5274', PALETTE.ledge, night);
  ctx.fillRect(x - 2, top - 3, w + 4, 3);
  drawText(ctx, 'DORM', x + w / 2, top + 3, {
    color: night > 0.5 ? PALETTE.windowLit : PALETTE.white,
    align: 'center',
  });
  // Windows: more of them light up as night falls (the all-nighter begins).
  const rng = createStream(7, STREAM.decor);
  for (let wy = top + 12; wy < INTRO_GROUND_Y - 16; wy += 10) {
    for (let col = 0; col < 4; col++) {
      const wx = x + 5 + col * 13;
      const lit = rng() < night * 0.75;
      ctx.fillStyle = lit ? PALETTE.windowLit : mixColor('#bcd8f0', PALETTE.windowDark, night);
      ctx.fillRect(wx, wy, 7, 6);
    }
  }
  // Door.
  ctx.fillStyle = PALETTE.windowFrame;
  ctx.fillRect(x + w / 2 - 5, INTRO_GROUND_Y - 12, 10, 12);
  ctx.fillStyle = PALETTE.windowLit;
  ctx.fillRect(x + w / 2 - 4, INTRO_GROUND_Y - 11, 3, 11);
  ctx.fillRect(x + w / 2 + 1, INTRO_GROUND_Y - 11, 3, 11);
}

function drawTitle(ctx: CanvasRenderingContext2D, timeMs: number): void {
  const bob = Math.round(Math.sin(timeMs / 300));
  const shadow = PALETTE.kodeeOutline;
  // Gradient-ish title: each half in a different color.
  const title = 'ALL-NIGHTER';
  const scale = 3;
  const left = Math.round(GAME_WIDTH / 2 - textWidth(title, scale) / 2);
  drawText(ctx, 'ALL-', left, 24 + bob, { color: PALETTE.kodeePurple, scale, shadow });
  drawText(ctx, 'NIGHTER', left + textWidth('ALL-', scale) + scale, 24 + bob, {
    color: PALETTE.kodeeOrange,
    scale,
    shadow,
  });
  drawText(ctx, 'KEEP THE DORM AWAKE', GAME_WIDTH / 2, 48, {
    color: PALETTE.white,
    align: 'center',
    shadow: PALETTE.textShadow,
  });
}

function drawCaption(ctx: CanvasRenderingContext2D, text: string, timeMs: number): void {
  // Typewriter effect.
  const shown = text.slice(0, Math.floor(timeMs / 45));
  drawText(ctx, shown, GAME_WIDTH / 2 - textWidth(text) / 2, 60, {
    color: PALETTE.white,
    shadow: PALETTE.textShadow,
  });
}

function drawStatus(ctx: CanvasRenderingContext2D, text: string, timeMs: number): void {
  if (Math.floor(timeMs / 500) % 2 === 1) return;
  drawText(ctx, text, GAME_WIDTH / 2, GAME_HEIGHT / 2 - 4, {
    color: PALETTE.windowLit,
    scale: 1,
    align: 'center',
    shadow: PALETTE.textShadow,
  });
}
