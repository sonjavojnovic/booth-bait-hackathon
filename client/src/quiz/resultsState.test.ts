import { describe, expect, it } from 'vitest';
import type { FinishRunResponse } from '@allnighter/shared';
import {
  buildResultsView,
  finishBody,
  formatSurvival,
  INITIAL_RESULTS_STATE,
  isSaving,
  onFinishError,
  onFinishSuccess,
  parseResultsInput,
  resultsModel,
  revivalLabel,
  savingMessage,
  shortCode,
  closingLine,
  tierCard,
  type ResultsState,
} from './resultsState';
import resultsScreenSource from './resultsScreen.ts?raw';
import { ACADEMY_URL } from './academy';

const SUMMARY = { floors: 12, boosts: 20, misTaps: 1, missedWindows: 2, durationMs: 31_250 };
const INPUT = { runId: 'ab12-cd34-ef56', clientRunId: 'client-1', summary: SUMMARY };

const RESULT: FinishRunResponse = {
  score: 620,
  tier: 'badge',
  rank: 3,
  isLeader: false,
  revivalCorrect: 1,
  floors: 12,
  survivalMs: 31_250,
};

describe('parseResultsInput', () => {
  it('accepts the game handoff and keeps only the summary fields', () => {
    const legacy = { ...INPUT, summary: { ...SUMMARY, clientRunId: 'client-1' }, result: null };
    expect(parseResultsInput(INPUT)).toEqual(INPUT);
    expect(parseResultsInput(legacy)).toEqual(INPUT);
  });

  it('rejects missing or broken data', () => {
    expect(parseResultsInput(undefined)).toBeNull();
    expect(parseResultsInput({ ...INPUT, runId: '' })).toBeNull();
    expect(parseResultsInput({ ...INPUT, clientRunId: 5 })).toBeNull();
    expect(parseResultsInput({ ...INPUT, summary: { ...SUMMARY, floors: -1 } })).toBeNull();
    expect(parseResultsInput({ ...INPUT, summary: { ...SUMMARY, misTaps: NaN } })).toBeNull();
  });

  it('builds the finish body with the run clientRunId', () => {
    expect(finishBody(INPUT)).toEqual({ clientRunId: 'client-1', ...SUMMARY });
  });
});

describe('results state machine', () => {
  it('goes from saving to shown on success', () => {
    const state = onFinishSuccess(INITIAL_RESULTS_STATE, RESULT);
    expect(state).toEqual({ kind: 'shown', result: RESULT });
    expect(isSaving(state)).toBe(false);
  });

  it('keeps saving on network errors, 5xx and 429, counting failures', () => {
    let state: ResultsState = INITIAL_RESULTS_STATE;
    for (const status of [0, 500, 503, 429]) state = onFinishError(state, status);
    expect(state).toEqual({ kind: 'saving', failures: 4 });
    expect(isSaving(state)).toBe(true);
    expect(onFinishSuccess(state, RESULT).kind).toBe('shown');
  });

  it('shows the friendly rejection on 422 and stops on other 4xx', () => {
    expect(onFinishError(INITIAL_RESULTS_STATE, 422)).toEqual({ kind: 'rejected' });
    expect(onFinishError(INITIAL_RESULTS_STATE, 404)).toEqual({ kind: 'lost' });
    expect(onFinishError(INITIAL_RESULTS_STATE, 400)).toEqual({ kind: 'lost' });
  });

  it('ignores late events once the result is shown', () => {
    const shown = onFinishSuccess(INITIAL_RESULTS_STATE, RESULT);
    expect(onFinishError(shown, 500)).toBe(shown);
    expect(onFinishSuccess(shown, { ...RESULT, score: 1 })).toBe(shown);
  });

  it('changes the saving message after a failure', () => {
    expect(savingMessage(0)).toBe('Saving your score...');
    expect(savingMessage(2)).toMatch(/still saving/);
  });
});

describe('results view', () => {
  it('formats the server result', () => {
    expect(buildResultsView(INPUT.runId, RESULT)).toEqual({
      banner: null,
      score: '620',
      survival: '31.3 s',
      floors: '12',
      revival: 'Yes',
      rank: '#3',
      card: { className: 'badge', title: 'Badge', label: 'You won a' },
      shortCode: 'AB12CD',
      closing: 'Thanks for playing! Show this screen at the booth to collect your prize.',
    });
  });

  it('shows the leader banner only for the leader', () => {
    expect(buildResultsView('x', { ...RESULT, isLeader: true, rank: 1 }).banner).toBe(
      "You're #1 tonight!",
    );
  });

  it('labels the revival answer', () => {
    expect(revivalLabel(1)).toBe('Yes');
    expect(revivalLabel(0)).toBe('No');
    expect(revivalLabel(null)).toBe('Not answered');
  });

  it('has a card for every tier and for no tier', () => {
    expect(tierCard('sticker').title).toBe('Sticker');
    expect(tierCard('plush').className).toBe('plush');
    expect(tierCard(null)).toEqual({
      className: 'none',
      title: 'No prize this time',
      label: 'Thanks for playing!',
    });
  });

  it('closes with a booth line, different without a tier', () => {
    expect(closingLine('plush')).toMatch(/collect your prize/);
    expect(closingLine(null)).toBe('Thanks for playing! Come say hi at the booth.');
    expect(buildResultsView('x', { ...RESULT, tier: null }).closing).toBe(closingLine(null));
  });

  it('formats time and short codes', () => {
    expect(formatSurvival(0)).toBe('0.0 s');
    expect(formatSurvival(60_000)).toBe('60.0 s');
    expect(shortCode('3f1e-c4a9-0000')).toBe('3F1EC4');
  });
});

describe('results model (one run per person)', () => {
  const RUN_ID = 'ab12-cd34-ef56';
  const STATES: ResultsState[] = [
    INITIAL_RESULTS_STATE,
    { kind: 'saving', failures: 3 },
    { kind: 'shown', result: RESULT },
    { kind: 'shown', result: { ...RESULT, tier: null } },
    { kind: 'rejected' },
    { kind: 'lost' },
  ];

  it('keeps showing "Saving your score..." while saving', () => {
    expect(resultsModel(INITIAL_RESULTS_STATE, RUN_ID)).toEqual({
      kind: 'saving',
      title: 'Run over!',
      status: 'Saving your score...',
      academy: null,
    });
  });

  it('sends a rejected run to the booth staff with the short code', () => {
    expect(resultsModel({ kind: 'rejected' }, RUN_ID)).toMatchObject({
      kind: 'problem',
      title: 'Hmm...',
      message: 'That run looked off. Please talk to the booth staff.',
      shortCode: 'AB12CD',
    });
    expect(resultsModel({ kind: 'lost' }, RUN_ID)).toMatchObject({
      kind: 'problem',
      message: expect.stringMatching(/talk to the booth staff/) as string,
    });
  });

  it('has no Play again or any other action in any state', () => {
    for (const state of STATES) {
      const model = resultsModel(state, RUN_ID);
      expect(JSON.stringify(model)).not.toMatch(/play again|try again/i);
      expect(model).not.toHaveProperty('actions');
      expect(model).not.toHaveProperty('button');
    }
  });

  it('the screen has no button and only goes to the intro when opened without a run', () => {
    expect(resultsScreenSource).not.toMatch(/'button'|playAgain|Play again'/);
    const goes = resultsScreenSource.match(/router\.go\(/g) ?? [];
    expect(goes).toHaveLength(1);
    expect(resultsScreenSource).toMatch(/if \(!input\) \{\s*router\.go\('intro'\)/);
  });
});

describe('results model: JetBrains Academy card', () => {
  const RUN_ID = 'ab12-cd34-ef56';
  const LOGO = '/assets/jetbrains-academy-text-white.svg';
  const FINAL: Array<[string, ResultsState]> = [
    ['saved with a tier', { kind: 'shown', result: RESULT }],
    ['saved without a tier', { kind: 'shown', result: { ...RESULT, tier: null } }],
    ['rejected (422)', { kind: 'rejected' }],
    ['lost', { kind: 'lost' }],
  ];

  it.each(FINAL)('shows the academy link when %s', (_name, state) => {
    const { academy } = resultsModel(state, RUN_ID, { logoUrl: LOGO });
    expect(academy).not.toBeNull();
    expect(academy?.link).toEqual({
      href: ACADEMY_URL,
      label: 'Explore JetBrains Academy',
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    expect(academy?.showLogo).toBe(true);
  });

  it('shows it under the saving message only after 5 s of saving', () => {
    const saving: ResultsState = { kind: 'saving', failures: 2 };
    expect(resultsModel(saving, RUN_ID, { savingForMs: 4999, logoUrl: LOGO }).academy).toBeNull();
    const later = resultsModel(saving, RUN_ID, { savingForMs: 5000, logoUrl: LOGO });
    expect(later.kind).toBe('saving');
    expect(later.academy?.link.href).toBe(ACADEMY_URL);
  });

  it('falls back to the bold wordmark when the logo URL is empty', () => {
    const { academy } = resultsModel({ kind: 'shown', result: RESULT }, RUN_ID, { logoUrl: '' });
    expect(academy).toMatchObject({ showLogo: false, name: 'JetBrains Academy' });
  });
});
