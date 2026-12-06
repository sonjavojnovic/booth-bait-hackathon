// Owner: S3 server + board. Entry for board.html (big-screen scoreboard).

import './board.css';
import { connectBoard } from './connection';
import { BoardView } from './view';

function start(): void {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) return;
  document.body.classList.add('board-page');
  const view = new BoardView(root);
  connectBoard({
    onSnapshot: (snapshot) => view.render(snapshot),
    onOnlineChange: (online) => view.setOnline(online),
  });
}

start();
