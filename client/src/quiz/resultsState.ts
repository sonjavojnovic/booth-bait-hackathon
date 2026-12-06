// Pure logic for the results screen: input parsing, the saving -> shown state machine
// and the text the screen shows. No DOM here, so it is easy to test.

import type { FinishRunRequest, FinishRunResponse, Tier } from '@allnighter/shared';
import { academyCard, showAcademyWhileSaving, type AcademyCard } from './academy';

/** What the game passes to router.go('results', ...). */
export interface ResultsInput {
  runId: string;
  clientRunId: string;
  summary: Omit<FinishRunRequest, 'clientRunId'>;
}

const SUMMARY_FIELDS = ['floors', 'boosts', 'misTaps', 'missedWindows', 'durationMs'] as const;

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Checks the data from the game; null means "start over at the intro". */
export function parseResultsInput(data: unknown): ResultsInput | null {
  if (typeof data !== 'object' || data === null) return null;
  const { runId, clientRunId, summary } = data as Record<string, unknown>;
  if (typeof runId !== 'string' || runId === '') return null;
  if (typeof clientRunId !== 'string' || clientRunId === '') return null;
  if (typeof summary !== 'object' || summary === null) return null;
  const s = summary as Record<string, unknown>;
  if (!SUMMARY_FIELDS.every((field) => isCount(s[field]))) return null;
  return {
    runId,
    clientRunId,
    summary: {
      floors: s.floors as number,
      boosts: s.boosts as number,
      misTaps: s.misTaps as number,
      missedWindows: s.missedWindows as number,
      durationMs: s.durationMs as number,
    },
  };
}

/** The body for POST /api/run/:id/finish. Same clientRunId every retry (idempotent). */
export function finishBody(input: ResultsInput): FinishRunRequest {
  return { clientRunId: input.clientRunId, ...input.summary };
}

// ---- State machine ----

export type ResultsState =
  /** Waiting for the server; `failures` counts failed tries so far. */
  | { kind: 'saving'; failures: number }
  | { kind: 'shown'; result: FinishRunResponse }
  /** The server said the run is impossible (422). */
  | { kind: 'rejected' }
  /** The server can't take this run (unknown run, bad data): retrying won't help. */
  | { kind: 'lost' };

export const INITIAL_RESULTS_STATE: ResultsState = { kind: 'saving', failures: 0 };

export function onFinishSuccess(state: ResultsState, result: FinishRunResponse): ResultsState {
  return state.kind === 'saving' ? { kind: 'shown', result } : state;
}

/**
 * `status` is the HTTP status, or 0 for a network error or timeout.
 * Retryable failures stay in 'saving' (we keep trying forever, never lose the screen).
 */
export function onFinishError(state: ResultsState, status: number): ResultsState {
  if (state.kind !== 'saving') return state;
  if (status === 422) return { kind: 'rejected' };
  if (status === 0 || status === 429 || status >= 500) {
    return { kind: 'saving', failures: state.failures + 1 };
  }
  return { kind: 'lost' };
}

export function isSaving(state: ResultsState): boolean {
  return state.kind === 'saving';
}

export function savingMessage(failures: number): string {
  return failures === 0 ? 'Saving your score...' : 'Weak signal, still saving your score...';
}

// ---- What the screen shows ----

export interface TierCard {
  /** CSS suffix: anq-tier-<className>. */
  className: Tier | 'none';
  title: string;
  label: string;
}

export interface ResultsView {
  banner: string | null;
  score: string;
  survival: string;
  floors: string;
  revival: string;
  rank: string;
  card: TierCard;
  shortCode: string;
  /** Last line on the screen. There is no Play again: each player gets one run per event. */
  closing: string;
}

/** 42_350 -> "42.3 s" */
export function formatSurvival(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}

export function revivalLabel(revivalCorrect: 0 | 1 | null): string {
  if (revivalCorrect === 1) return 'Yes';
  if (revivalCorrect === 0) return 'No';
  return 'Not answered';
}

/** First 6 letters/digits of the run id, upper case, so staff can find the run in /admin. */
export function shortCode(runId: string): string {
  return runId
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 6)
    .toUpperCase();
}

const TIER_TITLES: Record<Tier, string> = { sticker: 'Sticker', badge: 'Badge', plush: 'Plush' };

export function tierCard(tier: Tier | null): TierCard {
  if (!tier)
    return { className: 'none', title: 'No prize this time', label: 'Thanks for playing!' };
  return { className: tier, title: TIER_TITLES[tier], label: 'You won a' };
}

export function closingLine(tier: Tier | null): string {
  return tier
    ? 'Thanks for playing! Show this screen at the booth to collect your prize.'
    : 'Thanks for playing! Come say hi at the booth.';
}

export function buildResultsView(runId: string, result: FinishRunResponse): ResultsView {
  return {
    banner: result.isLeader ? "You're #1 tonight!" : null,
    score: String(result.score),
    survival: formatSurvival(result.survivalMs),
    floors: String(result.floors),
    revival: revivalLabel(result.revivalCorrect),
    rank: `#${result.rank}`,
    card: tierCard(result.tier),
    shortCode: shortCode(runId),
    closing: closingLine(result.tier),
  };
}

// ---- The whole screen for one state ----

/**
 * Everything the results screen draws, for each state. It has no actions on purpose:
 * one run per person, so there is no Play again and nothing leads back to the intro.
 * The only link is the JetBrains Academy card (opens in a new tab).
 */
export type ResultsModel =
  | { kind: 'saving'; title: string; status: string; academy: AcademyCard | null }
  | { kind: 'shown'; view: ResultsView; academy: AcademyCard }
  | { kind: 'problem'; title: string; message: string; shortCode: string; academy: AcademyCard };

export interface ResultsModelOptions {
  /** How long the score has been saving (only used in the saving state). */
  savingForMs?: number;
  /** Official logo URL; empty shows the bold "JetBrains Academy" text. */
  logoUrl?: string;
}

const PROBLEM_MESSAGES: Record<'rejected' | 'lost', string> = {
  rejected: 'That run looked off. Please talk to the booth staff.',
  lost: "We couldn't save that run. Please talk to the booth staff.",
};

export function resultsModel(
  state: ResultsState,
  runId: string,
  { savingForMs = 0, logoUrl = '' }: ResultsModelOptions = {},
): ResultsModel {
  const academy = academyCard(logoUrl);
  switch (state.kind) {
    case 'saving':
      return {
        kind: 'saving',
        title: 'Run over!',
        status: savingMessage(state.failures),
        academy: showAcademyWhileSaving(savingForMs) ? academy : null,
      };
    case 'shown':
      return { kind: 'shown', view: buildResultsView(runId, state.result), academy };
    default:
      return {
        kind: 'problem',
        title: 'Hmm...',
        message: PROBLEM_MESSAGES[state.kind],
        shortCode: shortCode(runId),
        academy,
      };
  }
}
