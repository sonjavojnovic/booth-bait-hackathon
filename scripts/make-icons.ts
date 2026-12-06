// Generates the PWA icons in client/public/icons/ as pixel-art PNGs (no image libraries).
// Run: npm run icons   (the PNGs are committed, so this is only needed after a design change)

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { repoPath } from './lib/paths';

type Rgb = [number, number, number];

const COLORS: Record<string, Rgb> = {
  '.': [0x0b, 0x0b, 0x1a], // night sky (theme color)
  '*': [0xff, 0xf3, 0xb0], // star
  M: [0xf4, 0xe9, 0xc8], // moon
  B: [0x2a, 0x23, 0x50], // building
  R: [0x3d, 0x33, 0x70], // roof edge
  d: [0x15, 0x11, 0x2e], // dark window
  Y: [0xff, 0xd2, 0x3f], // lit window
  G: [0x7d, 0xf9, 0x9b], // lit window, boosted
};

// 24x24 art: a dorm at night, some windows still lit.
const ART = [
  '........................',
  '..*...............MM....',
  '.................MMM....',
  '.......*.........MM.....',
  '........................',
  '......RRRRRRRRRRRR...*..',
  '......BBBBBBBBBBBB......',
  '......BddBYYBddBBB......',
  '......BddBYYBddBBB......',
  '......BBBBBBBBBBBB......',
  '......BYYBddBGGBBB......',
  '......BYYBddBGGBBB......',
  '......BBBBBBBBBBBB......',
  '......BddBddBYYBBB......',
  '......BddBddBYYBBB......',
  '......BBBBBBBBBBBB......',
  '......BYYBYYBddBBB......',
  '......BYYBYYBddBBB......',
  '......BBBBBBBBBBBB......',
  '......BddBYYBddBBB......',
  '......BddBYYBddBBB......',
  '......BBBBBBBBBBBB......',
  '......BBBBBBBBBBBB......',
  '........................',
];

/** Scales the art to `size` px with nearest-neighbour. `padding` (0..0.5) shrinks it (maskable). */
function render(size: number, padding = 0): Buffer {
  const rgba = Buffer.alloc(size * size * 4);
  const inner = size * (1 - 2 * padding);
  const offset = size * padding;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ax = Math.floor(((x - offset) / inner) * ART.length);
      const ay = Math.floor(((y - offset) / inner) * ART.length);
      const ch = ART[ay]?.[ax] ?? '.';
      const [r, g, b] = COLORS[ch] ?? COLORS['.']!;
      rgba.set([r, g, b, 255], (y * size + x) * 4);
    }
  }
  return encodePng(size, size, rgba);
}

// ---- Minimal PNG encoder ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

export function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function main(): void {
  const dir = repoPath('client/public/icons');
  mkdirSync(dir, { recursive: true });
  const icons: Array<[string, number, number]> = [
    ['icon-192.png', 192, 0],
    ['icon-512.png', 512, 0],
    ['icon-maskable-512.png', 512, 0.1],
    ['apple-touch-icon.png', 180, 0],
    ['favicon-48.png', 48, 0],
  ];
  for (const [name, size, padding] of icons) {
    writeFileSync(join(dir, name), render(size, padding));
    console.log(`wrote client/public/icons/${name}`);
  }
}

main();
