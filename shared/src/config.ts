// Zod schemas for config/*.json and a loader. NODE ONLY (uses node:fs):
// import from '@allnighter/shared/config', never from the browser.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { EventConfig, GameConfig, QuizConfig } from './types';

const presetName = z.enum(['easy', 'normal', 'hard']);
const tier = z.enum(['sticker', 'badge', 'plush']);
const nonNegative = z.number().min(0);

const scoringWeights = z.object({
  pointsPerFloor: nonNegative,
  pointsPerSecondSurvived: nonNegative,
  burnoutPenalty: nonNegative,
  pointsPerCorrectAnswer: nonNegative,
});

const difficultyPreset = z.object({
  climbSpeedStart: z.number().positive(),
  climbAcceleration: nonNegative,
  windowLitIntervalMs: z.number().int().positive(),
  burnoutMs: z.number().int().positive(),
  maxBurnouts: z.number().int().positive(),
  maxRunMs: z.number().int().positive(),
  scoring: scoringWeights,
});

export const gameConfigSchema = z.object({
  presets: z.record(presetName, difficultyPreset),
}) satisfies z.ZodType<GameConfig>;

const questionWithAnswer = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    options: z.array(z.string().min(1)).min(3).max(4),
    correctIndex: z.number().int().min(0),
    topic: z.enum(['air', 'student-license', 'ide']),
  })
  .refine((q) => q.correctIndex < q.options.length, {
    message: 'correctIndex must point at one of the options',
  });

export const quizConfigSchema = z
  .object({
    questionsPerRun: z.number().int().positive(),
    questions: z.array(questionWithAnswer).min(1),
  })
  .refine((c) => c.questionsPerRun <= c.questions.length, {
    message: 'questionsPerRun is larger than the number of questions',
  })
  .refine((c) => new Set(c.questions.map((q) => q.id)).size === c.questions.length, {
    message: 'question ids must be unique',
  }) satisfies z.ZodType<QuizConfig>;

const tierRule = z.object({
  minScore: nonNegative,
  minCorrect: z.number().int().min(0),
});

export const eventConfigSchema = z.object({
  eventName: z.string().min(1),
  adminPin: z.string().min(4),
  activePreset: presetName,
  tiers: z.record(tier, tierRule),
}) satisfies z.ZodType<EventConfig>;

export interface AppConfig {
  game: GameConfig;
  quiz: QuizConfig;
  event: EventConfig;
}

/** Reads and validates one JSON file. Throws with the file name if it is invalid. */
export function loadJsonFile<T>(path: string, schema: z.ZodType<T>): T {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid config ${path}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Loads game.json, quiz.json and event.json from `configDir`. */
export function loadConfig(configDir: string): AppConfig {
  return {
    game: loadJsonFile(join(configDir, 'game.json'), gameConfigSchema),
    quiz: loadJsonFile(join(configDir, 'quiz.json'), quizConfigSchema),
    event: loadJsonFile(join(configDir, 'event.json'), eventConfigSchema),
  };
}
