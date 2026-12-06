// The 'intro' screen: title over a daytime city with Kodee waving and a nickname form.
// On START it calls POST /api/run/start and, while that request runs, plays the
// ~4 s cinematic (day -> night, stars, zoom into the dorm). Tap skips the cinematic.

import type { StartRunResponse } from '@allnighter/shared';
import type { ScreenContext, Screen } from '../main';
import { prefetchRevival } from '../quiz/revival';
import { playSound, unlockAudio } from './audio';
import { guardCanvas } from './input';
import { drawIntro, easeInOut, progress } from './introScene';
import { createLoop } from './loop';
import { showNicknameForm, type NicknameForm } from './nicknameForm';
import {
  startErrorMessage,
  startRunWithRetry,
  type StartAttempt,
  type StartStatus,
} from './runApi';
import { loadNickname, newClientRunId, saveNickname, type GameStartData } from './session';

const CINEMATIC_MS = 4000;
const CAPTION = 'HACKATHON NIGHT IS COMING...';

type Phase = 'title' | 'cinematic';

export function createIntroScreen({ router, view }: ScreenContext): Screen {
  let phase: Phase = 'title';
  let timeMs = 0;
  let cinematicMs = 0;
  let form: NicknameForm | null = null;
  let attempt: StartAttempt | null = null;
  let startData: GameStartData | null = null;
  let status: StartStatus = 'connecting';
  let unguard: (() => void) | null = null;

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

  function begin(nickname: string): void {
    unlockAudio(); // Must happen inside the tap that pressed START.
    playSound('start');
    saveNickname(nickname);
    form?.setBusy(true);
    const clientRunId = newClientRunId();
    status = 'connecting';
    const email = ''; // TODO S2: email from the intro form
    const current = startRunWithRetry(nickname, email, clientRunId, (s) => (status = s));
    attempt = current;
    current.promise.then(
      (res: StartRunResponse) => {
        if (attempt !== current) return; // Screen was left meanwhile.
        prefetchRevival(res.runId); // So the revival question can show even offline.
        startData = { runId: res.runId, clientRunId, nickname, ...pickPreset(res) };
      },
      (error: unknown) => {
        if (attempt === current) backToTitle(startErrorMessage(error));
      },
    );
    form?.remove();
    form = null;
    phase = 'cinematic';
    cinematicMs = 0;
  }

  function backToTitle(message: string): void {
    if (phase !== 'cinematic') return;
    phase = 'title';
    showForm();
    form?.showError(message);
  }

  function showForm(): void {
    form?.remove();
    form = showNicknameForm(loadNickname(), begin);
  }

  return {
    enter() {
      phase = 'title';
      timeMs = 0;
      startData = null;
      showForm();
      unguard = guardCanvas(view.canvas);
      view.canvas.addEventListener('pointerdown', onSkip);
      loop.start();
    },
    leave() {
      loop.stop();
      attempt?.cancel();
      attempt = null;
      form?.remove();
      form = null;
      unguard?.();
      view.canvas.removeEventListener('pointerdown', onSkip);
    },
  };
}

function pickPreset(res: StartRunResponse): Pick<GameStartData, 'seed' | 'presetName' | 'preset'> {
  return { seed: res.seed, presetName: res.presetName, preset: res.preset };
}
