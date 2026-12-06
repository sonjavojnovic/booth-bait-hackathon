import { describe, expect, it } from 'vitest';
import {
  ACADEMY_AFTER_SAVING_MS,
  ACADEMY_URL,
  academyCard,
  showAcademyWhileSaving,
} from './academy';

describe('JetBrains Academy card', () => {
  it('links to the official page with no tracking parameters', () => {
    expect(ACADEMY_URL).toBe('https://www.jetbrains.com/academy/');
    const { link } = academyCard('/logo.svg');
    expect(link.href).toBe(ACADEMY_URL);
    expect(link.href).not.toMatch(/[?#]/);
    expect(link.label).toBe('Explore JetBrains Academy');
  });

  it('opens in a new tab safely', () => {
    const { link } = academyCard('/logo.svg');
    expect(link.target).toBe('_blank');
    expect(link.rel.split(' ')).toContain('noopener');
    expect(link.rel.split(' ')).toContain('noreferrer');
  });

  it('shows the logo with alt text, or the bold wordmark when the logo URL is empty', () => {
    const withLogo = academyCard('/assets/academy.svg');
    expect(withLogo).toMatchObject({ showLogo: true, name: 'JetBrains Academy' });
    expect(academyCard('').showLogo).toBe(false);
    expect(academyCard('   ').showLogo).toBe(false);
    expect(academyCard('').name).toBe('JetBrains Academy');
    expect(academyCard('').tagline).toBe('Keep learning after the hackathon.');
  });

  it('shows while saving only after 5 s', () => {
    expect(ACADEMY_AFTER_SAVING_MS).toBe(5000);
    expect(showAcademyWhileSaving(0)).toBe(false);
    expect(showAcademyWhileSaving(4999)).toBe(false);
    expect(showAcademyWhileSaving(5000)).toBe(true);
  });
});
