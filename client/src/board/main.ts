// Owner: S3 server + board. Entry for board.html (big-screen scoreboard).

function start(): void {
  const root = document.querySelector<HTMLElement>('#app');
  if (root) root.textContent = 'ALL-NIGHTER scoreboard (placeholder)';
  // TODO(S3 server + board): load api.getBoard(), then listen on /ws/board for updates.
}

start();
