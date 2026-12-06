// Tiny DOM helpers. Text always goes in with textContent (never innerHTML), so a nickname
// can never inject HTML into the admin page.

type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(typeof child === 'number' ? String(child) : child);
  }
  return element;
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { className: 'card' }, h('h2', {}, title), ...children);
}

/** Runs an async click handler with the button disabled, so a double tap sends once. */
export function busyClick(button: HTMLButtonElement, action: () => Promise<void>): void {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
    }
  });
}

let statusTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows a short message in the status bar at the top of the page. */
export function showStatus(text: string, kind: 'ok' | 'error' = 'ok'): void {
  const bar = document.querySelector<HTMLElement>('#status');
  if (!bar) return;
  bar.textContent = text;
  bar.className = `status ${kind}`;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (bar.className = 'status'), kind === 'error' ? 6000 : 2500);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
