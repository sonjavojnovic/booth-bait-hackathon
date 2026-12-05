// Owner: S5 admin. Entry for admin.html (staff page).

function start(): void {
  const root = document.querySelector<HTMLElement>('#app');
  if (root) root.textContent = 'ALL-NIGHTER admin (placeholder)';
  // TODO(S5 admin): PIN prompt, stats, settings, reset, claim prize, hide run.
}

start();
