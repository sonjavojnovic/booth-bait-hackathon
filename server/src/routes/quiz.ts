// Owner: S4 revival. The run's one revival question:
//   GET  /api/run/:id/revival         -> the question WITHOUT correctIndex or explain
//   POST /api/run/:id/revival/answer  -> graded on the server, recorded once per run
// The question is picked deterministically from the run seed and stored with
// setRevivalQuestion, so every GET (prefetch, reload) returns the same one.

import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import {
  createRng,
  QUIZ_TOPICS,
  ROUTES,
  type Question,
  type QuestionWithAnswer,
  type QuizTopic,
  type RevivalAnswerResponse,
  type RevivalQuestionResponse,
} from '@allnighter/shared';
import { appState } from '../appState';
import {
  getDb,
  getRevival,
  getRun,
  recordRevivalAnswer,
  RunStateError,
  setRevivalQuestion,
  type Db,
  type RevivalRecord,
} from '../db';
import { rateLimitHook, sendError } from './run';

export interface QuizRoutesOptions {
  db?: Db;
  /** The question pool; defaults to config/quiz.json (tests pass their own). */
  questions?: () => QuestionWithAnswer[];
}

/** Mixed into the seed so the question choice is not tied to the game's spawn pattern. */
const QUESTION_SEED_SALT = 0x51eed;

/**
 * Settings key that admin may set to a JSON array of enabled topics, e.g. ["ide","air"].
 * TODO(S5 admin): not in the contract yet, see docs/CONTRACT_REQUESTS.md. Missing = all topics.
 */
export const QUIZ_TOPICS_SETTING = 'quizTopics';

// ---- Pure logic (tested in quiz.test.ts) ----

/**
 * Picks one question from the pool, the same one for the same seed. Only questions from
 * `enabledTopics` are used; if that leaves nothing, the whole pool is used.
 */
export function pickRevivalQuestion(
  pool: readonly QuestionWithAnswer[],
  seed: number,
  enabledTopics: readonly QuizTopic[] = QUIZ_TOPICS,
): QuestionWithAnswer {
  if (pool.length === 0) throw new Error('The question pool is empty');
  const enabled = pool.filter((q) => enabledTopics.includes(q.topic));
  const candidates = enabled.length > 0 ? enabled : pool;
  const index = Math.floor(createRng((seed ^ QUESTION_SEED_SALT) >>> 0)() * candidates.length);
  return candidates[index]!;
}

/** The question as the client may see it: no correctIndex, no explain, no extra fields. */
export function toPublicQuestion(q: QuestionWithAnswer): Question {
  return { id: q.id, text: q.text, options: [...q.options], topic: q.topic };
}

export function isCorrectAnswer(q: QuestionWithAnswer, answerIndex: number): boolean {
  return answerIndex === q.correctIndex;
}

/** The response for a recorded answer (also used for a repeated POST). */
export function toAnswerResponse(
  q: QuestionWithAnswer,
  record: RevivalRecord,
): RevivalAnswerResponse {
  const correct = record.correct === 1;
  const response: RevivalAnswerResponse = {
    correct,
    correctIndex: q.correctIndex,
    heartsGranted: correct ? 1 : 0,
  };
  if (q.explain) response.explain = q.explain;
  return response;
}

/** Parses a JSON settings value into a list of known topics, or null if unusable. */
export function parseEnabledTopics(value: string | undefined): QuizTopic[] | null {
  if (value === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    const topics = QUIZ_TOPICS.filter((t) => parsed.includes(t));
    return topics.length > 0 ? topics : null;
  } catch {
    return null;
  }
}

type ParsedAnswer = { ok: true; answerIndex: number } | { ok: false; error: string };

export function parseAnswerBody(body: unknown, optionCount: number): ParsedAnswer {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'Missing body' };
  const { clientRunId, answerIndex } = body as Record<string, unknown>;
  if (typeof clientRunId !== 'string' || clientRunId.length === 0 || clientRunId.length > 100) {
    return { ok: false, error: 'clientRunId is required' };
  }
  if (
    typeof answerIndex !== 'number' ||
    !Number.isInteger(answerIndex) ||
    answerIndex < 0 ||
    answerIndex >= optionCount
  ) {
    return { ok: false, error: 'answerIndex is not one of the options' };
  }
  return { ok: true, answerIndex };
}

// ---- Database reads that only this route needs ----

function readEnabledTopics(db: Db): QuizTopic[] {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(QUIZ_TOPICS_SETTING) as
    { value: string } | undefined;
  return parseEnabledTopics(row?.value) ?? [...QUIZ_TOPICS];
}

// ---- Routes ----

function sendRunStateError(reply: FastifyReply, error: RunStateError): FastifyReply {
  if (error.code === 'not_found') return sendError(reply, 404, 'not_found', 'Run not found');
  if (error.code === 'finished') return sendError(reply, 409, 'conflict', 'finished');
  return sendError(reply, 409, 'conflict', 'No revival question was served for this run');
}

const quizRoutes: FastifyPluginAsync<QuizRoutesOptions> = async (app, options) => {
  const db = (): Db => options.db ?? getDb();
  const pool = (): QuestionWithAnswer[] => options.questions?.() ?? appState.config.quiz.questions;
  const findQuestion = (id: string): QuestionWithAnswer | undefined =>
    pool().find((q) => q.id === id);

  app.addHook('onRequest', rateLimitHook);

  app.get<{ Params: { id: string } }>(ROUTES.runRevival, async (request, reply) => {
    const run = getRun(request.params.id, db());
    if (!run) return sendError(reply, 404, 'not_found', 'Run not found');

    const picked = pickRevivalQuestion(pool(), run.seed, readEnabledTopics(db()));
    // Stored only if the run has none yet, so later calls keep the first question.
    const storedId = setRevivalQuestion(run.id, picked.id, db());
    const question = findQuestion(storedId);
    if (!question) {
      request.log.error({ runId: run.id, storedId }, 'stored revival question is not in quiz.json');
      return sendError(reply, 409, 'conflict', 'This question is no longer available');
    }
    const response: RevivalQuestionResponse = { question: toPublicQuestion(question) };
    return response;
  });

  app.post<{ Params: { id: string } }>(ROUTES.runRevivalAnswer, async (request, reply) => {
    const runId = request.params.id;
    if (!getRun(runId, db())) return sendError(reply, 404, 'not_found', 'Run not found');

    const revival = getRevival(runId, db());
    if (!revival) {
      return sendError(reply, 409, 'conflict', 'No revival question was served for this run');
    }
    const question = findQuestion(revival.questionId);
    if (!question) return sendError(reply, 409, 'conflict', 'This question is no longer available');

    // A retried POST gets the first result, even if the run has finished since.
    if (revival.answer !== null) return toAnswerResponse(question, revival);

    const parsed = parseAnswerBody(request.body, question.options.length);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);

    try {
      const correct = isCorrectAnswer(question, parsed.answerIndex);
      const record = recordRevivalAnswer(runId, parsed.answerIndex, correct, db());
      return toAnswerResponse(question, record);
    } catch (error) {
      if (error instanceof RunStateError) return sendRunStateError(reply, error);
      throw error;
    }
  });
};

export default quizRoutes;
