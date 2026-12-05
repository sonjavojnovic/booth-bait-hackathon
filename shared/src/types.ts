// Core domain types shared by client and server.
// FROZEN after S1: request changes in docs/CONTRACT_REQUESTS.md.

export type Tier = 'sticker' | 'badge' | 'plush';

/** Tiers from lowest to highest. */
export const TIERS: readonly Tier[] = ['sticker', 'badge', 'plush'];

export type PresetName = 'easy' | 'normal' | 'hard';

export const PRESET_NAMES: readonly PresetName[] = ['easy', 'normal', 'hard'];

export type QuizTopic = 'air' | 'student-license' | 'ide';

export const QUIZ_TOPICS: readonly QuizTopic[] = ['air', 'student-license', 'ide'];

/** Points used by computeScore(). All values are >= 0. */
export interface ScoringWeights {
  pointsPerFloor: number;
  pointsPerSecondSurvived: number;
  /** Subtracted once per burnout. */
  burnoutPenalty: number;
  pointsPerCorrectAnswer: number;
}

/** One difficulty preset from config/game.json. */
export interface DifficultyPreset {
  /** Floors per second at the start of a run. */
  climbSpeedStart: number;
  /** Floors per second added every second. */
  climbAcceleration: number;
  /** How often a new window lights up. */
  windowLitIntervalMs: number;
  /** A lit window that is not tapped within this time burns out. */
  burnoutMs: number;
  /** The run ends at this many burnouts. */
  maxBurnouts: number;
  /** Hard time limit of a run (the "60 seconds"). */
  maxRunMs: number;
  scoring: ScoringWeights;
}

/** config/game.json */
export interface GameConfig {
  presets: Record<PresetName, DifficultyPreset>;
}

/** A quiz question as the client sees it: never contains the answer. */
export interface Question {
  id: string;
  text: string;
  /** 3 or 4 options. */
  options: string[];
  topic: QuizTopic;
}

/** A quiz question as stored on the server. Never send this to the client. */
export interface QuestionWithAnswer extends Question {
  correctIndex: number;
}

/** config/quiz.json */
export interface QuizConfig {
  questionsPerRun: number;
  questions: QuestionWithAnswer[];
}

/** Both thresholds must be reached to earn a tier. */
export interface TierRule {
  minScore: number;
  minCorrect: number;
}

/** config/event.json */
export interface EventConfig {
  eventName: string;
  /** Overridden by the ADMIN_PIN env variable. Never log it. */
  adminPin: string;
  activePreset: PresetName;
  tiers: Record<Tier, TierRule>;
}

/** One play-through. Times are milliseconds since the Unix epoch. */
export interface Run {
  id: string;
  clientRunId: string;
  eventId: number;
  nickname: string;
  seed: number;
  startedAt: number;
  finishedAt: number | null;
  floors: number;
  burnouts: number;
  survivalMs: number;
  /** null until the quiz is answered. */
  correct: number | null;
  score: number;
  /** null until the quiz is answered, or if no tier was reached. */
  tier: Tier | null;
  prizeClaimed: boolean;
  hidden: boolean;
}

/** One row on the big-screen scoreboard. */
export interface BoardEntry {
  runId: string;
  nickname: string;
  score: number;
  floors: number;
  tier: Tier | null;
  finishedAt: number;
}

/** Everything the scoreboard needs to draw itself. */
export interface BoardSnapshot {
  eventName: string;
  /** Public tunnel link players should open (shown as a QR code). Empty in dev. */
  joinUrl: string;
  /** Best runs, highest score first. Hidden runs are excluded. */
  top: BoardEntry[];
  /** Latest finished runs, newest first. */
  recent: BoardEntry[];
  totalRuns: number;
  /** Server time when this snapshot was built. */
  updatedAt: number;
}
