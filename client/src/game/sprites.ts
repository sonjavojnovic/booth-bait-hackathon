// Small pixel sprites as string arrays. Each character maps to a color; '.' is transparent.

import { PALETTE } from './palette';

export type Sprite = readonly string[];
export type SpriteColors = Readonly<Record<string, string>>;

/** Draws a sprite with its top-left at (x, y). `flip` mirrors it horizontally. */
export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite,
  colors: SpriteColors,
  x: number,
  y: number,
  options: { flip?: boolean; scale?: number } = {},
): void {
  const scale = options.scale ?? 1;
  const left = Math.round(x);
  const top = Math.round(y);
  sprite.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const color = colors[row[rx]!];
      if (!color) continue;
      const px = options.flip ? row.length - 1 - rx : rx;
      ctx.fillStyle = color;
      ctx.fillRect(left + px * scale, top + ry * scale, scale, scale);
    }
  });
}

export function spriteWidth(sprite: Sprite): number {
  return sprite[0]?.length ?? 0;
}

// ---- Kodee: friendly purple-to-orange mascot ----

export const KODEE_COLORS: SpriteColors = {
  k: PALETTE.kodeeOutline,
  p: PALETTE.kodeePurple,
  m: PALETTE.kodeeMagenta,
  o: PALETTE.kodeeOrange,
  y: PALETTE.kodeeYellow,
  w: PALETTE.white,
  e: PALETTE.black,
};

const KODEE_BODY: Sprite = [
  '....k....k......',
  '...kpk..kpk.....',
  '...kppkkppk.....',
  '..kppppppppk....',
  '.kppwwppwwppk...',
  '.kppwepppweppk..',
  '.kmmwemmmwemk...',
  'kkmmmmmmmmmmk...',
  'kmkmmmkkkmmmk...',
  '.kooommmmmook...',
  '..kooooooook....',
  '..kyyooooyyk....',
  '...kyk..kyk.....',
  '...kk....kk.....',
];

/** Waving right arm, two frames, drawn on top of the body. */
const KODEE_ARM_UP: Sprite = [
  '..............k.',
  '.............kok',
  '............kok.',
  '...........kok..',
  '...........kk...',
];

const KODEE_ARM_SIDE: Sprite = [
  '................',
  '................',
  '................',
  '...........kkk..',
  '...........kook.',
  '............kkk.',
];

export const KODEE_WIDTH = 16;
export const KODEE_HEIGHT = KODEE_BODY.length;

/** Draws Kodee; `wave` alternates the arm (pass a frame counter). */
export function drawKodee(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  wave: number,
  scale = 1,
): void {
  drawSprite(ctx, KODEE_BODY, KODEE_COLORS, x, y, { scale });
  const arm = wave % 2 === 0 ? KODEE_ARM_UP : KODEE_ARM_SIDE;
  drawSprite(ctx, arm, KODEE_COLORS, x, y + 3 * scale, { scale });
}

// ---- Students in windows (16x20 window interior) ----

export const STUDENT_COLORS: SpriteColors = {
  s: PALETTE.silhouette,
  g: PALETTE.laptopGlow,
  d: PALETTE.windowFrame,
};

/** Hunched over a laptop, facing right. */
export const STUDENT_WORKING: Sprite = [
  '................',
  '................',
  '................',
  '................',
  '................',
  '....ss..........',
  '...ssss.........',
  '...ssss.........',
  '....sss.........',
  '..sssssss.......',
  '.sssssssss......',
  '.ssssssssss.g...',
  '.sssssssssss.g..',
  '.ssssssss.ss.g..',
  '.sssssss...sgg..',
  '.sssssss...ggg..',
  'dddddddddddddddd',
  '..d..........d..',
  '..d..........d..',
  '..d..........d..',
];

/** Arms up, celebrating the Air boost. */
export const STUDENT_CHEERING: Sprite = [
  '................',
  '.s.......s......',
  '.s.......s......',
  '.ss.ss..ss......',
  '..ssssss.s......',
  '...ssssss.......',
  '...ssss.........',
  '....ss..........',
  '...ssss.........',
  '..ssssss........',
  '.ssssssss.......',
  '.sssssssss..g...',
  '.ssssssss....g..',
  '.ssssssss....g..',
  '.sssssss....gg..',
  '.sssssss...ggg..',
  'dddddddddddddddd',
  '..d..........d..',
  '..d..........d..',
  '..d..........d..',
];

/** Slumped onto the desk, asleep (burnt out). */
export const STUDENT_SLUMPED: Sprite = [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '..........ss....',
  '..ssss...ssss...',
  '.sssssssssssss..',
  '.ssssssssssssss.',
  '.sssssss........',
  '.sssssss........',
  'dddddddddddddddd',
  '..d..........d..',
  '..d..........d..',
  '..d..........d..',
];

// ---- HUD ----

export const HEART: Sprite = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];

export const HEART_FULL: SpriteColors = { '#': PALETTE.heart };
export const HEART_EMPTY: SpriteColors = { '#': PALETTE.heartEmpty };
