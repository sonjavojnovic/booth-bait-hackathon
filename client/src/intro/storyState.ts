// The story intro as a pure state machine: (state, event) -> next state. No DOM, no timers.
// storyIntro.ts runs the visuals and timers and turns them into events.
//
// city -> registration -> kodeeEnter -> dialogue1 -> dialogue2 -> dialogue3 -> startButton
//      -> dayToNight -> zoom -> (connecting) -> handoff -> done
//
// The start request runs in the background from submit on. If it fails (409/400), every story
// phase goes back to registration with the message; once the zoom ends we wait for it.

import type { FormNotice } from '../game/signup';

export type StoryPhase =
  | 'city'
  | 'registration'
  | 'kodeeEnter'
  | 'dialogue1'
  | 'dialogue2'
  | 'dialogue3'
  | 'startButton'
  | 'dayToNight'
  | 'zoom'
  | 'connecting'
  | 'handoff'
  | 'done';

export type StoryEvent =
  | { type: 'tapRegister' }
  | { type: 'submitValid' }
  | { type: 'startFailed'; notice: FormNotice }
  | { type: 'kodeeArrived' }
  | { type: 'tap' }
  | { type: 'start' }
  | { type: 'nightDone' }
  | { type: 'zoomDone' }
  | { type: 'startResolved' }
  /** The overlay has faded out over the game (not in the spec's list; ends the machine). */
  | { type: 'handoffDone' };

export interface StoryState {
  phase: StoryPhase;
  /** The start request answered with a run. */
  started: boolean;
  /** Shown on the registration panel after a failed start. */
  notice: FormNotice | null;
}

export const initialStoryState: StoryState = { phase: 'city', started: false, notice: null };

/** Phases between submit and hand-off: a failed start sends these back to registration. */
const STORY_PHASES: ReadonlySet<StoryPhase> = new Set<StoryPhase>([
  'kodeeEnter',
  'dialogue1',
  'dialogue2',
  'dialogue3',
  'startButton',
  'dayToNight',
  'zoom',
  'connecting',
]);

/** Where a tap on the screen (not on a button) leads. Taps anywhere else do nothing. */
const TAP_NEXT: Partial<Record<StoryPhase, StoryPhase>> = {
  dialogue1: 'dialogue2',
  dialogue2: 'dialogue3',
  dialogue3: 'startButton',
};

export function isStoryPhase(phase: StoryPhase): boolean {
  return STORY_PHASES.has(phase);
}

export function storyReducer(state: StoryState, event: StoryEvent): StoryState {
  const to = (phase: StoryPhase): StoryState => ({ ...state, phase });
  switch (event.type) {
    case 'tapRegister':
      return state.phase === 'city' ? to('registration') : state;
    case 'submitValid':
      return state.phase === 'registration'
        ? { phase: 'kodeeEnter', started: false, notice: null }
        : state;
    case 'startFailed':
      if (state.phase === 'registration') return { ...state, notice: event.notice };
      return isStoryPhase(state.phase)
        ? { phase: 'registration', started: false, notice: event.notice }
        : state;
    case 'kodeeArrived':
      return state.phase === 'kodeeEnter' ? to('dialogue1') : state;
    case 'tap': {
      const next = TAP_NEXT[state.phase];
      return next ? to(next) : state;
    }
    case 'start':
      return state.phase === 'startButton' ? to('dayToNight') : state;
    case 'nightDone':
      return state.phase === 'dayToNight' ? to('zoom') : state;
    case 'zoomDone':
      if (state.phase !== 'zoom') return state;
      return to(state.started ? 'handoff' : 'connecting');
    case 'startResolved':
      if (!isStoryPhase(state.phase)) return state;
      return {
        ...state,
        started: true,
        phase: state.phase === 'connecting' ? 'handoff' : state.phase,
      };
    case 'handoffDone':
      return state.phase === 'handoff' ? to('done') : state;
  }
}
