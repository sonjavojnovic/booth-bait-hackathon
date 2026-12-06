// Draws the JetBrains Academy card. The only file that imports the logo through Vite.
// The card is dark, so it uses the white wordmark (jetbrains-academy-text.svg is for light).

import academyLogoUrl from './assets/jetbrains-academy-text-white.svg';
import type { AcademyCard } from './academy';
import { el } from './styles';

/** The logo URL Vite gives us ('' if the import is somehow empty: the card shows text). */
export const ACADEMY_LOGO_URL: string = academyLogoUrl ?? '';

function wordmark(name: string): HTMLElement {
  return el('strong', 'anq-academy-word', name);
}

function logo(card: AcademyCard): HTMLElement {
  if (!card.showLogo) return wordmark(card.name);
  const img = el('img', 'anq-academy-logo');
  img.alt = card.name;
  img.src = card.logoUrl;
  img.decoding = 'async';
  // If the file fails to load, swap in the plain bold text (never a broken image).
  img.addEventListener('error', () => img.replaceWith(wordmark(card.name)), { once: true });
  return img;
}

export function academyCardElement(card: AcademyCard): HTMLElement {
  const box = el('section', 'anq-academy');
  box.setAttribute('aria-label', card.name);
  const link = el('a', 'anq-btn anq-academy-link', card.link.label);
  link.href = card.link.href;
  link.target = card.link.target;
  link.rel = card.link.rel;
  box.append(logo(card), el('p', 'anq-academy-tagline', card.tagline), link);
  return box;
}
