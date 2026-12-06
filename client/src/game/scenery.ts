// Backgrounds shared by the intro and the game: sky, stars, sun/moon and the city skyline.

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { mixColor, PALETTE } from './palette';
import { createStream, randInt, STREAM } from './rng';

/** Fixed decoration seed: the skyline looks the same for everyone. */
const DECOR_SEED = 2026;

interface Star {
  x: number;
  y: number;
  bright: boolean;
  phase: number;
}

interface SkylineBuilding {
  x: number;
  w: number;
  h: number;
  /** Window lights seeded per building. */
  windowSeed: number;
}

function makeStars(): Star[] {
  const rng = createStream(DECOR_SEED, STREAM.decor);
  return Array.from({ length: 60 }, () => ({
    x: Math.floor(rng() * GAME_WIDTH),
    y: Math.floor(rng() * GAME_HEIGHT),
    bright: rng() < 0.3,
    phase: rng() * Math.PI * 2,
  }));
}

function makeSkyline(salt: number, minH: number, maxH: number): SkylineBuilding[] {
  const rng = createStream(DECOR_SEED + salt, STREAM.decor);
  const buildings: SkylineBuilding[] = [];
  for (let x = -6; x < GAME_WIDTH + 6;) {
    const w = randInt(rng, 14, 30);
    buildings.push({ x, w, h: randInt(rng, minH, maxH), windowSeed: randInt(rng, 0, 1e6) });
    x += w + randInt(rng, 0, 3);
  }
  return buildings;
}

const STARS = makeStars();
const FAR_SKYLINE = makeSkyline(1, 40, 90);
const NEAR_SKYLINE = makeSkyline(2, 25, 60);

/** Vertical sky gradient in a few hard bands (pixel-art style dithering-free bands). */
export function drawSky(ctx: CanvasRenderingContext2D, top: string, bottom: string): void {
  const bands = 8;
  const bandHeight = Math.ceil(GAME_HEIGHT / bands);
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = mixColor(top, bottom, i / (bands - 1));
    ctx.fillRect(0, i * bandHeight, GAME_WIDTH, bandHeight);
  }
}

/** night: 0 = day, 1 = night. dawn: 0..1 warms the bottom of the night sky. */
export function skyColors(night: number, dawn = 0): { top: string; bottom: string } {
  const nightBottom = mixColor(PALETTE.skyNightBottom, PALETTE.skyDawnBottom, dawn);
  return {
    top: mixColor(PALETTE.skyDayTop, PALETTE.skyNightTop, night),
    bottom: mixColor(PALETTE.skyDayBottom, nightBottom, night),
  };
}

/** Twinkling stars. `visibility` 0..1 fades them in, `shiftY` scrolls them (parallax). */
export function drawStars(
  ctx: CanvasRenderingContext2D,
  timeMs: number,
  visibility: number,
  shiftY = 0,
): void {
  if (visibility <= 0) return;
  for (const star of STARS) {
    // Each star appears at its own moment as visibility rises.
    if (star.phase / (Math.PI * 2) > visibility) continue;
    const twinkle = Math.sin(timeMs / 400 + star.phase) > 0.6;
    ctx.fillStyle = star.bright && !twinkle ? PALETTE.star : PALETTE.starDim;
    const y = (((star.y + shiftY) % GAME_HEIGHT) + GAME_HEIGHT) % GAME_HEIGHT;
    ctx.fillRect(star.x, Math.floor(y), 1, 1);
  }
}

export function drawMoon(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = PALETTE.moon;
  ctx.fillRect(x + 2, y, 6, 10);
  ctx.fillRect(x, y + 2, 10, 6);
  ctx.fillRect(x + 1, y + 1, 8, 8);
  // Crescent shadow.
  ctx.fillStyle = PALETTE.skyNightTop;
  ctx.fillRect(x + 5, y + 1, 4, 6);
  ctx.fillRect(x + 6, y, 3, 1);
}

export function drawSun(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = PALETTE.sun;
  ctx.fillRect(x + 3, y, 8, 14);
  ctx.fillRect(x, y + 3, 14, 8);
  ctx.fillRect(x + 1, y + 1, 12, 12);
}

function drawSkylineLayer(
  ctx: CanvasRenderingContext2D,
  buildings: SkylineBuilding[],
  groundY: number,
  color: string,
  lights: number,
): void {
  for (const b of buildings) {
    ctx.fillStyle = color;
    ctx.fillRect(b.x, groundY - b.h, b.w, b.h);
    if (lights <= 0) continue;
    const rng = createStream(b.windowSeed, STREAM.decor);
    for (let wy = groundY - b.h + 4; wy < groundY - 4; wy += 6) {
      for (let wx = b.x + 3; wx < b.x + b.w - 3; wx += 5) {
        if (rng() > lights * 0.35) continue;
        ctx.fillStyle = rng() < 0.5 ? PALETTE.windowLit : PALETTE.windowWarm;
        ctx.fillRect(wx, wy, 2, 2);
      }
    }
  }
}

/** Two-layer city skyline standing on `groundY`. night 0..1 blends colors and turns lights on. */
export function drawSkyline(ctx: CanvasRenderingContext2D, groundY: number, night: number): void {
  const far = mixColor(PALETTE.cityDayFar, PALETTE.cityFar, night);
  const near = mixColor(PALETTE.cityDayNear, PALETTE.cityNear, night);
  drawSkylineLayer(ctx, FAR_SKYLINE, groundY - 8, far, night * 0.7);
  drawSkylineLayer(ctx, NEAR_SKYLINE, groundY, near, night);
}
