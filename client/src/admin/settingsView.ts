// Difficulty switch, tier editor, revival topics and event name.
// Every save goes to PUT /api/admin/settings and applies to new runs right away.

import { TIERS, type QuizTopic, type Tier, type TierRule } from '@allnighter/shared';
import type { AdminApi } from './api';
import { busyClick, errorText, h, section, showStatus } from './dom';
import { presetDetails } from './format';
import type { AdminSettingsDetails, SettingsUpdate } from './types';

type OnSaved = (settings: AdminSettingsDetails) => void;

async function save(api: AdminApi, update: SettingsUpdate, onSaved: OnSaved, done: string) {
  try {
    onSaved(await api.saveSettings(update));
    showStatus(done);
  } catch (error) {
    showStatus(errorText(error), 'error');
  }
}

function difficultySection(s: AdminSettingsDetails, api: AdminApi, onSaved: OnSaved) {
  const buttons = s.presets.map((preset) => {
    const active = preset.name === s.activePreset;
    const button = h(
      'button',
      { className: `big choice${active ? ' active' : ''}`, type: 'button' },
      h('strong', {}, preset.name),
      h('small', {}, presetDetails(preset)),
    );
    busyClick(button, () =>
      save(api, { activePreset: preset.name }, onSaved, `Difficulty: ${preset.name} (new runs)`),
    );
    return button;
  });
  return section(
    'Difficulty',
    h('div', { className: 'choices' }, ...buttons),
    h('p', { className: 'hint' }, 'Runs already playing keep their difficulty.'),
  );
}

function tierRow(tier: Tier, rule: TierRule) {
  const score = h('input', {
    type: 'number',
    min: '0',
    step: '10',
    value: String(rule.minScore),
    inputMode: 'numeric',
  });
  const needsRevival = h('input', { type: 'checkbox', checked: rule.minCorrect === 1 });
  const row = h(
    'div',
    { className: 'tier-row' },
    h('strong', { className: 'tier-name' }, tier),
    h('label', {}, 'min score ', score),
    h('label', { className: 'check' }, needsRevival, ' needs correct revival answer'),
  );
  const read = (): TierRule => ({
    minScore: Math.max(0, Math.round(Number(score.value) || 0)),
    minCorrect: needsRevival.checked ? 1 : 0,
  });
  return { row, read };
}

function tiersSection(s: AdminSettingsDetails, api: AdminApi, onSaved: OnSaved) {
  const rows = TIERS.map((tier) => ({ tier, ...tierRow(tier, s.tiers[tier]) }));
  const button = h('button', { className: 'big', type: 'button' }, 'Save tiers');
  busyClick(button, () => {
    const tiers = Object.fromEntries(rows.map((r) => [r.tier, r.read()])) as Record<Tier, TierRule>;
    return save(api, { tiers }, onSaved, 'Tiers saved (new runs)');
  });
  return section(
    'Merch tiers',
    ...rows.map((r) => r.row),
    h('p', { className: 'hint' }, 'A player gets the highest tier whose rules they meet.'),
    button,
  );
}

function topicsSection(s: AdminSettingsDetails, api: AdminApi, onSaved: OnSaved) {
  const boxes = s.topics.map((t) => {
    const box = h('input', { type: 'checkbox', checked: s.revivalTopics.includes(t.topic) });
    const label = h('label', { className: 'check' }, box, ` ${t.topic} (${t.questions} questions)`);
    return { topic: t.topic, box, label };
  });
  const button = h('button', { className: 'big', type: 'button' }, 'Save topics');
  busyClick(button, () => {
    const revivalTopics: QuizTopic[] = boxes.filter((b) => b.box.checked).map((b) => b.topic);
    return save(api, { revivalTopics }, onSaved, 'Revival topics saved');
  });
  return section('Revival question topics', ...boxes.map((b) => b.label), button);
}

function eventNameSection(s: AdminSettingsDetails, api: AdminApi, onSaved: OnSaved) {
  const input = h('input', { type: 'text', value: s.eventName, maxLength: 60 });
  const button = h('button', { className: 'big', type: 'button' }, 'Rename event');
  busyClick(button, () => save(api, { eventName: input.value }, onSaved, 'Event renamed'));
  return section('Event name (shown on the board)', input, button);
}

export function renderSettings(
  container: HTMLElement,
  settings: AdminSettingsDetails,
  api: AdminApi,
  onSaved: OnSaved,
): void {
  container.replaceChildren(
    difficultySection(settings, api, onSaved),
    tiersSection(settings, api, onSaved),
    topicsSection(settings, api, onSaved),
    eventNameSection(settings, api, onSaved),
  );
}
