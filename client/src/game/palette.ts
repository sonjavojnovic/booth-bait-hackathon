// All colors used by the game, in one place so the look stays consistent.

export const PALETTE = {
  // Sky
  skyDayTop: '#5fb4ff',
  skyDayBottom: '#bfe6ff',
  skyNightTop: '#0b0b1a',
  skyNightBottom: '#2a1d4f',
  skyDawnBottom: '#a8506a',
  sun: '#ffe36b',
  moon: '#f4f1d0',
  star: '#f4f4f8',
  starDim: '#8a8ab0',

  // City and dorm
  cityFar: '#1b1638',
  cityNear: '#261d4a',
  cityDayFar: '#7f9cc4',
  cityDayNear: '#5b77a3',
  brick: '#4a2f5c',
  brickDark: '#3a2349',
  brickLight: '#5e3c73',
  ledge: '#2b1a38',
  ground: '#1e1a2b',
  sidewalk: '#3b3550',
  door: '#7f52ff',

  // Windows
  windowFrame: '#22162e',
  windowDark: '#141020',
  windowDarkGlint: '#262040',
  windowLit: '#ffd166',
  windowWarm: '#ff9f43',
  windowHot: '#ff4d4d',
  windowBoosted: '#7ff0c8',
  windowBurnt: '#2a2a2a',
  silhouette: '#1a1026',
  laptopGlow: '#9be7ff',
  burnX: '#ff3b3b',

  // Kodee mascot
  kodeeOutline: '#2a1640',
  kodeePurple: '#7f52ff',
  kodeeMagenta: '#c94fd6',
  kodeeOrange: '#ff8a3d',
  kodeeYellow: '#ffc35c',
  white: '#f4f4f8',
  black: '#0b0b1a',

  // Effects and HUD
  sparkle: '#fff7a8',
  sparkleAlt: '#7ff0c8',
  smoke: '#6b6478',
  smokeLight: '#8f879c',
  text: '#f4f4f8',
  textShadow: '#0b0b1a',
  hudBg: '#0b0b1acc',
  heart: '#ff4d6d',
  heartEmpty: '#4a3b5a',
  accent: '#ff8a3d',
} as const;

/** Linear blend between two '#rrggbb' colors. t=0 gives a, t=1 gives b. */
export function mixColor(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const pa = parseHex(a);
  const pb = parseHex(b);
  const ch = (i: number): string =>
    Math.round(pa[i]! + (pb[i]! - pa[i]!) * k)
      .toString(16)
      .padStart(2, '0');
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

function parseHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
