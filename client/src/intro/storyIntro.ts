// The story intro overlay (S7, visual only): day city -> registration -> Kodee and three
// dialogues -> Start -> day to night -> zoom to the central tower -> hand-off to the game.
//
// The steps live in storyState.ts (pure) and storySession.ts (one start per submit). This
// file builds the DOM, runs the timers and turns taps and timers into events.
// The registration panel is the existing sign-up form (game/signupForm.ts), restyled by
// intro.css, so its fields, validation, consent line and messages stay exactly the same.

import './intro.css';
import type { SignupInput } from '../game/signup';
import { showSignupForm, type SignupForm } from '../game/signupForm';
import { createStorySession, type StorySession } from './storySession';
import type { StoryPhase, StoryState } from './storyState';
import {
  CONNECTING_TEXT,
  DIALOGUE,
  REGISTER_LABEL,
  START_LABEL,
  SUBMIT_LABEL,
  TITLE,
} from './storyText';
import { zoomTarget } from './zoomTarget';

const BASE = '/assets/intro/';
export const INTRO_IMAGES = {
  day: `${BASE}city-day.jpg`,
  night: `${BASE}city-night.jpg`,
  body: `${BASE}kodee-body.png`,
  arm: `${BASE}kodee-arm.png`,
} as const;

const PANEL_FADE_MS = 300;
const PAUSE_BEFORE_KODEE_MS = 1000;
const WALK_IN_MS = 1000;
const WAVE_BEFORE_TALK_MS = 2000;
const DIALOGUE_OUT_MS = 150;
/** Ignore a tap this soon after a dialogue changed (one touch must not skip two boxes). */
const TAP_LOCK_MS = 350;
const NIGHT_MS = 2500;
const ZOOM_MS = 2200;

function loadImage(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

/** Loads every intro image; rejects if any of them fails (the caller falls back). */
export function preloadIntroImages(): Promise<void> {
  return Promise.all(Object.values(INTRO_IMAGES).map(loadImage)).then(() => undefined);
}

export interface StoryDeps {
  /** What the registration panel shows: the saved nickname and the in-memory email. */
  formValues(): SignupInput;
  /** Starts the run (calls startRunWithRetry once). Resolves when the game data is ready. */
  begin(input: SignupInput): Promise<unknown>;
}

export interface StoryIntro {
  /** Builds the overlay. Resolves at hand-off: the run has started and the zoom is done. */
  mount(container: HTMLElement, deps: StoryDeps): Promise<void>;
  /** Removes the overlay, its listeners and timers; with fadeMs it fades out first. */
  unmount(fadeMs?: number): void;
  /** The current phase, or null when not mounted. */
  readonly phase: StoryPhase | null;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent: HTMLElement,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  parent.append(el);
  return el;
}

function image(src: string, className: string, parent: HTMLElement): HTMLImageElement {
  const img = element('img', className, parent);
  img.src = src;
  img.alt = '';
  img.draggable = false;
  return img;
}

/** Forces a style flush so the next class change animates from the current state. */
function reflow(el: HTMLElement): void {
  void el.offsetWidth;
}

/** Changes an element's classes with no transition (used when the story is reset). */
function jump(el: HTMLElement, change: () => void): void {
  el.style.transition = 'none';
  change();
  reflow(el);
  el.style.transition = '';
}

export function createStoryIntro(): StoryIntro {
  let root: HTMLDivElement | null = null;
  let session: StorySession | null = null;
  let form: SignupForm | null = null;
  let formEl: HTMLElement | null = null;
  /** The previous panel while it fades out. */
  let leavingForm: SignupForm | null = null;
  /** The panel fade-out timer: only cleared on unmount (never by a phase or dialogue). */
  const formTimers = new Set<number>();
  let resolveHandoff: (() => void) | null = null;
  /** Timers of the current phase: cleared when the phase changes. */
  const phaseTimers = new Set<number>();
  /** The dialogue cross-fade timer: outlives a phase change, cleared on unmount. */
  const otherTimers = new Set<number>();
  let lastDialogueAt = 0;

  function later(ms: number, fn: () => void, timers = phaseTimers): void {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  }

  function clearTimers(timers: Set<number>): void {
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
  }

  function mount(container: HTMLElement, deps: StoryDeps): Promise<void> {
    unmount();
    document.body.classList.add('story-intro');
    const overlay = element('div', 'story', container);
    root = overlay;

    const city = element('div', 'story-city', overlay);
    image(INTRO_IMAGES.day, 'story-day', city);
    const night = image(INTRO_IMAGES.night, 'story-night', city);

    const title = element('h1', 'story-title', overlay);
    title.textContent = TITLE;

    const kodee = element('div', 'story-kodee', overlay);
    kodee.setAttribute('aria-hidden', 'true');
    const bob = element('div', 'story-kodee-bob', kodee);
    image(INTRO_IMAGES.arm, 'story-arm', bob);
    image(INTRO_IMAGES.body, 'story-body', bob);
    kodee.hidden = true;

    const dialogue = element('p', 'story-dialogue', overlay);
    dialogue.setAttribute('aria-live', 'polite');

    const register = element('button', 'story-btn story-register', overlay);
    register.type = 'button';
    register.textContent = REGISTER_LABEL;

    const start = element('button', 'story-btn story-start', overlay);
    start.type = 'button';
    start.textContent = START_LABEL;
    start.hidden = true;

    const status = element('p', 'story-status', overlay);
    status.textContent = CONNECTING_TEXT;
    status.setAttribute('role', 'status');
    status.hidden = true;

    const story = createStorySession({ begin: deps.begin, onChange: show });
    session = story;

    register.addEventListener('click', () => story.dispatch({ type: 'tapRegister' }));
    start.addEventListener('click', () => story.dispatch({ type: 'start' }));
    overlay.addEventListener('click', (event) => {
      if ((event.target as Element).closest('button')) return;
      if (performance.now() - lastDialogueAt < TAP_LOCK_MS) return;
      story.dispatch({ type: 'tap' });
    });

    // ---- Registration panel (the existing form) ----

    function openForm(state: StoryState): void {
      closeForm(0);
      leavingForm?.remove(); // A quick 409 can arrive while the last panel still fades out.
      leavingForm = null;
      form = showSignupForm(deps.formValues(), (input) => story.submit(input));
      // showSignupForm appends its <form> to <body>: it is the last element there now.
      formEl = document.body.lastElementChild as HTMLElement | null;
      const button = formEl?.querySelector<HTMLButtonElement>('button[type=submit]');
      if (button) button.textContent = SUBMIT_LABEL;
      if (state.notice) form.showNotice(state.notice);
    }

    function closeForm(fadeMs: number): void {
      const current = form;
      const el = formEl;
      form = null;
      formEl = null;
      if (!current) return;
      if (fadeMs <= 0 || !el) {
        current.remove();
        return;
      }
      el.classList.add('story-leaving');
      leavingForm = current;
      later(
        fadeMs,
        () => {
          current.remove();
          if (leavingForm === current) leavingForm = null;
        },
        formTimers,
      );
    }

    // ---- Dialogue ----

    function showDialogue(text: string): void {
      lastDialogueAt = performance.now();
      clearTimers(otherTimers);
      const reveal = (): void => {
        dialogue.textContent = text;
        reflow(dialogue);
        dialogue.classList.add('shown');
      };
      if (dialogue.classList.contains('shown')) {
        dialogue.classList.remove('shown');
        later(DIALOGUE_OUT_MS, reveal, otherTimers);
      } else {
        reveal();
      }
    }

    function hideDialogue(): void {
      clearTimers(otherTimers);
      dialogue.classList.remove('shown');
    }

    // ---- Kodee ----

    function walkIn(): void {
      jump(kodee, () => {
        kodee.hidden = false;
        kodee.className = 'story-kodee';
      });
      kodee.classList.add('walking', 'walk-in');
      later(WALK_IN_MS, () => {
        kodee.classList.remove('walking');
        kodee.classList.add('waving');
        later(WAVE_BEFORE_TALK_MS, () => story.dispatch({ type: 'kodeeArrived' }));
      });
    }

    function walkOut(): void {
      kodee.classList.remove('waving', 'walk-in');
      kodee.classList.add('walking', 'walk-out');
    }

    /** Back to the day city with no Kodee, dialogue or zoom (a failed start). */
    function resetScene(): void {
      jump(kodee, () => {
        kodee.className = 'story-kodee';
        kodee.hidden = true;
      });
      hideDialogue();
      jump(night, () => night.classList.remove('on'));
      jump(city, () => city.classList.remove('zooming'));
      start.hidden = true;
      status.hidden = true;
      title.style.opacity = '';
    }

    // ---- Phases ----

    function show(state: StoryState, previous: StoryState): void {
      if (state.phase === previous.phase) {
        // Same phase, new data (the start answered, or a message for the panel).
        if (state.phase === 'registration' && state.notice) form?.showNotice(state.notice);
        return;
      }
      clearTimers(phaseTimers);
      switch (state.phase) {
        case 'registration':
          if (previous.phase !== 'city') resetScene();
          register.hidden = true;
          city.classList.add('blurred');
          openForm(state);
          break;
        case 'kodeeEnter':
          closeForm(PANEL_FADE_MS);
          city.classList.remove('blurred');
          title.style.opacity = '0';
          later(PANEL_FADE_MS + PAUSE_BEFORE_KODEE_MS, walkIn);
          break;
        case 'dialogue1':
          showDialogue(DIALOGUE[0]);
          break;
        case 'dialogue2':
          kodee.classList.remove('waving');
          showDialogue(DIALOGUE[1]);
          break;
        case 'dialogue3':
          showDialogue(DIALOGUE[2]);
          break;
        case 'startButton':
          hideDialogue();
          later(DIALOGUE_OUT_MS, () => {
            start.hidden = false;
            start.focus({ preventScroll: true });
          });
          break;
        case 'dayToNight':
          start.hidden = true;
          night.classList.add('on');
          walkOut();
          later(NIGHT_MS, () => story.dispatch({ type: 'nightDone' }));
          break;
        case 'zoom': {
          kodee.hidden = true;
          const origin = zoomTarget({ width: overlay.clientWidth, height: overlay.clientHeight });
          city.style.transformOrigin = `${origin.x}px ${origin.y}px`;
          reflow(city);
          city.classList.add('zooming');
          later(ZOOM_MS, () => story.dispatch({ type: 'zoomDone' }));
          break;
        }
        case 'connecting':
          status.hidden = false;
          break;
        case 'handoff':
          status.hidden = true;
          resolveHandoff?.();
          resolveHandoff = null;
          break;
        case 'city':
        case 'done':
          break;
      }
    }

    return new Promise<void>((resolve) => {
      resolveHandoff = resolve;
    });
  }

  function unmount(fadeMs = 0): void {
    clearTimers(phaseTimers);
    clearTimers(otherTimers);
    clearTimers(formTimers);
    session?.dispose();
    session = null;
    form?.remove();
    form = null;
    formEl = null;
    leavingForm?.remove();
    leavingForm = null;
    resolveHandoff = null;
    document.body.classList.remove('story-intro');
    const overlay = root;
    root = null;
    if (!overlay) return;
    if (fadeMs <= 0) {
      overlay.remove();
      return;
    }
    overlay.style.transitionDuration = `${fadeMs}ms`;
    overlay.classList.add('leaving');
    window.setTimeout(() => overlay.remove(), fadeMs);
  }

  return {
    mount,
    unmount,
    get phase() {
      return session?.state.phase ?? null;
    },
  };
}
