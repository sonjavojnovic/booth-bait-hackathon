import { describe, expect, it } from 'vitest';
import type { FormNotice } from '../../game/signup';
import {
  initialStoryState,
  storyReducer,
  type StoryEvent,
  type StoryPhase,
  type StoryState,
} from '../storyState';

const notice: FormNotice = { tone: 'friendly', field: 'email', message: 'Already played' };

function run(events: StoryEvent[], from: StoryState = initialStoryState): StoryPhase[] {
  const phases: StoryPhase[] = [from.phase];
  let state = from;
  for (const event of events) {
    state = storyReducer(state, event);
    if (state.phase !== phases[phases.length - 1]) phases.push(state.phase);
  }
  return phases;
}

function reach(events: StoryEvent[]): StoryState {
  return events.reduce(storyReducer, initialStoryState);
}

const TO_DIALOGUE1: StoryEvent[] = [
  { type: 'tapRegister' },
  { type: 'submitValid' },
  { type: 'kodeeArrived' },
];
const TO_START_BUTTON: StoryEvent[] = [
  ...TO_DIALOGUE1,
  { type: 'tap' },
  { type: 'tap' },
  { type: 'tap' },
];

describe('storyReducer', () => {
  it('visits the phases in order (start answered during the story)', () => {
    const phases = run([
      ...TO_START_BUTTON,
      { type: 'startResolved' },
      { type: 'start' },
      { type: 'nightDone' },
      { type: 'zoomDone' },
      { type: 'handoffDone' },
    ]);
    expect(phases).toEqual([
      'city',
      'registration',
      'kodeeEnter',
      'dialogue1',
      'dialogue2',
      'dialogue3',
      'startButton',
      'dayToNight',
      'zoom',
      'handoff',
      'done',
    ]);
  });

  it('waits in connecting when the start is still pending after the zoom', () => {
    const phases = run([
      ...TO_START_BUTTON,
      { type: 'start' },
      { type: 'nightDone' },
      { type: 'zoomDone' },
      { type: 'startResolved' },
    ]);
    expect(phases.slice(-4)).toEqual(['dayToNight', 'zoom', 'connecting', 'handoff']);
  });

  it('a tap in a dialogue advances exactly one step', () => {
    const d1 = reach(TO_DIALOGUE1);
    expect(d1.phase).toBe('dialogue1');
    expect(storyReducer(d1, { type: 'tap' }).phase).toBe('dialogue2');
    expect(storyReducer(storyReducer(d1, { type: 'tap' }), { type: 'tap' }).phase).toBe(
      'dialogue3',
    );
  });

  it('taps never reach dayToNight, however many there are', () => {
    const many: StoryEvent[] = Array.from({ length: 50 }, () => ({ type: 'tap' }));
    expect(run([...TO_DIALOGUE1, ...many])).not.toContain('dayToNight');
    expect(reach([...TO_DIALOGUE1, ...many]).phase).toBe('startButton');
  });

  it('taps outside the dialogues do nothing', () => {
    for (const phase of ['city', 'registration', 'kodeeEnter', 'startButton', 'zoom'] as const) {
      const state = { ...initialStoryState, phase };
      expect(storyReducer(state, { type: 'tap' })).toBe(state);
    }
  });

  it('Start is impossible before dialogue 3 is done', () => {
    const events: StoryEvent[] = [];
    for (const step of [...TO_DIALOGUE1, { type: 'tap' }, { type: 'tap' }] as StoryEvent[]) {
      events.push(step);
      expect(storyReducer(reach(events), { type: 'start' }).phase).not.toBe('dayToNight');
    }
    expect(storyReducer(reach(TO_START_BUTTON), { type: 'start' }).phase).toBe('dayToNight');
  });

  it('startFailed during any story phase returns to registration with the message', () => {
    const steps: StoryEvent[] = [
      ...TO_START_BUTTON,
      { type: 'start' },
      { type: 'nightDone' },
      { type: 'zoomDone' },
    ];
    // From index 1 (submitValid) on, every state is a story phase.
    for (let i = 2; i <= steps.length; i++) {
      const state = reach(steps.slice(0, i));
      const failed = storyReducer(state, { type: 'startFailed', notice });
      expect(failed, state.phase).toEqual({ phase: 'registration', started: false, notice });
    }
  });

  it('a new submit clears the old message', () => {
    const failed = reach([...TO_DIALOGUE1, { type: 'startFailed', notice }]);
    expect(failed.notice).toBe(notice);
    expect(storyReducer(failed, { type: 'submitValid' })).toEqual({
      phase: 'kodeeEnter',
      started: false,
      notice: null,
    });
  });
});
