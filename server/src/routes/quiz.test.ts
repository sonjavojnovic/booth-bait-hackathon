import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  QuestionWithAnswer,
  RevivalAnswerResponse,
  RevivalQuestionResponse,
} from '@allnighter/shared';
import { loadConfig, quizConfigSchema } from '@allnighter/shared/config';
import { initAppState } from '../appState';
import { createRunOnce, finishRunOnce, getCurrentEvent, getRevival, openDb, type Db } from '../db';
import { paths } from '../paths';
import quizRoutes, {
  isCorrectAnswer,
  parseAnswerBody,
  parseEnabledTopics,
  pickRevivalQuestion,
  QUIZ_TOPICS_SETTING,
  toPublicQuestion,
} from './quiz';
import { apiRateLimiter } from './run';

const POOL: QuestionWithAnswer[] = [
  {
    id: 'a1',
    topic: 'air',
    text: 'A1?',
    options: ['x', 'y', 'z'],
    correctIndex: 1,
    explain: 'A1!',
  },
  { id: 'a2', topic: 'air', text: 'A2?', options: ['x', 'y', 'z'], correctIndex: 0 },
  {
    id: 'l1',
    topic: 'student-license',
    text: 'L1?',
    options: ['x', 'y', 'z', 'w'],
    correctIndex: 3,
  },
  {
    id: 'i1',
    topic: 'ide',
    text: 'I1?',
    options: ['x', 'y', 'z'],
    correctIndex: 2,
    explain: 'I1!',
  },
  { id: 'i2', topic: 'ide', text: 'I2?', options: ['x', 'y', 'z'], correctIndex: 1 },
];

describe('pickRevivalQuestion', () => {
  it('picks the same question for the same seed', () => {
    for (const seed of [0, 1, 42, 123456, 4294967295]) {
      expect(pickRevivalQuestion(POOL, seed).id).toBe(pickRevivalQuestion(POOL, seed).id);
    }
  });

  it('uses the whole pool across many seeds', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 500; seed++) seen.add(pickRevivalQuestion(POOL, seed).id);
    expect(seen.size).toBe(POOL.length);
  });

  it('only picks enabled topics, and falls back to all when none match', () => {
    for (let seed = 0; seed < 100; seed++) {
      expect(pickRevivalQuestion(POOL, seed, ['ide']).topic).toBe('ide');
    }
    const onlyAir = POOL.filter((q) => q.topic === 'air');
    expect(pickRevivalQuestion(onlyAir, 7, ['ide']).topic).toBe('air');
  });

  it('throws for an empty pool', () => {
    expect(() => pickRevivalQuestion([], 1)).toThrow();
  });
});

describe('pure helpers', () => {
  it('toPublicQuestion drops correctIndex, explain and unknown fields', () => {
    const withExtra = { ...POOL[0]!, verify: true } as QuestionWithAnswer;
    const pub = toPublicQuestion(withExtra);
    expect(pub).toEqual({ id: 'a1', topic: 'air', text: 'A1?', options: ['x', 'y', 'z'] });
    expect(JSON.stringify(pub)).not.toMatch(/correctIndex|explain|verify/);
  });

  it('grades against correctIndex', () => {
    expect(isCorrectAnswer(POOL[0]!, 1)).toBe(true);
    expect(isCorrectAnswer(POOL[0]!, 0)).toBe(false);
  });

  it('parses the answer body', () => {
    expect(parseAnswerBody({ clientRunId: 'c', answerIndex: 2 }, 3)).toEqual({
      ok: true,
      answerIndex: 2,
    });
    expect(parseAnswerBody({ clientRunId: 'c', answerIndex: 3 }, 3).ok).toBe(false);
    expect(parseAnswerBody({ clientRunId: 'c', answerIndex: -1 }, 3).ok).toBe(false);
    expect(parseAnswerBody({ clientRunId: 'c', answerIndex: 1.5 }, 3).ok).toBe(false);
    expect(parseAnswerBody({ answerIndex: 1 }, 3).ok).toBe(false);
    expect(parseAnswerBody(null, 3).ok).toBe(false);
  });

  it('parses the enabled-topics setting', () => {
    expect(parseEnabledTopics(undefined)).toBeNull();
    expect(parseEnabledTopics('not json')).toBeNull();
    expect(parseEnabledTopics('[]')).toBeNull();
    expect(parseEnabledTopics('["ide","bogus"]')).toEqual(['ide']);
  });
});

describe('config/quiz.json', () => {
  const quiz = loadConfig(paths.config).quiz;

  it('is valid and has at least 12 questions covering every topic', () => {
    expect(quizConfigSchema.safeParse(quiz).success).toBe(true);
    expect(quiz.questions.length).toBeGreaterThanOrEqual(12);
    for (const topic of ['air', 'student-license', 'ide'] as const) {
      expect(quiz.questions.some((q) => q.topic === topic)).toBe(true);
    }
  });

  it('every question has 3-4 options and an explain line', () => {
    for (const q of quiz.questions) {
      expect(q.options.length).toBeGreaterThanOrEqual(3);
      expect(q.options.length).toBeLessThanOrEqual(4);
      expect(q.explain).toBeTruthy();
    }
  });
});

// ---- Routes ----

let dir: string;
let db: Db;
let app: FastifyInstance;
let runCounter = 0;

beforeEach(async () => {
  initAppState(loadConfig(paths.config), {});
  apiRateLimiter.reset();
  dir = mkdtempSync(join(tmpdir(), 'allnighter-quiz-'));
  db = openDb(join(dir, 'test.db'));
  app = Fastify();
  await app.register(quizRoutes, { db, questions: () => POOL });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function newRun(seed = 1234): string {
  runCounter += 1;
  const event = getCurrentEvent(db, 'Test');
  const id = `run-${runCounter}`;
  createRunOnce(
    {
      id,
      clientRunId: `client-${runCounter}`,
      eventId: event.id,
      nickname: 'tester',
      seed,
      startedAt: 1_000_000,
      preset: 'normal',
    },
    db,
  );
  return id;
}

function finish(runId: string): void {
  const result = { floors: 1, boosts: 0, misTaps: 3, missedWindows: 0, heartsLost: 3 };
  finishRunOnce(runId, { ...result, survivalMs: 1000 }, 1_005_000, db);
}

const getQuestion = (runId: string) =>
  app.inject({ method: 'GET', url: `/api/run/${runId}/revival` });

const answer = (runId: string, answerIndex: number) =>
  app.inject({
    method: 'POST',
    url: `/api/run/${runId}/revival/answer`,
    payload: { clientRunId: `revival-${runId}`, answerIndex },
  });

function correctIndexFor(questionId: string): number {
  return POOL.find((q) => q.id === questionId)!.correctIndex;
}

describe('GET /api/run/:id/revival', () => {
  it('returns the seed-picked question without correctIndex or explain', async () => {
    const runId = newRun(99);
    const res = await getQuestion(runId);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/correctIndex|explain/);
    const { question } = res.json<RevivalQuestionResponse>();
    expect(question.id).toBe(pickRevivalQuestion(POOL, 99).id);
    expect(Object.keys(question).sort()).toEqual(['id', 'options', 'text', 'topic']);
  });

  it('returns the same question on every call and stores it', async () => {
    const runId = newRun();
    const first = (await getQuestion(runId)).json<RevivalQuestionResponse>();
    const second = (await getQuestion(runId)).json<RevivalQuestionResponse>();
    expect(second).toEqual(first);
    expect(getRevival(runId, db)?.questionId).toBe(first.question.id);
  });

  it('respects the enabled-topics setting', async () => {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
      QUIZ_TOPICS_SETTING,
      '["student-license"]',
    );
    for (let seed = 0; seed < 10; seed++) {
      const { question } = (await getQuestion(newRun(seed))).json<RevivalQuestionResponse>();
      expect(question.topic).toBe('student-license');
    }
  });

  it('answers 404 for an unknown run', async () => {
    expect((await getQuestion('nope')).statusCode).toBe(404);
  });
});

describe('POST /api/run/:id/revival/answer', () => {
  it('grades a correct answer and grants one heart', async () => {
    const runId = newRun();
    const { question } = (await getQuestion(runId)).json<RevivalQuestionResponse>();
    const res = await answer(runId, correctIndexFor(question.id));
    expect(res.statusCode).toBe(200);
    const body = res.json<RevivalAnswerResponse>();
    expect(body).toMatchObject({
      correct: true,
      correctIndex: correctIndexFor(question.id),
      heartsGranted: 1,
    });
    expect(getRevival(runId, db)?.correct).toBe(1);
  });

  it('grades a wrong answer with no heart and includes explain when present', async () => {
    const runId = newRun();
    const { question } = (await getQuestion(runId)).json<RevivalQuestionResponse>();
    const wrong = (correctIndexFor(question.id) + 1) % question.options.length;
    const body = (await answer(runId, wrong)).json<RevivalAnswerResponse>();
    expect(body.correct).toBe(false);
    expect(body.heartsGranted).toBe(0);
    expect(body.explain).toBe(POOL.find((q) => q.id === question.id)!.explain);
  });

  it('records the answer once: a second POST returns the first result', async () => {
    const runId = newRun();
    const { question } = (await getQuestion(runId)).json<RevivalQuestionResponse>();
    const right = correctIndexFor(question.id);
    const wrong = (right + 1) % question.options.length;
    const first = (await answer(runId, wrong)).json<RevivalAnswerResponse>();
    const second = (await answer(runId, right)).json<RevivalAnswerResponse>();
    expect(second).toEqual(first);
    expect(second.correct).toBe(false);
    expect(getRevival(runId, db)?.answer).toBe(wrong);
  });

  it('answers 409 before a question was served', async () => {
    const res = await answer(newRun(), 0);
    expect(res.statusCode).toBe(409);
  });

  it("answers 409 { error: 'finished' } after the run finished", async () => {
    const runId = newRun();
    await getQuestion(runId);
    finish(runId);
    const res = await answer(runId, 0);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'finished' });
  });

  it('still returns the stored result for a retry that arrives after finish', async () => {
    const runId = newRun();
    await getQuestion(runId);
    const first = (await answer(runId, 0)).json<RevivalAnswerResponse>();
    finish(runId);
    const retry = await answer(runId, 0);
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(first);
  });

  it('answers 400 for an out-of-range answer and 404 for an unknown run', async () => {
    const runId = newRun();
    await getQuestion(runId);
    expect((await answer(runId, 9)).statusCode).toBe(400);
    expect((await answer('nope', 0)).statusCode).toBe(404);
  });
});
