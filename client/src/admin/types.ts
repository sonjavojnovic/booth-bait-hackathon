// Admin API types beyond shared/src/protocol.ts.
// TODO(S5): mirror of the types in server/src/routes/admin.ts; move both into
// shared/src/protocol.ts (docs/CONTRACT_REQUESTS.md "Admin v2 routes and types").

import type {
  AdminRunRow,
  AdminSettings,
  AdminStatsResponse,
  BoardEntry,
  PresetName,
  QuizTopic,
  Tier,
  TierRule,
} from '@allnighter/shared';

export const ADMIN_API = {
  stats: '/api/admin/stats',
  runs: '/api/admin/runs',
  hideRun: '/api/admin/run/:id/hide',
  claimRun: '/api/admin/run/:id/claim',
  settings: '/api/admin/settings',
  reset: '/api/admin/reset',
  exportCsv: '/api/admin/export.csv',
  deleteEmails: '/api/admin/delete-emails',
  allowReplay: '/api/admin/allow-replay',
} as const;

/** 'winners': finished runs with a tier, plus the current leader. */
export type RunsFilter = 'all' | 'winners';

export interface AdminRunDetails extends AdminRunRow {
  /** Personal data: shown only on this PIN-protected page. null when deleted or released. */
  email: string | null;
  shortCode: string;
  preset: PresetName;
  heartsLost: number;
  misTaps: number;
  missedWindows: number;
  boosts: number;
  survivalMs: number;
  claimedAt: number | null;
}

export interface RunsBucket {
  start: number;
  count: number;
}

export interface AdminStatsDetails extends AdminStatsResponse {
  eventStartedAt: number;
  players: number;
  averageScore: number;
  averageFloor: number;
  revivalSuccessRate: number;
  runsPer15Min: RunsBucket[];
  leader: BoardEntry | null;
  activePreset: PresetName;
  joinUrl: string;
}

export interface PresetSummary {
  name: PresetName;
  maxHearts: number;
  maxRevivals: number;
  litChanceStart: number;
  litChancePerFloor: number;
  litChanceMax: number;
}

export interface TopicSummary {
  topic: QuizTopic;
  questions: number;
}

export interface AdminSettingsDetails extends AdminSettings {
  tiers: Record<Tier, TierRule>;
  revivalTopics: QuizTopic[];
  presets: PresetSummary[];
  topics: TopicSummary[];
}

export interface SettingsUpdate {
  eventName?: string;
  activePreset?: PresetName;
  tiers?: Record<Tier, TierRule>;
  revivalTopics?: QuizTopic[];
  joinUrl?: string;
}

export interface ResetDetailsResponse {
  eventId: number;
  eventName: string;
  archivedEventId: number;
}
