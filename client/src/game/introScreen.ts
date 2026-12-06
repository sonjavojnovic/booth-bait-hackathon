// The 'intro' screen: title over a daytime city with Kodee waving and the sign-up form
// (nickname + email). On START it calls POST /api/run/start and, while that request runs,
// plays the ~4 s cinematic (day -> night, stars, zoom into the dorm). Tap skips the cinematic.
// Every run starts here, through the form: there is no "play again" that skips it, and the
// server decides whether this email may play (409 email_already_played).
// The email is kept in memory only, so it can be shown again after a failed start, and is
// cleared once the start succeeds. It is never stored on the device.
//
// S7: by default the story intro (client/src/intro/) replaces the title + canvas cinematic.
// It uses the same start call below. If an intro image fails to load before the player has
// submitted, the classic title + form + cinematic flow runs instead.

import type { StartRunResponse } from '@allnighter/shared';
import type { ScreenContext, Screen } from '../main';
import { prefetchRevival } from '../quiz/revival';
import { playSound, unlockAudio } from './audio';
import { guardCanvas } from './input';
import { drawIntro, easeInOut, progress } from './introScene';
import { createStoryIntro, preloadIntroImages, type StoryIntro } from '../intro/storyIntro';
import { createLoop } from './loop';
import type { StartAttempt, StartStatus } from './runApi';
import { loadNickname, newClientRunId, type GameStartData } from './session';
import { startNotice, startSignup, type FormNotice, type SignupInput } from './signup';
import { showSignupForm, type SignupForm } from './signupForm';

const CINEMATIC_MS = 4000;
const CAPTION = 'HACKATHON NIGHT IS COMING...';
/** Hook 1 (S7): true skips the old canvas title + Kodee cinematic in favour of the story intro. */
const USE_STORY_INTRO = true;
/** The story overlay fades out over the game's start screen. */
const HANDOFF_FADE_MS = 400;

type Phase = 'title' | 'cinematic';

export function createIntroScreen({ router, view }: ScreenContext): Screen {
  let phase: Phase = 'title';
  let timeMs = 0;
  let cinematicMs = 0;
  let form: SignupForm | null = null;
  /** The email typed in the form, in memory only (never in storage). */
  let pendingEmail = '';
  let attempt: StartAttempt | null = null;
  let startData: GameStartData | null = null;
  let status: StartStatus = 'connecting';
  let unguard: (() => void) | null = null;
  let story: StoryIntro | null = null;

  const loop = createLoop(update, render);

  function update(dtMs: number): void {
    timeMs += dtMs;
    if (phase !== 'cinematic') return;
    cinematicMs = Math.min(CINEMATIC_MS, cinematicMs + dtMs);
    if (cinematicMs >= CINEMATIC_MS && startData) router.go('game', startData);
  }

  function render(): void {
    const t = phase === 'cinematic' ? cinematicMs : 0;
    const waiting = phase === 'cinematic' && cinematicMs >= CINEMATIC_MS && !startData;
    drawIntro(view.ctx, {
      timeMs,
      night: easeInOut(progress(t, 200, 2200)),
      zoom: progress(t, 2700, CINEMATIC_MS),
      showTitle: phase === 'title',
      caption: phase === 'cinematic' && t > 300 && t < 2700 ? CAPTION : null,
      status: waiting
        ? status === 'connecting'
          ? 'CONNECTING...'
          : 'NO SIGNAL - RETRYING...'
        : null,
    });
  }

  function onSkip(): void {
    if (phase === 'cinematic') cinematicMs = CINEMATIC_MS;
  }

  /**
   * Calls POST /api/run/start once (startRunWithRetry) and resolves with the game data.
   * Shared by the classic form and the story intro. Rejects on a non-retryable error.
   */
  function startRun(input: SignupInput): Promise<GameStartData> {
    unlockAudio(); // Must happen inside the tap that submitted the form.
    playSound('start');
    pendingEmail = input.email;
    const clientRunId = newClientRunId();
    status = 'connecting';
    const current = startSignup(input, clientRunId, (s) => (status = s));
    attempt = current;
    const { nickname } = input;
    return current.promise.then((res: StartRunResponse) => {
      const data: GameStartData = { runId: res.runId, clientRunId, nickname, ...pickPreset(res) };
      if (attempt !== current) return data; // Screen was left meanwhile.
      pendingEmail = ''; // Started: the email field is empty next time.
      prefetchRevival(res.runId); // So the revival question can show even offline.
      startData = data;
      return data;
    });
  }

  function begin(input: SignupInput): void {
    form?.setBusy(true);
    const ready = startRun(input);
    const current = attempt;
    ready.catch((error: unknown) => {
      if (attempt === current) backToTitle(startNotice(error));
    });
    form?.remove();
    form = null;
    phase = 'cinematic';
    cinematicMs = 0;
  }

  function backToTitle(notice: FormNotice): void {
    if (phase !== 'cinematic') return;
    phase = 'title';
    showForm();
    form?.showNotice(notice);
  }

  function showForm(): void {
    form?.remove();
    form = showSignupForm({ nickname: loadNickname(), email: pendingEmail }, begin);
  }

  function enterClassic(): void {
    showForm();
    unguard = guardCanvas(view.canvas);
    view.canvas.addEventListener('pointerdown', onSkip);
    loop.start();
  }

  function enterStory(): void {
    const intro = createStoryIntro();
    story = intro;
    intro
      .mount(document.body, {
        formValues: () => ({ nickname: loadNickname(), email: pendingEmail }),
        begin: startRun,
      })
      .then(() => {
        if (story !== intro || !startData) return;
        story = null; // Keep the overlay through leave(): it fades out over the game.
        router.go('game', startData);
        intro.unmount(HANDOFF_FADE_MS);
      });
    preloadIntroImages().catch((error: unknown) => {
      console.warn('Story intro images failed to load: using the classic intro.', error);
      const early = intro.phase === 'city' || intro.phase === 'registration';
      if (story !== intro || !early) return;
      intro.unmount();
      story = null;
      enterClassic();
    });
  }

  return {
    enter() {
      phase = 'title';
      timeMs = 0;
      startData = null;
      pendingEmail = '';
      if (USE_STORY_INTRO) enterStory();
      else enterClassic();
    },
    leave() {
      loop.stop();
      attempt?.cancel();
      attempt = null;
      story?.unmount();
      story = null;
      form?.remove();
      form = null;
      unguard?.();
      unguard = null;
      view.canvas.removeEventListener('pointerdown', onSkip);
    },
  };
}

function pickPreset(res: StartRunResponse): Pick<GameStartData, 'seed' | 'presetName' | 'preset'> {
  return { seed: res.seed, presetName: res.presetName, preset: res.preset };
}
