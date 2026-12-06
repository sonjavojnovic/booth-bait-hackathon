// Runs table with search, a "Prize winners" filter, and Claim / Allow replay / Hide buttons.
// Emails are shown in full: this page is behind the PIN. They are never stored in the browser.

import type { AdminApi } from './api';
import { busyClick, errorText, h, section, showStatus } from './dom';
import { clockTime, replayMessage, revivalLabel } from './format';
import type { AdminRunDetails, RunsFilter } from './types';

const COLUMNS = [
  'Code',
  'Nickname',
  'Email',
  'Score',
  'Floors',
  'Hearts lost',
  'Revival',
  'Tier',
  'Prize',
  'Board',
];

type Refresh = () => Promise<void>;

/** Runs one button action, shows its message (or the error) and reloads the table. */
async function act(action: () => Promise<string>, refresh: Refresh): Promise<void> {
  try {
    showStatus(await action());
    await refresh();
  } catch (error) {
    showStatus(errorText(error), 'error');
  }
}

function claimButton(run: AdminRunDetails, api: AdminApi, refresh: Refresh) {
  const text = run.prizeClaimed
    ? `Claimed ${run.claimedAt ? clockTime(run.claimedAt) : ''}`
    : 'Claim';
  const button = h(
    'button',
    { className: `small${run.prizeClaimed ? ' done' : ''}`, type: 'button' },
    text,
  );
  busyClick(button, async () => {
    const undo = run.prizeClaimed;
    if (undo && !confirm(`Take back the prize mark of ${run.nickname}?`)) return;
    await act(async () => {
      await api.claimRun(run.runId, !undo);
      return undo ? `${run.nickname}: claim removed` : `${run.nickname}: prize handed out`;
    }, refresh);
  });
  return button;
}

/** Only for runs that never finished (the phone died): frees the email to play again. */
function replayButton(run: AdminRunDetails, api: AdminApi, refresh: Refresh) {
  const button = h('button', { className: 'small warn', type: 'button' }, 'Allow replay');
  busyClick(button, async () => {
    const question = `Let ${run.nickname} play again? Only do this if their run broke off.`;
    if (!confirm(question)) return;
    await act(async () => {
      const { released } = await api.allowReplay(run.runId);
      return replayMessage(run.nickname, released, run.email !== null);
    }, refresh);
  });
  return button;
}

function hideButton(run: AdminRunDetails, api: AdminApi, refresh: Refresh) {
  const button = h('button', { className: 'small', type: 'button' }, run.hidden ? 'Show' : 'Hide');
  busyClick(button, () =>
    act(async () => {
      await api.hideRun(run.runId, !run.hidden);
      return run.hidden ? `${run.nickname} is back on the board` : `${run.nickname} hidden`;
    }, refresh),
  );
  return button;
}

function runRow(run: AdminRunDetails, api: AdminApi, refresh: Refresh) {
  const finished = run.finishedAt !== null;
  const cell = (value: string | number, className = ''): HTMLTableCellElement =>
    h('td', { className }, value);
  return h(
    'tr',
    { className: run.hidden ? 'hidden-run' : '' },
    cell(run.shortCode, 'mono'),
    cell(run.nickname),
    cell(run.email ?? '-', 'email'),
    cell(finished ? run.score : 'playing', 'num'),
    cell(run.floors, 'num'),
    cell(run.heartsLost, 'num'),
    cell(revivalLabel(run.revivalCorrect)),
    cell(run.tier ?? '-'),
    h('td', {}, finished ? claimButton(run, api, refresh) : replayButton(run, api, refresh)),
    h('td', {}, hideButton(run, api, refresh)),
  );
}

function filterButtons(onChange: (filter: RunsFilter) => void) {
  const options: Array<[RunsFilter, string]> = [
    ['all', 'All runs'],
    ['winners', 'Prize winners'],
  ];
  const buttons = options.map(([filter, label]) => {
    const button = h('button', { className: 'small', type: 'button' }, label);
    button.addEventListener('click', () => {
      for (const b of buttons) b.classList.toggle('active', b === button);
      onChange(filter);
    });
    return button;
  });
  buttons[0]?.classList.add('active');
  return h('div', { className: 'filters' }, ...buttons);
}

export function createRunsView(api: AdminApi) {
  let filter: RunsFilter = 'all';
  const search = h('input', {
    type: 'search',
    placeholder: 'Search nickname, email or code',
    autocomplete: 'off',
  });
  const body = h('tbody');
  const table = h(
    'table',
    { className: 'runs' },
    h('thead', {}, h('tr', {}, ...COLUMNS.map((c) => h('th', {}, c)))),
    body,
  );
  const summary = h('p', { className: 'hint' }, '');

  async function refresh(): Promise<void> {
    const { runs } = await api.runs(search.value, filter);
    body.replaceChildren(...runs.map((run) => runRow(run, api, refresh)));
    const what = filter === 'winners' ? 'prize winners' : 'newest runs';
    summary.textContent = runs.length === 0 ? 'No runs found.' : `Showing ${runs.length} ${what}.`;
  }

  const reload = (): void =>
    void refresh().catch((e: unknown) => showStatus(errorText(e), 'error'));

  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(reload, 300);
  });

  const filters = filterButtons((next) => {
    filter = next;
    reload();
  });

  const element = section(
    'Runs',
    search,
    filters,
    h('div', { className: 'table-wrap' }, table),
    summary,
  );
  return { element, refresh };
}
