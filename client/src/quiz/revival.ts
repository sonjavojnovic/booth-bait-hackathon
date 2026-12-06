// Revival overlay: when hearts reach 0, one question pops up. Correct = +1 heart, wrong = over.
// The question is prefetched at run start so it shows even with no signal. The answer is
// graded by the server; if the server can't be reached within ~8 s the round ends ('over').
// This never hangs: every path resolves.

import type { Question, RevivalAnswerResponse, RevivalOutcome } from '@allnighter/shared';
import { api } from '../net/api';
import { backoffMs, isRetryable, retryWithinDeadline, sleep, withTimeout } from './retry';
import { browserSessionStorage, createRevivalStore } from './revivalStore';
import { el, injectQuizStyles } from './styles';
import { ARM_MS, WARNING_STEP_MS, warningLabels } from './revivalTiming';

/** Time to answer before the round ends. Starts when the buttons accept taps. */
export const ANSWER_MS = 20_000;
/** How long the answer stays checked before we give up and end the round. */
export const CHECK_TOTAL_MS = 8_000;
const CHECK_ATTEMPT_MS = 3_000;
const CHECK_GAP_MS = 500;
/** How long green/red and the explain line show before the game continues or ends. */
export const REVEAL_MS = 1_200;
/** How long a note ("Time's up!", "Couldn't reach the booth") shows before resolving. */
const NOTE_MS = 1_500;
/** At 0 hearts without a prefetched question, wait at most this long for one. */
const LATE_LOAD_MS = 2_500;
const PREFETCH_ATTEMPT_MS = 5_000;
const PREFETCH_ATTEMPTS = 6;

const store = createRevivalStore(browserSessionStorage());
const pending = new Map<string, Promise<Question | null>>();
const shown = new Map<string, Promise<RevivalOutcome>>();

// ---- Loading the question ----

async function fetchQuestion(runId: string, attempts: number, attemptMs: number) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const { question } = await withTimeout(api.getRevival(runId), attemptMs);
      store.set(runId, question);
      return question;
    } catch (error) {
      if (!isRetryable(error)) return null; // Unknown run etc.: retrying won't help.
      if (attempt < attempts - 1) await sleep(backoffMs(attempt));
    }
  }
  return null;
}

/** Loads the run's revival question at run start, so it can show even offline. */
export function prefetchRevival(runId: string): void {
  if (store.get(runId) || pending.has(runId)) return;
  const request = fetchQuestion(runId, PREFETCH_ATTEMPTS, PREFETCH_ATTEMPT_MS).finally(() =>
    pending.delete(runId),
  );
  pending.set(runId, request);
}

/** The prefetched question, or a short last try (at most `waitMs`). */
async function loadQuestion(runId: string, waitMs: number): Promise<Question | null> {
  const cached = store.get(runId);
  if (cached) return cached;
  const request = pending.get(runId) ?? fetchQuestion(runId, 1, waitMs);
  return Promise.race([request, sleep(waitMs).then(() => null)]);
}

// ---- Answering ----

function sendAnswer(runId: string, answerIndex: number) {
  // showRevival only gets the runId; the server keys the answer on the run, so this id is
  // stable per run and a retried POST is idempotent.
  const body = { clientRunId: `revival-${runId}`, answerIndex };
  return retryWithinDeadline(() => api.answerRevival(runId, body), {
    totalMs: CHECK_TOTAL_MS,
    attemptMs: CHECK_ATTEMPT_MS,
    gapMs: CHECK_GAP_MS,
  });
}

// ---- The overlay ----

interface Overlay {
  root: HTMLElement;
  title: HTMLElement;
  body: HTMLElement;
  status: HTMLElement;
}

function createOverlay(): Overlay {
  injectQuizStyles();
  const root = el('div', 'anq-layer');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  const panel = el('div', 'anq-panel');
  const title = el('h2', 'anq-title', 'Out of hearts!');
  const sub = el('p', 'anq-sub', 'Answer to get one back');
  const body = el('div');
  const status = el('p', 'anq-status');
  status.setAttribute('aria-live', 'polite');
  panel.append(title, sub, body, status);
  root.append(panel);
  document.body.append(root);
  return { root, title, body, status };
}

function startTimerBar(bar: HTMLElement): HTMLElement {
  const fill = el('div', 'anq-timer-fill');
  bar.append(fill);
  void fill.offsetWidth; // Apply the start state first so the transition runs.
  fill.style.transition = `transform ${ANSWER_MS}ms linear`;
  fill.style.transform = 'scaleX(0)';
  return fill;
}

function stopTimerBar(fill: HTMLElement): void {
  fill.style.transform = getComputedStyle(fill).transform;
  fill.style.transition = 'none';
}

function showResult(
  overlay: Overlay,
  buttons: HTMLButtonElement[],
  chosen: number,
  result: RevivalAnswerResponse,
): void {
  buttons.forEach((button, i) => {
    button.classList.remove('anq-chosen');
    if (i === result.correctIndex) button.classList.add('anq-right');
    else if (i === chosen) button.classList.add('anq-wrong');
    else button.classList.add('anq-dim');
  });
  overlay.title.textContent = result.correct ? 'Correct! +1 heart' : 'Not quite!';
  overlay.title.className = `anq-title ${result.correct ? 'anq-good' : 'anq-bad'}`;
  overlay.status.textContent = '';
  if (result.explain) overlay.body.append(el('p', 'anq-explain', result.explain));
}

async function note(overlay: Overlay, text: string): Promise<RevivalOutcome> {
  overlay.status.textContent = text;
  await sleep(NOTE_MS);
  return 'over';
}

/**
 * Warns that a question is coming, with a 3-2-1 countdown. The player was tapping fast in the
 * game, so this stops a reflex tap from landing on an answer. Taps here hit the overlay only.
 */
async function warnQuestionComing(overlay: Overlay): Promise<void> {
  const count = el('p', 'anq-count');
  count.setAttribute('aria-live', 'polite');
  overlay.body.replaceChildren(
    el('p', 'anq-warning', 'Question incoming!'),
    el('p', 'anq-sub', 'Stop tapping. Read it, then pick your answer.'),
    count,
  );
  for (const label of warningLabels()) {
    count.textContent = label;
    await sleep(WARNING_STEP_MS);
  }
  overlay.body.replaceChildren();
}

/** Shows the question; resolves with the player's choice, or null when time ran out. */
async function askQuestion(overlay: Overlay, question: Question) {
  overlay.body.append(el('p', 'anq-question', question.text));
  const bar = el('div', 'anq-timer');
  overlay.body.append(bar);
  const list = el('div', 'anq-options anq-arming');
  const buttons = question.options.map((text) => {
    const button = el('button', 'anq-btn', text);
    button.type = 'button';
    button.disabled = true; // Armed after ARM_MS, so a late reflex tap can't pick an answer.
    list.append(button);
    return button;
  });
  overlay.body.append(list);

  await sleep(ARM_MS);
  list.classList.remove('anq-arming');
  buttons.forEach((b) => (b.disabled = false));
  const fill = startTimerBar(bar);

  return new Promise<{ index: number; buttons: HTMLButtonElement[] } | null>((resolve) => {
    const timer = setTimeout(() => finish(null), ANSWER_MS);
    function finish(index: number | null): void {
      clearTimeout(timer);
      stopTimerBar(fill);
      buttons.forEach((b) => (b.disabled = true));
      resolve(index === null ? null : { index, buttons });
    }
    buttons.forEach((button, index) =>
      button.addEventListener('click', () => {
        button.classList.add('anq-chosen');
        finish(index);
      }),
    );
  });
}

async function runRevival(runId: string, overlay: Overlay): Promise<RevivalOutcome> {
  // The question loads (if it wasn't prefetched) while the warning counts down.
  const [question] = await Promise.all([
    loadQuestion(runId, LATE_LOAD_MS),
    warnQuestionComing(overlay),
  ]);
  if (!question) return note(overlay, "Couldn't reach the booth");

  const choice = await askQuestion(overlay, question);
  if (!choice) return note(overlay, "Time's up!");

  overlay.status.textContent = 'Checking...';
  const answer = await sendAnswer(runId, choice.index);
  if (!answer.ok) return note(overlay, "Couldn't reach the booth");

  showResult(overlay, choice.buttons, choice.index, answer.value);
  await sleep(REVEAL_MS);
  return answer.value.correct ? 'revived' : 'over';
}

/** Shows the revival question and resolves when the player answered (or it timed out). */
export function showRevival(runId: string): Promise<RevivalOutcome> {
  const existing = shown.get(runId);
  if (existing) return existing; // Called twice for one run: same question, same outcome.

  const overlay = createOverlay();
  const outcome = runRevival(runId, overlay)
    .catch((error: unknown) => {
      console.warn('Revival failed, ending the round.', error);
      return 'over' as const;
    })
    .finally(() => overlay.root.remove());
  shown.set(runId, outcome);
  return outcome;
}
