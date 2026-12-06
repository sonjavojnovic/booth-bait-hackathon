// Export CSV, "Delete email data" and "Reset day" (archives the event; nothing is deleted).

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

export const DELETE_EMAILS_WARNING =
  'Deletes every stored email in all events. Do this after prize winners were contacted. ' +
  'People in the current event could then play again.';

function deleteEmailsSection(api: AdminApi, onDeleted: () => void): HTMLElement {
  const typed = h('input', { type: 'text', autocomplete: 'off', placeholder: 'DELETE' });
  const button = h('button', { className: 'big danger', type: 'button' }, 'Delete email data');
  // One id per deletion, so a retried click after a network error answers the same count.
  let clientRunId = crypto.randomUUID();

  busyClick(button, async () => {
    if (typed.value !== 'DELETE') {
      showStatus('Type DELETE (capital letters) to confirm', 'error');
      return;
    }
    if (!confirm(DELETE_EMAILS_WARNING)) return;
    try {
      const { cleared } = await api.deleteEmails(clientRunId, typed.value);
      clientRunId = crypto.randomUUID();
      typed.value = '';
      showStatus(`Cleared ${cleared} emails`);
      onDeleted();
    } catch (error) {
      showStatus(errorText(error), 'error');
    }
  });

  return section(
    'Delete email data',
    h('p', { className: 'hint' }, DELETE_EMAILS_WARNING, ' Runs, scores and prizes stay.'),
    h('label', {}, 'Type DELETE to confirm', typed),
    button,
  );
}

export function createDayView(api: AdminApi, currentName: () => string, onChange: () => void) {
  const reset = resetSection(api, currentName, onChange);
  const element = h(
    'div',
    {},
    exportSection(api),
    deleteEmailsSection(api, onChange),
    reset.element,
  );
  return { element, updateLabel: reset.updateLabel };
}
