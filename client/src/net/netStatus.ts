// A small online/offline status that any screen can show.
//
//   import { onNetStatus } from '../net/netStatus';
//   const stop = onNetStatus(({ online, pending }) => { badge.hidden = online && pending === 0; });
//
// `online` is false when the browser says so, or when the last API request could not reach
// the server at all (no answer, timeout). Any answer from the server, even an error, means online.
// `pending` is the number of results still waiting in the outbox (sent when the signal returns).

export interface NetStatus {
  online: boolean;
  pending: number;
}

type Listener = (status: NetStatus) => void;

const listeners = new Set<Listener>();
let lastRequestReachedServer = true;
let pending = 0;

function browserSaysOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function getNetStatus(): NetStatus {
  return { online: browserSaysOnline() && lastRequestReachedServer, pending };
}

function emit(): void {
  const status = getNetStatus();
  for (const listener of listeners) listener(status);
}

/** Calls `listener` now and on every change. Returns a function that stops listening. */
export function onNetStatus(listener: Listener): () => void {
  listeners.add(listener);
  listener(getNetStatus());
  return () => listeners.delete(listener);
}

/** Called by api.ts after every request. */
export function reportReachable(reached: boolean): void {
  if (reached === lastRequestReachedServer) return;
  lastRequestReachedServer = reached;
  emit();
}

/** Called by the outbox when its size changes. */
export function reportPending(count: number): void {
  if (count === pending) return;
  pending = count;
  emit();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', emit);
  window.addEventListener('offline', emit);
}
