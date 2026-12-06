// HTML overlay with the nickname input. Real <input> so phone keyboards, autocorrect-off
// and accessibility work; the canvas draws everything else.

import { checkNickname, NICKNAME_MAX } from './session';

const STYLE_ID = 'allnighter-nickname-style';

const CSS = `
.an-form {
  position: fixed; left: 50%; top: 60%; transform: translateX(-50%);
  width: min(80vw, 300px); display: flex; flex-direction: column; gap: 8px;
  font-family: ui-monospace, Menlo, Consolas, monospace; z-index: 10;
}
.an-form label { font-size: 14px; color: #f4f4f8; text-align: center; letter-spacing: 1px; }
.an-form input {
  font: inherit; font-size: 20px; /* >= 16px stops iOS from zooming on focus */
  padding: 10px 12px; border: 3px solid #7f52ff; border-radius: 0;
  background: #0b0b1a; color: #f4f4f8; text-align: center;
  user-select: text; -webkit-user-select: text; touch-action: manipulation;
}
.an-form button {
  font: inherit; font-size: 20px; font-weight: bold; padding: 12px;
  border: 3px solid #2a1640; border-radius: 0; color: #0b0b1a; cursor: pointer;
  background: linear-gradient(90deg, #7f52ff, #c94fd6 50%, #ff8a3d);
  touch-action: manipulation;
}
.an-form button:active { transform: translateY(2px); }
.an-form button:disabled { opacity: 0.6; }
.an-form .an-error { min-height: 18px; font-size: 14px; color: #ff6b6b; text-align: center; }
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

export interface NicknameForm {
  showError(message: string): void;
  setBusy(busy: boolean): void;
  remove(): void;
}

/** Shows the form. `onSubmit` gets a valid, trimmed nickname. */
export function showNicknameForm(
  initial: string,
  onSubmit: (nickname: string) => void,
): NicknameForm {
  ensureStyle();
  const form = document.createElement('form');
  form.className = 'an-form';
  form.noValidate = true;
  form.innerHTML = `
    <label for="an-nickname">YOUR NICKNAME</label>
    <input id="an-nickname" name="nickname" maxlength="${NICKNAME_MAX}" autocomplete="off"
      autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" />
    <div class="an-error" role="alert"></div>
    <button type="submit">START</button>`;
  const input = form.querySelector('input')!;
  const error = form.querySelector<HTMLDivElement>('.an-error')!;
  const button = form.querySelector('button')!;
  input.value = initial;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const check = checkNickname(input.value);
    if (!check.ok) {
      error.textContent = check.error;
      input.focus();
      return;
    }
    input.blur(); // Closes the phone keyboard before the intro plays.
    onSubmit(check.value);
  });
  input.addEventListener('input', () => (error.textContent = ''));
  document.body.append(form);

  return {
    showError(message) {
      error.textContent = message;
    },
    setBusy(busy) {
      button.disabled = busy;
      input.disabled = busy;
    },
    remove() {
      form.remove();
    },
  };
}
