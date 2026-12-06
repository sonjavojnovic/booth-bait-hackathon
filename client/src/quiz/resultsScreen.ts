// The 'results' screen: sends POST /api/run/:id/finish (retrying until the server answers),
// then shows the server's score, rank and merch tier card for the booth staff.
// One run per person: there is no Play again, and nothing here leads back to the intro
// except a reload with no run data (the intro form and the server decide what happens then).

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import type { Screen, ScreenContext } from '../main';
import { api } from '../net/api';
import { ACADEMY_AFTER_SAVING_MS } from './academy';
import { ACADEMY_LOGO_URL, academyCardElement } from './academyView';
import { backoffMs, errorStatus, sleep, withTimeout } from './retry';
import {
  finishBody,
  INITIAL_RESULTS_STATE,
  isSaving,
  onFinishError,
  onFinishSuccess,
  parseResultsInput,
  resultsModel,
  type ResultsInput,
  type ResultsModel,
  type ResultsState,
  type ResultsView,
} from './resultsState';
import { el, injectQuizStyles } from './styles';

/** Longest wait for one finish request before we count it as failed and retry. */
const FINISH_ATTEMPT_MS = 8_000;
const BACKGROUND = '#0b0b1a';

export function createResultsScreen({ router, view }: ScreenContext): Screen {
  let root: HTMLElement | null = null;
  /** Bumped on every enter/leave so an old retry loop stops touching the screen. */
  let session = 0;
  let savingSince = 0;
  let academyTimer: ReturnType<typeof setTimeout> | undefined;

  function render(state: ResultsState, input: ResultsInput): void {
    if (!root) return;
    const model = resultsModel(state, input.runId, {
      savingForMs: Date.now() - savingSince,
      logoUrl: ACADEMY_LOGO_URL,
    });
    const panel = el('div', 'anq-panel');
    panel.append(...content(model));
    if (model.academy) panel.append(academyCardElement(model.academy));
    root.replaceChildren(panel);
  }

  async function saveLoop(input: ResultsInput, mySession: number): Promise<void> {
    let state = INITIAL_RESULTS_STATE;
    savingSince = Date.now();
    // Weak signal: after 5 s of saving, show the Academy card under the saving message.
    academyTimer = setTimeout(() => {
      if (isSaving(state) && mySession === session) render(state, input);
    }, ACADEMY_AFTER_SAVING_MS);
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
    clearTimeout(academyTimer);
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
      clearTimeout(academyTimer);
      root?.remove();
      root = null;
    },
  };
}

function content(model: ResultsModel): HTMLElement[] {
  if (model.kind === 'shown') return shownContent(model.view);
  const status = el('p', 'anq-status', model.kind === 'saving' ? model.status : model.message);
  status.setAttribute('aria-live', 'polite');
  const nodes = [el('h2', 'anq-title', model.title), status];
  if (model.kind === 'problem') nodes.push(el('p', 'anq-code anq-code-center', model.shortCode));
  return nodes;
}

function shownContent(v: ResultsView): HTMLElement[] {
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
  nodes.push(card, el('p', 'anq-closing', v.closing));
  return nodes;
}
