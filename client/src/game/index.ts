// Owner: S2 game. Registers the 'intro' and 'game' screens.
//
// Flow: intro (nickname -> POST /api/run/start -> cinematic) -> game -> quiz.
// The quiz receives a QuizHandoff (see session.ts) as its router data.

import type { ScreenContext } from '../main';
import { createGameScreen } from './gameScreen';
import { createIntroScreen } from './introScreen';

export type { GameStartData, QuizHandoff } from './session';

export function registerGameScreens(context: ScreenContext): void {
  context.router.register('intro', createIntroScreen(context));
  context.router.register('game', createGameScreen(context));
}
