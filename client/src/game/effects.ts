// Visual juice: sparkles, smoke puffs, pop-up texts and screen shake.
// Effects live in "building space": their y moves with the building as the camera climbs.
// screenY = y + climb * FLOOR_HEIGHT.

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
}

interface PopText {
  text: string;
  x: number;
  y: number;
  ageMs: number;
  lifeMs: number;
  color: string;
}

export interface Effects {
  particles: Particle[];
  pops: PopText[];
  shakeMs: number;
  shakePower: number;
  /** Red flash on burnout, 0..1. */
  flash: number;
}

export function createEffects(): Effects {
  return { particles: [], pops: [], shakeMs: 0, shakePower: 0, flash: 0 };
}

/** Converts a screen y at the given climb into building space. */
export function toBuildingY(screenY: number, climb: number): number {
  return screenY - climb * FLOOR_HEIGHT;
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
    });
  }
}

export function smokePuff(fx: Effects, x: number, screenY: number, climb: number): void {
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
    });
  }
}

export function popText(
  fx: Effects,
  text: string,
  x: number,
  screenY: number,
  climb: number,
  color: string = PALETTE.sparkleAlt,
): void {
  fx.pops.push({ text, x, y: toBuildingY(screenY, climb), ageMs: 0, lifeMs: 700, color });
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
    ctx.fillRect(Math.round(p.x - size / 2), Math.round(p.y + offset - size / 2), size, size);
  }
  ctx.globalAlpha = 1;
  for (const pop of fx.pops) {
    const t = pop.ageMs / pop.lifeMs;
    const rise = Math.round(14 * Math.sqrt(t));
    // Blink out at the end instead of fading: reads better in pixel art.
    if (t > 0.75 && Math.floor(pop.ageMs / 60) % 2 === 0) continue;
    drawText(ctx, pop.text, pop.x, pop.y + offset - rise, {
      color: pop.color,
      align: 'center',
      shadow: PALETTE.textShadow,
    });
  }
}
