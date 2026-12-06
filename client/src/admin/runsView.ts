// Runs table with search, Claim and Hide buttons.

import type { AdminApi } from './api';
import { busyClick, errorText, h, section, showStatus } from './dom';
import { clockTime, revivalLabel } from './format';
import type { AdminRunDetails } from './types';

const COLUMNS = [
  'Code',
  'Nickname',
  'Score',
  'Floors',
  'Hearts lost',
  'Revival',
  'Tier',
  'Prize',
  'Board',
];

function claimButton(run: AdminRunDetails, api: AdminApi, refresh: () => Promise<void>) {
  const finished = run.finishedAt !== null;
  const text = run.prizeClaimed
    ? `Claimed ${run.claimedAt ? clockTime(run.claimedAt) : ''}`
    : finished
      ? 'Claim'
      : 'playing';
  const button = h(
    'button',
    {
      className: `small${run.prizeClaimed ? ' done' : ''}`,
      type: 'button',
      disabled: !finished,
    },
    text,
  );
  busyClick(button, async () => {
    const undo = run.prizeClaimed;
    if (undo && !confirm(`Take back the prize mark of ${run.nickname}?`)) return;
    try {
      await api.claimRun(run.runId, !undo);
      showStatus(undo ? `${run.nickname}: claim removed` : `${run.nickname}: prize handed out`);
      await refresh();
    } catch (error) {
      showStatus(errorText(error), 'error');
    }
  });
  return button;
}

function hideButton(run: AdminRunDetails, api: AdminApi, refresh: () => Promise<void>) {
  const button = h('button', { className: 'small', type: 'button' }, run.hidden ? 'Show' : 'Hide');
  busyClick(button, async () => {
    try {
      await api.hideRun(run.runId, !run.hidden);
      showStatus(run.hidden ? `${run.nickname} is back on the board` : `${run.nickname} hidden`);
      await refresh();
    } catch (error) {
      showStatus(errorText(error), 'error');
    }
  });
  return button;
}

function runRow(run: AdminRunDetails, api: AdminApi, refresh: () => Promise<void>) {
  const cell = (value: string | number, className = ''): HTMLTableCellElement =>
    h('td', { className }, value);
  return h(
    'tr',
    { className: run.hidden ? 'hidden-run' : '' },
    cell(run.shortCode, 'mono'),
    cell(run.nickname),
    cell(run.finishedAt === null ? '-' : run.score, 'num'),
    cell(run.floors, 'num'),
    cell(run.heartsLost, 'num'),
    cell(revivalLabel(run.revivalCorrect)),
    cell(run.tier ?? '-'),
    h('td', {}, claimButton(run, api, refresh)),
    h('td', {}, hideButton(run, api, refresh)),
  );
}

export function createRunsView(api: AdminApi) {
  const search = h('input', {
    type: 'search',
    placeholder: 'Search nickname or code',
    autocomplete: 'off',
  });
  const body = h('tbody');
  const table = h(
    'table',
    { className: 'runs' },
    h('thead', {}, h('tr', {}, ...COLUMNS.map((c) => h('th', {}, c)))),
    body,
  );
  const empty = h('p', { className: 'hint' }, '');

  async function refresh(): Promise<void> {
    const { runs } = await api.runs(search.value);
    body.replaceChildren(...runs.map((run) => runRow(run, api, refresh)));
    empty.textContent =
      runs.length === 0 ? 'No runs found.' : `Showing ${runs.length} newest runs.`;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => refresh().catch((e: unknown) => showStatus(errorText(e), 'error')),
      300,
    );
  });

  const element = section('Runs', search, h('div', { className: 'table-wrap' }, table), empty);
  return { element, refresh };
}
