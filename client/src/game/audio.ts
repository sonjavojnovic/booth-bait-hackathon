// Tiny WebAudio sound effects made from oscillators: no audio files.
// Browsers only allow audio after a user gesture, so call unlockAudio() from a tap handler.

type Sound = 'boost' | 'buzz' | 'missed' | 'revived' | 'gameOver' | 'start' | 'whoosh';

let audio: AudioContext | null = null;

export function unlockAudio(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    audio = null; // No WebAudio: the game works silently.
  }
}

function tone(
  ctx: AudioContext,
  type: OscillatorType,
  fromHz: number,
  toHz: number,
  startAt: number,
  durationS: number,
  volume: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(fromHz, startAt);
  osc.frequency.exponentialRampToValueAtTime(toHz, startAt + durationS);
  gain.gain.setValueAtTime(volume, startAt);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationS);
  osc.connect(gain).connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + durationS + 0.02);
}

let boostPitch = 0;

export function playSound(sound: Sound): void {
  if (!audio || audio.state !== 'running') return;
  const now = audio.currentTime;
  try {
    switch (sound) {
      case 'boost': {
        // Rising pitch on quick taps makes combos feel good.
        boostPitch = (boostPitch + 1) % 5;
        const base = 660 * Math.pow(1.12, boostPitch);
        tone(audio, 'square', base, base * 1.5, now, 0.08, 0.06);
        tone(audio, 'square', base * 1.5, base * 2, now + 0.05, 0.07, 0.04);
        break;
      }
      case 'buzz':
        // Short low buzz: tapped a window that was not lit.
        boostPitch = 0;
        tone(audio, 'square', 110, 90, now, 0.14, 0.06);
        break;
      case 'missed':
        boostPitch = 0;
        tone(audio, 'sawtooth', 220, 70, now, 0.25, 0.07);
        break;
      case 'revived':
        tone(audio, 'square', 392, 392, now, 0.08, 0.05);
        tone(audio, 'square', 523, 523, now + 0.09, 0.08, 0.05);
        tone(audio, 'square', 784, 784, now + 0.18, 0.14, 0.05);
        break;
      case 'gameOver':
        tone(audio, 'triangle', 440, 220, now, 0.25, 0.1);
        tone(audio, 'triangle', 330, 110, now + 0.22, 0.45, 0.1);
        break;
      case 'whoosh':
        // Speed up: a quick rising sweep.
        tone(audio, 'triangle', 180, 1400, now, 0.22, 0.06);
        tone(audio, 'sawtooth', 90, 500, now, 0.18, 0.015);
        break;
      case 'start':
        tone(audio, 'square', 523, 523, now, 0.07, 0.05);
        tone(audio, 'square', 784, 784, now + 0.09, 0.1, 0.05);
        break;
    }
  } catch {
    // Ignore audio errors: sound is optional.
  }
}
