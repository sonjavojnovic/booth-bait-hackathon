// CSS for the revival overlay and the results screen, injected once.
// Colors come from the game palette (client/src/game/palette.ts) so the HTML matches the pixel art.

const STYLE_ID = 'allnighter-quiz-style';

const CSS = `
.anq-layer {
  position: fixed; inset: 0; z-index: 20;
  display: flex; align-items: center; justify-content: center;
  padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom));
  box-sizing: border-box; overflow-y: auto;
  background: rgba(11, 11, 26, 0.82);
  font-family: ui-monospace, Menlo, Consolas, monospace; color: #f4f4f8;
  touch-action: manipulation; -webkit-tap-highlight-color: transparent;
}
.anq-panel {
  width: min(100%, 420px); box-sizing: border-box; margin: auto;
  display: flex; flex-direction: column; gap: 12px; padding: 16px;
  background: #1b1638; border: 4px solid #f4f4f8;
  box-shadow: 0 0 0 4px #0b0b1a, 6px 6px 0 4px #7f52ff;
  image-rendering: pixelated;
}
.anq-title {
  margin: 0; text-align: center; font-size: 20px; font-weight: bold;
  letter-spacing: 1px; text-transform: uppercase; color: #ffd166;
  text-shadow: 2px 2px 0 #0b0b1a;
}
.anq-sub { margin: 0; text-align: center; font-size: 14px; color: #8a8ab0; }
.anq-question { margin: 4px 0 0; font-size: 18px; line-height: 1.35; font-weight: bold; }
.anq-timer { height: 10px; background: #0b0b1a; border: 2px solid #4a3b5a; }
.anq-timer-fill { height: 100%; width: 100%; background: #ff8a3d; transform-origin: left center; }
.anq-options { display: flex; flex-direction: column; gap: 10px; }
.anq-options.anq-arming { opacity: 0.5; }
.anq-warning { margin: 8px 0 0; text-align: center; font-size: 22px; font-weight: bold; color: #ff8a3d;
  text-transform: uppercase; text-shadow: 2px 2px 0 #0b0b1a; }
.anq-count { margin: 4px 0; text-align: center; font-size: 64px; font-weight: bold; color: #ffd166;
  text-shadow: 4px 4px 0 #0b0b1a; }
.anq-btn {
  font: inherit; font-size: 17px; font-weight: bold; text-align: left;
  min-height: 56px; padding: 12px 14px; cursor: pointer;
  color: #0b0b1a; background: #f4f4f8; border: 3px solid #0b0b1a;
  box-shadow: 4px 4px 0 #0b0b1a; touch-action: manipulation;
}
.anq-btn:active:not(:disabled) { transform: translate(2px, 2px); box-shadow: 2px 2px 0 #0b0b1a; }
.anq-btn:disabled { cursor: default; }
.anq-btn.anq-chosen { background: #ffd166; }
.anq-btn.anq-right { background: #7ff0c8; }
.anq-btn.anq-wrong { background: #ff4d6d; color: #f4f4f8; }
.anq-btn.anq-dim { opacity: 0.45; }
.anq-status { min-height: 20px; margin: 0; text-align: center; font-size: 15px; color: #f4f4f8; }
.anq-explain { margin: 0; font-size: 14px; line-height: 1.4; color: #bfe6ff; }
.anq-good { color: #7ff0c8; }
.anq-bad { color: #ff4d6d; }

.anq-results .anq-panel { gap: 10px; }
.anq-banner {
  margin: 0; padding: 8px; text-align: center; font-weight: bold; font-size: 18px;
  color: #0b0b1a; background: #ffd166; border: 3px solid #0b0b1a;
}
.anq-stats { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; margin: 0; font-size: 15px; }
.anq-stats dt { color: #8a8ab0; }
.anq-stats dd { margin: 0; text-align: right; font-weight: bold; }
.anq-score { text-align: center; font-size: 40px; font-weight: bold; color: #ffd166; margin: 0;
  text-shadow: 3px 3px 0 #0b0b1a; }
.anq-card {
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 12px;
  color: #0b0b1a; border: 4px solid #0b0b1a; box-shadow: 4px 4px 0 #0b0b1a;
}
.anq-card.anq-tier-sticker { background: #bfe6ff; }
.anq-card.anq-tier-badge { background: #ffc35c; }
.anq-card.anq-tier-plush { background: #c94fd6; color: #f4f4f8; }
.anq-card.anq-tier-none { background: #4a3b5a; color: #f4f4f8; }
.anq-card-label { font-size: 13px; letter-spacing: 1px; text-transform: uppercase; }
.anq-card-tier { font-size: 30px; font-weight: bold; text-transform: uppercase; }
.anq-card-show { font-size: 16px; font-weight: bold; text-align: center; }
.anq-code { font-size: 24px; font-weight: bold; letter-spacing: 4px;
  padding: 2px 10px; background: #f4f4f8; color: #0b0b1a; border: 2px solid #0b0b1a; }
.anq-code-center { align-self: center; margin: 0; }
.anq-closing { margin: 4px 0 0; text-align: center; font-size: 16px; font-weight: bold; line-height: 1.4; }
.anq-academy {
  display: flex; flex-direction: column; align-items: center; gap: 8px; margin-top: 6px;
  padding: 12px; background: #2B0433; border: 3px solid #7455F0; box-shadow: 4px 4px 0 #0b0b1a;
}
/* Official logo, shown as-is: fixed height, natural aspect ratio, never stretched. */
.anq-academy-logo { display: block; height: 30px; width: auto; max-width: 100%; object-fit: contain; }
.anq-academy-word { font-size: 20px; font-weight: bold; color: #ffffff; }
.anq-academy-tagline { margin: 0; text-align: center; font-size: 14px; color: #ffffff; }
.anq-btn.anq-academy-link {
  display: flex; align-items: center; justify-content: center; box-sizing: border-box;
  width: 100%; min-height: 48px; text-align: center; text-decoration: none;
  color: #2B0433; background: #EEEB50;
}
.anq-btn.anq-academy-link:focus-visible { outline: 3px solid #ffffff; outline-offset: 2px; }
`;

export function injectQuizStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/** Small DOM helper: an element with a class and optional text (text is never parsed as HTML). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
