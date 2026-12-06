// Stats cards and the "runs per 15 minutes" bar chart (plain divs).

import { TIERS } from '@allnighter/shared';
import { h } from './dom';
import { barHeights, clockTime, percent } from './format';
import type { AdminStatsDetails } from './types';

function statCard(label: string, value: string | number, note?: string): HTMLElement {
  return h(
    'div',
    { className: 'stat' },
    h('div', { className: 'stat-value' }, value),
    h('div', { className: 'stat-label' }, label),
    note ? h('div', { className: 'stat-note' }, note) : null,
  );
}

function leaderText(stats: AdminStatsDetails): string {
  const leader = stats.leader;
  return leader ? `${leader.nickname} (${leader.score})` : 'nobody yet';
}

export function renderStats(container: HTMLElement, stats: AdminStatsDetails): void {
  const tierCards = TIERS.map((tier) =>
    statCard(tier, stats.tierCounts[tier], `${stats.prizesClaimed[tier]} handed out`),
  );
  container.replaceChildren(
    statCard('players', stats.players),
    statCard('runs', stats.totalRuns, `${stats.finishedRuns} finished`),
    statCard('average score', stats.averageScore),
    statCard('average floor', stats.averageFloor),
    statCard('revival success', percent(stats.revivalSuccessRate), 'of finished runs'),
    statCard('leader', leaderText(stats)),
    ...tierCards,
  );
}

export function renderChart(container: HTMLElement, stats: AdminStatsDetails): void {
  const buckets = stats.runsPer15Min;
  const heights = barHeights(buckets);
  const bars = buckets.map((bucket, i) => {
    const fill = h('div', { className: 'bar-fill' });
    fill.style.height = `${heights[i] ?? 0}%`;
    return h(
      'div',
      { className: 'bar', title: `${clockTime(bucket.start)}: ${bucket.count} runs` },
      h('span', { className: 'bar-count' }, bucket.count || ''),
      fill,
      h('span', { className: 'bar-label' }, i % 2 === 0 ? clockTime(bucket.start) : ''),
    );
  });
  container.replaceChildren(h('div', { className: 'chart' }, ...bars));
}
