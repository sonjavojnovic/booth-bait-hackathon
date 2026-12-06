// Visual juice: sparkles, smoke puffs, pop-up texts, red X marks and screen shake.
// Most effects live in "building space": their y moves with the building as the camera
// climbs (screenY = y + climb * FLOOR_HEIGHT). Pass climb = null to pin one to the screen,
// for example the puff at the bottom edge where a missed window left the frame.

import { drawText } from './font';
import { FLOOR_HEIGHT } from './layout';
import { PALETTE } from './palette';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageMs: number;
  lifeMs: number;
  color: string;
  size: number;
  /** Smoke grows and drifts up; sparkles fall with gravity. */
  kind: 'sparkle' | 'smoke';
  /** Pinned to the screen instead of the building. */
  fixed: boolean;
}

interface PopText {
  text: string;
  x: number;
  y: number;
  ageMs: number;
  lifeMs: number;
  color: string;
  fixed: boolean;
}

/** Red X drawn on the screen where a missed window left the frame. */
interface CrossMark {
  x: number;
  y: number;
  ageMs: number;
}

const CROSS_MS = 900;

export interface Effects {
  particles: Particle[];
  pops: PopText[];
  crosses: CrossMark[];
  shakeMs: number;
  shakePower: number;
  /** Red screen flash when a heart is lost, 0..1. */
  flash: number;
  /** The HUD hearts wobble while this is above 0. */
  heartShakeMs: number;
  /** Quick white flash (about one frame) when the speed goes up. */
  speedFlashMs: number;
}

export function createEffects(): Effects {
  return {
    particles: [],
    pops: [],
    crosses: [],
    shakeMs: 0,
    shakePower: 0,
    flash: 0,
    heartShakeMs: 0,
    speedFlashMs: 0,
  };
}

/** Converts a screen y at the given climb into building space; null keeps screen space. */
export function toBuildingY(screenY: number, climb: number | null): number {
  return climb === null ? screenY : screenY - climb * FLOOR_HEIGHT;
}

export function sparkleBurst(fx: Effects, x: number, screenY: number, climb: number): void {
  const y = toBuildingY(screenY, climb);
  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const speed = 30 + Math.random() * 45;
    fx.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 25,
      ageMs: 0,
      lifeMs: 380 + Math.random() * 260,
      color: i % 3 === 0 ? PALETTE.sparkleAlt : PALETTE.sparkle,
      size: Math.random() < 0.3 ? 2 : 1,
      kind: 'sparkle',
      fixed: false,
    });
  }
}

export function smokePuff(fx: Effects, x: number, screenY: number, climb: number | null): void {
  const y = toBuildingY(screenY, climb);
  for (let i = 0; i < 6; i++) {
    fx.particles.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y + (Math.random() - 0.5) * 6,
      vx: (Math.random() - 0.5) * 12,
      vy: -14 - Math.random() * 12,
      ageMs: 0,
      lifeMs: 700 + Math.random() * 400,
      color: i % 2 === 0 ? PALETTE.smoke : PALETTE.smokeLight,
      size: 2 + Math.floor(Math.random() * 2),
      kind: 'smoke',
      fixed: climb === null,
    });
  }
}

export function popText(
  fx: Effects,
  text: string,
  x: number,
  screenY: number,
  climb: number | null,
  color: string = PALETTE.sparkleAlt,
): void {
  const y = toBuildingY(screenY, climb);
  fx.pops.push({ text, x, y, ageMs: 0, lifeMs: 700, color, fixed: climb === null });
}

/** A red X pinned to the screen, for a lit window that left the frame untapped. */
export function crossMark(fx: Effects, x: number, screenY: number): void {
  fx.crosses.push({ x, y: screenY, ageMs: 0 });
}

/** Shakes the HUD hearts after one is lost. */
export function heartShake(fx: Effects): void {
  fx.heartShakeMs = 450;
}

/** A one-frame white flash for a speed-up. */
export function speedFlash(fx: Effects): void {
  fx.speedFlashMs = 17;
}

export function shake(fx: Effects, power: number, ms: number): void {
  fx.shakePower = Math.max(fx.shakePower, power);
  fx.shakeMs = Math.max(fx.shakeMs, ms);
}

export function updateEffects(fx: Effects, dtMs: number): void {
  const dt = dtMs / 1000;
  for (const p of fx.particles) {
    p.ageMs += dtMs;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.kind === 'sparkle') p.vy += 160 * dt;
    else p.vx *= 0.98;
  }
  fx.particles = fx.particles.filter((p) => p.ageMs < p.lifeMs);
  for (const t of fx.pops) t.ageMs += dtMs;
  fx.pops = fx.pops.filter((t) => t.ageMs < t.lifeMs);
  for (const c of fx.crosses) c.ageMs += dtMs;
  fx.crosses = fx.crosses.filter((c) => c.ageMs < CROSS_MS);
  fx.heartShakeMs = Math.max(0, fx.heartShakeMs - dtMs);
  fx.speedFlashMs = Math.max(0, fx.speedFlashMs - dtMs);
  fx.shakeMs = Math.max(0, fx.shakeMs - dtMs);
  if (fx.shakeMs === 0) fx.shakePower = 0;
  fx.flash = Math.max(0, fx.flash - dt * 3);
}

/** Whole-pixel camera offset for the current shake. */
export function shakeOffset(fx: Effects): { x: number; y: number } {
  if (fx.shakeMs <= 0) return { x: 0, y: 0 };
  const p = fx.shakePower;
  return {
    x: Math.round((Math.random() * 2 - 1) * p),
    y: Math.round((Math.random() * 2 - 1) * p),
  };
}

export function drawEffects(ctx: CanvasRenderingContext2D, fx: Effects, climb: number): void {
  const offset = climb * FLOOR_HEIGHT;
  for (const p of fx.particles) {
    const t = p.ageMs / p.lifeMs;
    const size = p.kind === 'smoke' ? p.size + Math.floor(t * 3) : p.size;
    ctx.globalAlpha = p.kind === 'smoke' ? 0.85 * (1 - t) : t > 0.7 ? 0.5 : 1;
    ctx.fillStyle = p.color;
    const y = p.y + (p.fixed ? 0 : offset);
    ctx.fillRect(Math.round(p.x - size / 2), Math.round(y - size / 2), size, size);
  }
  ctx.globalAlpha = 1;
  for (const pop of fx.pops) {
    const t = pop.ageMs / pop.lifeMs;
    const rise = Math.round(14 * Math.sqrt(t));
    // Blink out at the end instead of fading: reads better in pixel art.
    if (t > 0.75 && Math.floor(pop.ageMs / 60) % 2 === 0) continue;
    drawText(ctx, pop.text, pop.x, pop.y + (pop.fixed ? 0 : offset) - rise, {
      color: pop.color,
      align: 'center',
      shadow: PALETTE.textShadow,
    });
  }
  for (const c of fx.crosses) drawCross(ctx, c);
}

function drawCross(ctx: CanvasRenderingContext2D, c: CrossMark): void {
  // Blink in the last third, like the pop texts.
  if (c.ageMs > CROSS_MS * 0.66 && Math.floor(c.ageMs / 80) % 2 === 0) return;
  const x = Math.round(c.x) - 6;
  const y = Math.round(c.y) - 6;
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = PALETTE.windowFrame;
    ctx.fillRect(x + i - 1, y + i, 4, 1);
    ctx.fillRect(x + i - 1, y + 11 - i, 4, 1);
  }
  ctx.fillStyle = PALETTE.burnX;
  for (let i = 0; i < 12; i++) {
    ctx.fillRect(x + i, y + i, 2, 1);
    ctx.fillRect(x + i, y + 11 - i, 2, 1);
  }
}
