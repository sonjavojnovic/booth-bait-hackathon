// Live connection to the server: WS /ws/board with automatic reconnect.
// While the socket is down it polls GET /api/board every 5 s, so the TV never freezes.

import type { BoardServerMessage } from '@allnighter/shared';
import { api, boardSocketUrl } from '../net/api';
import { POLL_INTERVAL_MS, reconnectDelayMs, type BoardData } from './logic';

export interface BoardConnectionHandlers {
  onSnapshot: (snapshot: BoardData) => void;
  onOnlineChange: (online: boolean) => void;
}

export function connectBoard(handlers: BoardConnectionHandlers): void {
  let attempt = 0;
  let pollTimer: ReturnType<typeof setInterval> | undefined;

  const poll = async (): Promise<void> => {
    try {
      handlers.onSnapshot((await api.getBoard()) as BoardData);
    } catch {
      // Still offline; the next poll or the reconnect will fix it.
    }
  };

  const startPolling = (): void => {
    if (pollTimer) return;
    void poll();
    pollTimer = setInterval(() => void poll(), POLL_INTERVAL_MS);
  };

  const stopPolling = (): void => {
    clearInterval(pollTimer);
    pollTimer = undefined;
  };

  const handleMessage = (event: MessageEvent): void => {
    let message: BoardServerMessage;
    try {
      message = JSON.parse(String(event.data)) as BoardServerMessage;
    } catch {
      return;
    }
    if (message.type === 'snapshot') handlers.onSnapshot(message.snapshot as BoardData);
    else void poll(); // 'runUpdate': simplest correct reaction is a fresh snapshot
  };

  const open = (): void => {
    const socket = new WebSocket(boardSocketUrl());
    socket.addEventListener('open', () => {
      attempt = 0;
      stopPolling();
      handlers.onOnlineChange(true);
    });
    socket.addEventListener('message', handleMessage);
    socket.addEventListener('close', () => {
      handlers.onOnlineChange(false);
      startPolling();
      setTimeout(open, reconnectDelayMs(attempt++));
    });
    // 'error' is always followed by 'close', which handles the reconnect.
  };

  open();
}
