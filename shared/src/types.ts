// Core domain types shared by client and server.
// FROZEN: request changes in docs/CONTRACT_REQUESTS.md.
// Contract v2 (hearts + revival), authorized change applied 2026-12-06.
// Contract v3 (email, one run per email), authorized change applied 2026-12-06.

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
  /** Per whole second of active play (the revival pause does not count). */
  pointsPerSecondSurvived: number;
  /** Added once when the revival question was answered correctly. */
  revivalBonus: number;
}

/** One difficulty preset from config/game.json. */
export interface DifficultyPreset {
  /** Floors per second at the start of a run. */
  climbSpeedStart: number;
  /** Floors per second added every second. */
  climbAcceleration: number;
  /** Chance (0..1) that a window is lit, on floor 0. See litChanceForFloor(). */
  litChanceStart: number;
  /** Added to the lit chance per floor climbed. */
  litChancePerFloor: number;
  /** The lit chance never goes above this. */
  litChanceMax: number;
  /** Fewest windows on one floor. */
  windowsPerFloorMin: number;
  /** Most windows on one floor. */
  windowsPerFloorMax: number;
  /**
   * Hearts at the start. Tapping a window that is not lit costs one; a lit window that
   * scrolls out of the frame untapped costs one. Windows have no timers.
   */
  maxHearts: number;
  /** Revival questions per run (when hearts reach 0). Correct = +1 heart. */
  maxRevivals: number;
  /** Hard time limit of active play. Also caps maxPlausibleFloors(). */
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

/** A question as stored on the server. Never send this to the client. */
export interface QuestionWithAnswer extends Question {
  correctIndex: number;
  /** Short explanation shown after the player answered. Server only until then. */
  explain?: string;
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

/** Result of the revival question: correct = play on with +1 heart, wrong = game over. */
export type RevivalOutcome = 'revived' | 'over';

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
  /** Air boosts given (lit windows tapped). */
  boosts: number;
  /** Taps on windows that were not lit. */
  misTaps: number;
  /** Lit windows that scrolled out of the frame untapped. */
  missedWindows: number;
  /** misTaps + missedWindows. */
  heartsLost: number;
  /** Active play time in ms (revival pause excluded). */
  survivalMs: number;
  /** null until the revival question is answered (or if it never came up). */
  revivalCorrect: 0 | 1 | null;
  /** 0 until the run is finished. */
  score: number;
  /** null until the run is finished, or if no tier was reached. */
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
