// Owner: S5 admin. Entry for admin.html (staff page on the booth laptop or a phone).
// PIN login, then stats (auto refresh every 10 s), settings, runs and day tools.

import './admin.css';
import { AdminApiError, adminApi } from './api';
import { createDayView } from './dayView';
import { errorText, h, section, showStatus } from './dom';
import { clockTime } from './format';
import { createRunsView } from './runsView';
import { renderSettings } from './settingsView';
import { renderChart, renderStats } from './statsView';
import type { AdminSettingsDetails, AdminStatsDetails } from './types';

const PIN_KEY = 'allnighter-admin-pin';
const REFRESH_MS = 10_000;

let refreshTimer: ReturnType<typeof setInterval> | undefined;

function root(): HTMLElement {
  return document.querySelector<HTMLElement>('#app')!;
}

function logout(message?: string): void {
  clearInterval(refreshTimer);
  localStorage.removeItem(PIN_KEY);
  showLogin(message);
}

function showLogin(message = ''): void {
  const pin = h('input', {
    type: 'password',
    autocomplete: 'current-password',
    placeholder: 'PIN',
  });
  const error = h('p', { className: 'error-text' }, message);
  const button = h('button', { className: 'big', type: 'submit' }, 'Open admin');
  const form = h(
    'form',
    { className: 'card login' },
    h('h1', {}, 'ALL-NIGHTER admin'),
    pin,
    button,
    error,
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    try {
      await adminApi(pin.value).stats();
      localStorage.setItem(PIN_KEY, pin.value);
      showDashboard(pin.value);
    } catch (e) {
      error.textContent =
        e instanceof AdminApiError && e.status === 401 ? 'Wrong PIN' : errorText(e);
    } finally {
      button.disabled = false;
    }
  });
  root().replaceChildren(h('div', { id: 'status', className: 'status' }), form);
  pin.focus();
}

function header() {
  const title = h('h1', {}, 'ALL-NIGHTER admin');
  const started = h('span', {});
  const join = h('a', { target: '_blank', rel: 'noopener' });
  const logoutButton = h('button', { className: 'small', type: 'button' }, 'Log out');
  logoutButton.addEventListener('click', () => logout());

  const element = h(
    'header',
    { className: 'card top' },
    title,
    h('p', {}, started),
    h('p', {}, 'Join link: ', join),
    h(
      'p',
      { className: 'links' },
      h('a', { href: '/board', target: '_blank', className: 'button-link' }, 'Open /board'),
      logoutButton,
    ),
  );
  const update = (stats: AdminStatsDetails): void => {
    title.textContent = stats.eventName;
    started.textContent = `Started ${clockTime(stats.eventStartedAt)} · difficulty ${stats.activePreset}`;
    join.textContent = stats.joinUrl || 'not set (launch script posts it)';
    join.href = stats.joinUrl || '#';
  };
  return { element, update };
}

function showDashboard(pin: string): void {
  const api = adminApi(pin);
  const top = header();
  const statsGrid = h('div', { className: 'stats' });
  const chart = h('div', {});
  const settingsBox = h('div', {});
  const runs = createRunsView(api);
  let eventName = '';
  const day = createDayView(
    api,
    () => eventName,
    () => void refreshAll(),
  );

  const onSettings = (settings: AdminSettingsDetails): void => {
    eventName = settings.eventName;
    day.updateLabel();
    renderSettings(settingsBox, settings, api, (saved) => {
      onSettings(saved);
      void refreshStats();
    });
  };

  async function refreshStats(): Promise<void> {
    const stats = await api.stats();
    eventName = stats.eventName;
    top.update(stats);
    renderStats(statsGrid, stats);
    renderChart(chart, stats);
  }

  async function refreshAll(): Promise<void> {
    try {
      await Promise.all([refreshStats(), runs.refresh(), api.settings().then(onSettings)]);
      day.updateLabel();
    } catch (error) {
      handleError(error);
    }
  }

  function handleError(error: unknown): void {
    if (error instanceof AdminApiError && error.status === 401) logout('PIN changed, log in again');
    else showStatus(errorText(error), 'error');
  }

  root().replaceChildren(
    h('div', { id: 'status', className: 'status' }),
    top.element,
    section('Tonight', statsGrid),
    section('Runs started per 15 minutes (last 3 hours)', chart),
    settingsBox,
    runs.element,
    day.element,
  );

  void refreshAll();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.hidden) return;
    Promise.all([refreshStats(), runs.refresh()]).catch(handleError);
  }, REFRESH_MS);
}

function start(): void {
  const pin = localStorage.getItem(PIN_KEY);
  if (pin) showDashboard(pin);
  else showLogin();
}

start();
