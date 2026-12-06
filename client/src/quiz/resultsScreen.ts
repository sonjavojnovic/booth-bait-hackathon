// The 'results' screen: sends POST /api/run/:id/finish (retrying until the server answers),
// then shows the server's score, rank and merch tier card for the booth staff.

import type { FinishRunResponse } from '@allnighter/shared';
import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import type { Screen, ScreenContext } from '../main';
import { api } from '../net/api';
import { backoffMs, errorStatus, sleep, withTimeout } from './retry';
import {
  buildResultsView,
  finishBody,
  INITIAL_RESULTS_STATE,
  isSaving,
  onFinishError,
  onFinishSuccess,
  parseResultsInput,
  savingMessage,
  type ResultsInput,
  type ResultsState,
} from './resultsState';
import { el, injectQuizStyles } from './styles';

/** Longest wait for one finish request before we count it as failed and retry. */
const FINISH_ATTEMPT_MS = 8_000;
const BACKGROUND = '#0b0b1a';

export function createResultsScreen({ router, view }: ScreenContext): Screen {
  let root: HTMLElement | null = null;
  /** Bumped on every enter/leave so an old retry loop stops touching the screen. */
  let session = 0;

  function render(state: ResultsState, input: ResultsInput): void {
    if (!root) return;
    const panel = el('div', 'anq-panel');
    if (state.kind === 'saving') panel.append(...savingContent(state.failures));
    else if (state.kind === 'shown') panel.append(...shownContent(input.runId, state.result));
    else panel.append(...errorContent(state.kind));
    if (state.kind !== 'saving') panel.append(playAgainButton(() => router.go('intro')));
    root.replaceChildren(panel);
  }

  async function saveLoop(input: ResultsInput, mySession: number): Promise<void> {
    let state = INITIAL_RESULTS_STATE;
    render(state, input);
    while (isSaving(state) && mySession === session) {
      try {
        const result = await withTimeout(
          api.finishRun(input.runId, finishBody(input)),
          FINISH_ATTEMPT_MS,
        );
        state = onFinishSuccess(state, result);
      } catch (error) {
        console.warn('Finish failed', error);
        state = onFinishError(state, errorStatus(error));
        if (state.kind === 'saving' && mySession === session) {
          render(state, input);
          await sleep(backoffMs(state.failures - 1));
        }
      }
    }
    if (mySession === session) render(state, input);
  }

  return {
    enter(data) {
      const input = parseResultsInput(data);
      if (!input) {
        router.go('intro'); // Opened without a run (for example a reload).
        return;
      }
      session += 1;
      view.ctx.fillStyle = BACKGROUND;
      view.ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      injectQuizStyles();
      root = el('div', 'anq-layer anq-results');
      document.body.append(root);
      void saveLoop(input, session);
    },
    leave() {
      session += 1;
      root?.remove();
      root = null;
    },
  };
}

function savingContent(failures: number): HTMLElement[] {
  const status = el('p', 'anq-status', savingMessage(failures));
  status.setAttribute('aria-live', 'polite');
  return [el('h2', 'anq-title', 'Run over!'), status];
}

function errorContent(kind: 'rejected' | 'lost'): HTMLElement[] {
  const text =
    kind === 'rejected'
      ? 'That run looked off, try again.'
      : "We couldn't save that run, try again.";
  return [el('h2', 'anq-title', 'Hmm...'), el('p', 'anq-status', text)];
}

function shownContent(runId: string, result: FinishRunResponse): HTMLElement[] {
  const v = buildResultsView(runId, result);
  const nodes: HTMLElement[] = [];
  if (v.banner) nodes.push(el('p', 'anq-banner', v.banner));
  nodes.push(el('h2', 'anq-title', 'Final score'), el('p', 'anq-score', v.score));

  const stats = el('dl', 'anq-stats');
  const rows: Array<[string, string]> = [
    ['Survived', v.survival],
    ['Floor reached', v.floors],
    ['Revival answered right', v.revival],
    ['Rank tonight', v.rank],
  ];
  for (const [label, value] of rows) stats.append(el('dt', '', label), el('dd', '', value));
  nodes.push(stats);

  const card = el('div', `anq-card anq-tier-${v.card.className}`);
  card.append(
    el('span', 'anq-card-label', v.card.label),
    el('span', 'anq-card-tier', v.card.title),
  );
  if (v.card.className !== 'none') {
    card.append(el('span', 'anq-card-show', 'Show this screen at the booth'));
  }
  card.append(el('span', 'anq-code', v.shortCode));
  nodes.push(card);
  return nodes;
}

function playAgainButton(onClick: () => void): HTMLButtonElement {
  const button = el('button', 'anq-btn anq-primary', 'Play again');
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}
