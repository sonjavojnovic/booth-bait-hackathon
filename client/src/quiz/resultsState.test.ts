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
  revivalLabel,
  savingMessage,
  shortCode,
  tierCard,
  type ResultsState,
} from './resultsState';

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
    expect(tierCard(null).className).toBe('none');
  });

  it('formats time and short codes', () => {
    expect(formatSurvival(0)).toBe('0.0 s');
    expect(formatSurvival(60_000)).toBe('60.0 s');
    expect(shortCode('3f1e-c4a9-0000')).toBe('3F1EC4');
  });
});
