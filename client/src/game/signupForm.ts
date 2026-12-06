// HTML overlay with the sign-up form: nickname + email. Real <input>s so phone keyboards,
// autofill and accessibility work; the canvas draws everything else.
// The rules live in signup.ts (tested); this file only wires them to the DOM.
// The email is never stored on the device: it lives in the input and in memory only.

import { canStart, checkEmail, EMAIL_MAX, type FormNotice, type SignupInput } from './signup';
import { checkNickname, NICKNAME_MAX } from './session';

const STYLE_ID = 'allnighter-signup-style';

const CSS = `
.an-form {
  position: fixed; left: 50%; top: 50%; transform: translateX(-50%);
  width: min(84vw, 320px); display: flex; flex-direction: column; gap: 4px;
  font-family: ui-monospace, Menlo, Consolas, monospace; z-index: 10;
}
.an-form label {
  font-size: 13px; color: #f4f4f8; text-align: center; letter-spacing: 1px;
  text-shadow: 0 0 3px #0b0b1a, 1px 1px 0 #0b0b1a, -1px -1px 0 #0b0b1a;
}
.an-form input {
  font: inherit; font-size: 18px; /* >= 16px stops iOS from zooming on focus */
  padding: 8px 10px; border: 3px solid #7f52ff; border-radius: 0;
  background: #0b0b1a; color: #f4f4f8; text-align: center;
  user-select: text; -webkit-user-select: text; touch-action: manipulation;
}
.an-form input[aria-invalid='true'] { border-color: #ff6b6b; }
.an-form button {
  font: inherit; font-size: 20px; font-weight: bold; padding: 10px; margin-top: 4px;
  border: 3px solid #2a1640; border-radius: 0; color: #0b0b1a; cursor: pointer;
  background: linear-gradient(90deg, #7f52ff, #c94fd6 50%, #ff8a3d);
  touch-action: manipulation;
}
.an-form button:active { transform: translateY(2px); }
.an-form button:disabled { filter: grayscale(0.7) brightness(0.6); cursor: default; }
.an-form .an-msg {
  min-height: 16px; font-size: 13px; text-align: center;
  text-shadow: 0 0 3px #0b0b1a, 1px 1px 0 #0b0b1a;
}
.an-form .an-msg.error { color: #ff6b6b; }
.an-form .an-msg.friendly { color: #7ff0c8; }
.an-form .an-msg:not(:empty) { background: #0b0b1acc; padding: 4px 6px; }
.an-form .an-consent {
  font-size: 12px; line-height: 1.35; color: #c9c3e0; text-align: center;
  background: #0b0b1acc; padding: 6px 8px; margin-top: 2px;
}
`;

const CONSENT =
  'We use your email only to contact prize winners. It is never shown on the board and is ' +
  'deleted after the event.';

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

export interface SignupForm {
  /** Shows a message after a start that did not work (see startNotice in signup.ts). */
  showNotice(notice: FormNotice): void;
  setBusy(busy: boolean): void;
  remove(): void;
}

/** A message line under a field: red for errors, calm green for friendly notes. */
function setMessage(el: HTMLElement, text: string, tone: FormNotice['tone'] = 'error'): void {
  el.textContent = text;
  el.className = `an-msg ${tone}`;
}

/** Shows the form. `onSubmit` gets a valid nickname and a valid, trimmed email. */
export function showSignupForm(
  initial: SignupInput,
  onSubmit: (input: SignupInput) => void,
): SignupForm {
  ensureStyle();
  const form = document.createElement('form');
  form.className = 'an-form';
  form.noValidate = true;
  form.innerHTML = `
    <label for="an-nickname">YOUR NICKNAME</label>
    <input id="an-nickname" name="nickname" maxlength="${NICKNAME_MAX}" autocomplete="off"
      autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next"
      aria-describedby="an-nickname-msg" />
    <div id="an-nickname-msg" class="an-msg error" role="alert"></div>
    <label for="an-email">EMAIL</label>
    <input id="an-email" name="email" type="email" inputmode="email" autocomplete="email"
      autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="${EMAIL_MAX}"
      enterkeyhint="go" aria-describedby="an-email-msg" />
    <div id="an-email-msg" class="an-msg error" role="alert"></div>
    <button type="submit">START</button>
    <div class="an-msg error" role="alert" data-form-msg></div>
    <p class="an-consent"></p>`;
  const [nickname, email] = Array.from(form.querySelectorAll('input'));
  const nicknameMsg = form.querySelector<HTMLDivElement>('#an-nickname-msg')!;
  const emailMsg = form.querySelector<HTMLDivElement>('#an-email-msg')!;
  const formMsg = form.querySelector<HTMLDivElement>('[data-form-msg]')!;
  const button = form.querySelector('button')!;
  form.querySelector('.an-consent')!.textContent = CONSENT;
  nickname!.value = initial.nickname;
  email!.value = initial.email;
  let busy = false;

  const refresh = (): void => {
    button.disabled = busy || !canStart(nickname!.value, email!.value);
  };

  /** Inline errors appear once the player leaves a field that is not empty. */
  const validateField = (input: HTMLInputElement, msg: HTMLElement): void => {
    const check = input === nickname ? checkNickname(input.value) : checkEmail(input.value);
    const show = !check.ok && input.value.trim() !== '';
    input.setAttribute('aria-invalid', String(show));
    setMessage(msg, show && !check.ok ? check.error : '');
  };

  for (const [input, msg] of [
    [nickname!, nicknameMsg],
    [email!, emailMsg],
  ] as const) {
    input.addEventListener('input', () => {
      input.setAttribute('aria-invalid', 'false');
      setMessage(msg, '');
      setMessage(formMsg, '');
      refresh();
    });
    input.addEventListener('blur', () => validateField(input, msg));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const nick = checkNickname(nickname!.value);
    const mail = checkEmail(email!.value);
    if (!nick.ok || !mail.ok) {
      validateField(nickname!, nicknameMsg);
      validateField(email!, emailMsg);
      (nick.ok ? email! : nickname!).focus();
      return;
    }
    (document.activeElement as HTMLElement | null)?.blur(); // Closes the phone keyboard.
    onSubmit({ nickname: nick.value, email: mail.value });
  });
  document.body.append(form);
  refresh();

  return {
    showNotice(notice) {
      setMessage(notice.field === 'email' ? emailMsg : formMsg, notice.message, notice.tone);
      if (notice.field === 'email' && notice.tone === 'error') {
        email!.setAttribute('aria-invalid', 'true');
      }
    },
    setBusy(value) {
      busy = value;
      nickname!.disabled = value;
      email!.disabled = value;
      refresh();
    },
    remove() {
      form.remove();
    },
  };
}
