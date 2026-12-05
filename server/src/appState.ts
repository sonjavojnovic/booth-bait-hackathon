// Small mutable state that every route can read and update.
// Example: admin changes the join link -> appState.publicUrl = '...'.

import type { AppConfig } from '@allnighter/shared/config';
import type { DifficultyPreset, PresetName } from '@allnighter/shared';

export interface AppState {
  /** Public https tunnel link players open. Empty in dev. From env PUBLIC_URL. */
  publicUrl: string;
  /** Loaded at boot from config/*.json. Admin may change event.activePreset at runtime. */
  config: AppConfig;
}

// Filled by initAppState() in index.ts before any route runs.
export const appState: AppState = {
  publicUrl: '',
  config: undefined as unknown as AppConfig,
};

export function initAppState(config: AppConfig, env: NodeJS.ProcessEnv = process.env): void {
  appState.publicUrl = env.PUBLIC_URL?.trim() ?? '';
  appState.config = config;
  if (env.ADMIN_PIN) config.event.adminPin = env.ADMIN_PIN;
}

export function activePreset(): { name: PresetName; preset: DifficultyPreset } {
  const name = appState.config.event.activePreset;
  return { name, preset: appState.config.game.presets[name] };
}
