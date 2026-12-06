// The JetBrains Academy card on the results screen (pure view model, tested).
// Brand rules: the official logo file is shown as-is (no recolour, crop, stretch or animation).

/** Official JetBrains Academy page (checked 2026-12-06). No tracking parameters. */
export const ACADEMY_URL = 'https://www.jetbrains.com/academy/';

/** While the score is still saving, show the card once saving has taken this long. */
export const ACADEMY_AFTER_SAVING_MS = 5_000;

export const ACADEMY_NAME = 'JetBrains Academy';

export interface AcademyLink {
  href: string;
  label: string;
  target: '_blank';
  rel: string;
}

export interface AcademyCard {
  /** URL of the official logo file; empty means "show the bold text instead". */
  logoUrl: string;
  showLogo: boolean;
  /** alt text of the logo, and the bold text shown when there is no logo. */
  name: string;
  tagline: string;
  link: AcademyLink;
}

export function academyCard(logoUrl: string): AcademyCard {
  return {
    logoUrl,
    showLogo: logoUrl.trim() !== '',
    name: ACADEMY_NAME,
    tagline: 'Keep learning after the hackathon.',
    link: {
      href: ACADEMY_URL,
      label: 'Explore JetBrains Academy',
      target: '_blank',
      rel: 'noopener noreferrer',
    },
  };
}

/** The card shows in every final state, and while saving only after a slow 5 s. */
export function showAcademyWhileSaving(savingForMs: number): boolean {
  return savingForMs >= ACADEMY_AFTER_SAVING_MS;
}
