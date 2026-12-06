// Holds the story state and the one start request per submit. No DOM, so it is tested in node.
//
// submit() calls `begin` (which calls startRunWithRetry) exactly once per accepted submit and
// does not wait for it: the story starts at once. Double taps are ignored. A non-retryable
// failure (409/400) sends the story back to registration with the form's usual message.

import { startNotice, type SignupInput } from '../game/signup';
import { initialStoryState, storyReducer, type StoryEvent, type StoryState } from './storyState';

export interface StorySessionDeps {
  /** Starts the run (once). Resolves when the game data is ready, rejects on a failed start. */
  begin(input: SignupInput): Promise<unknown>;
  onChange(state: StoryState, previous: StoryState): void;
}

export interface StorySession {
  readonly state: StoryState;
  dispatch(event: StoryEvent): void;
  /** Returns false when the submit was ignored (wrong phase or a start already running). */
  submit(input: SignupInput): boolean;
  /** Ignore any later answer of the running start (the intro was closed). */
  dispose(): void;
}

export function createStorySession(deps: StorySessionDeps): StorySession {
  let state = initialStoryState;
  let pending = false;
  /** Bumped on every submit and on dispose, so stale answers are dropped. */
  let generation = 0;

  function dispatch(event: StoryEvent): void {
    const previous = state;
    state = storyReducer(state, event);
    if (state !== previous) deps.onChange(state, previous);
  }

  function submit(input: SignupInput): boolean {
    if (state.phase !== 'registration' || pending) return false;
    pending = true;
    const mine = ++generation;
    let promise: Promise<unknown>;
    try {
      promise = deps.begin(input);
    } catch (error) {
      promise = Promise.reject(error);
    }
    dispatch({ type: 'submitValid' });
    promise.then(
      () => {
        if (mine === generation) dispatch({ type: 'startResolved' });
      },
      (error: unknown) => {
        if (mine !== generation) return;
        pending = false;
        dispatch({ type: 'startFailed', notice: startNotice(error) });
      },
    );
    return true;
  }

  return {
    get state() {
      return state;
    },
    dispatch,
    submit,
    dispose() {
      generation++;
    },
  };
}
