import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { eventConfigSchema, gameConfigSchema, loadConfig, quizConfigSchema } from './config';

const configDir = fileURLToPath(new URL('../../config', import.meta.url));

describe('loadConfig', () => {
  it('loads the real config files', () => {
    const config = loadConfig(configDir);
    expect(Object.keys(config.game.presets).sort()).toEqual(['easy', 'hard', 'normal']);
    expect(config.quiz.questions.length).toBeGreaterThanOrEqual(config.quiz.questionsPerRun);
    expect(config.game.presets[config.event.activePreset]).toBeDefined();
  });
});

describe('schemas', () => {
  it('rejects a correctIndex outside the options', () => {
    const result = quizConfigSchema.safeParse({
      questionsPerRun: 1,
      questions: [{ id: 'a', text: 't', options: ['1', '2', '3'], correctIndex: 3, topic: 'ide' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a missing tier', () => {
    const result = eventConfigSchema.safeParse({
      eventName: 'x',
      adminPin: '1234',
      activePreset: 'normal',
      tiers: { sticker: { minScore: 0, minCorrect: 0 } },
    });
    expect(result.success).toBe(false);
  });

  it('rejects a minCorrect above 1 (there is only one revival question)', () => {
    const rule = { minScore: 0, minCorrect: 0 };
    const result = eventConfigSchema.safeParse({
      eventName: 'x',
      adminPin: '1234',
      activePreset: 'normal',
      tiers: { sticker: rule, badge: rule, plush: { minScore: 0, minCorrect: 2 } },
    });
    expect(result.success).toBe(false);
  });

  it('rejects a lit chance that starts above its maximum', () => {
    const config = loadConfig(configDir);
    const normal = { ...config.game.presets.normal, litChanceStart: 0.9, litChanceMax: 0.5 };
    const result = gameConfigSchema.safeParse({
      presets: { ...config.game.presets, normal },
    });
    expect(result.success).toBe(false);
  });
});
