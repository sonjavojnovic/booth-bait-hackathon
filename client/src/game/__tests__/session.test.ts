import { describe, expect, it } from 'vitest';
import { GLYPHS, GLYPH_HEIGHT, GLYPH_WIDTH, textWidth } from '../font';
import { easeInOut, progress } from '../introScene';
import { retryDelayMs } from '../runApi';
import { checkNickname } from '../session';

describe('checkNickname', () => {
  it('accepts 3-12 characters and trims spaces', () => {
    expect(checkNickname('  Ada  ')).toEqual({ ok: true, value: 'Ada' });
    expect(checkNickname('twelve chars')).toEqual({ ok: true, value: 'twelve chars' });
  });

  it('collapses inner whitespace', () => {
    expect(checkNickname('a   b')).toEqual({ ok: true, value: 'a b' });
  });

  it('rejects too short and too long names', () => {
    expect(checkNickname('ab').ok).toBe(false);
    expect(checkNickname('   ').ok).toBe(false);
    expect(checkNickname('thirteen char').ok).toBe(false);
  });
});

describe('retryDelayMs', () => {
  it('backs off and caps at 5 s', () => {
    expect([0, 1, 2, 3, 10].map(retryDelayMs)).toEqual([1000, 2000, 4000, 5000, 5000]);
  });
});

describe('font', () => {
  it('every glyph is 3x5', () => {
    for (const [ch, rows] of Object.entries(GLYPHS)) {
      expect(rows, ch).toHaveLength(GLYPH_HEIGHT);
      for (const row of rows) expect(row, ch).toMatch(new RegExp(`^[#.]{${GLYPH_WIDTH}}$`));
    }
  });

  it('measures text width', () => {
    expect(textWidth('')).toBe(0);
    expect(textWidth('A')).toBe(3);
    expect(textWidth('AB', 2)).toBe(14);
  });
});

describe('intro timing helpers', () => {
  it('progress maps a time range to 0..1', () => {
    expect(progress(0, 100, 200)).toBe(0);
    expect(progress(150, 100, 200)).toBe(0.5);
    expect(progress(500, 100, 200)).toBe(1);
  });

  it('easeInOut keeps the ends', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBe(0.5);
  });
});
