// Export CSV and "Reset day" (archives the event; nothing is deleted).

import type { AdminApi } from './api';
import { busyClick, errorText, h, section, showStatus } from './dom';

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: fileName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportSection(api: AdminApi): HTMLElement {
  const button = h('button', { className: 'big', type: 'button' }, 'Export CSV');
  busyClick(button, async () => {
    try {
      const { blob, fileName } = await api.exportCsv();
      downloadBlob(blob, fileName);
    } catch (error) {
      showStatus(errorText(error), 'error');
    }
  });
  return section('Export', h('p', { className: 'hint' }, 'All runs of the current event.'), button);
}

function resetSection(api: AdminApi, currentName: () => string, onReset: () => void) {
  const newName = h('input', { type: 'text', placeholder: 'New day', maxLength: 60 });
  const typed = h('input', { type: 'text', autocomplete: 'off' });
  const typedLabel = h('label', {}, '');
  const button = h('button', { className: 'big danger', type: 'button' }, 'Reset day');
  // One id per reset: a retried click after a network error cannot archive twice.
  let clientRunId = crypto.randomUUID();

  const updateLabel = (): void => {
    typedLabel.replaceChildren(`Type "${currentName()}" to confirm`, typed);
  };
  updateLabel();

  busyClick(button, async () => {
    const name = newName.value.trim() || 'New day';
    if (!confirm(`Archive "${currentName()}" and start "${name}"? The board starts empty.`)) return;
    try {
      const result = await api.reset(clientRunId, name, typed.value);
      clientRunId = crypto.randomUUID();
      newName.value = '';
      typed.value = '';
      showStatus(`New event "${result.eventName}" started`);
      onReset();
    } catch (error) {
      showStatus(errorText(error), 'error');
    }
  });

  const element = section(
    'Reset day',
    h(
      'p',
      { className: 'hint' },
      'Archives tonight’s event and starts an empty board. No data is deleted.',
    ),
    h('label', {}, 'New event name', newName),
    typedLabel,
    button,
  );
  return { element, updateLabel };
}

export function createDayView(api: AdminApi, currentName: () => string, onReset: () => void) {
  const reset = resetSection(api, currentName, onReset);
  const element = h('div', {}, exportSection(api), reset.element);
  return { element, updateLabel: reset.updateLabel };
}
