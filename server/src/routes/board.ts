// Owner: S3 server + board. GET /api/board and the snapshot builder shared with ws.ts.

import type { FastifyPluginAsync } from 'fastify';
import { ROUTES, type BoardSnapshot } from '@allnighter/shared';
import { appState } from '../appState';
import { getBoardData, getCurrentEvent, getDb, type Db } from '../db';
import { rateLimitHook } from './run';

/**
 * BoardSnapshot plus the number of different nicknames that played this event.
 * TODO(S3): move totalPlayers into BoardSnapshot, see docs/CONTRACT_REQUESTS.md.
 */
export type BoardSnapshotWithPlayers = BoardSnapshot & { totalPlayers: number };

/**
 * Everything the scoreboard shows, for the current event. `top[0]` is tonight's leader
 * (the big prize). `joinUrl` is the current public tunnel link from appState.
 */
export function buildBoardSnapshot(db: Db = getDb(), now = Date.now()): BoardSnapshotWithPlayers {
  const event = getCurrentEvent(db, appState.config.event.eventName, now);
  const data = getBoardData(event.id, db);
  return {
    eventName: event.name,
    joinUrl: appState.publicUrl,
    top: data.top,
    recent: data.recent,
    totalRuns: data.totalRuns,
    totalPlayers: data.totalPlayers,
    updatedAt: now,
  };
}

export interface BoardRoutesOptions {
  db?: Db;
}

const boardRoutes: FastifyPluginAsync<BoardRoutesOptions> = async (app, options) => {
  app.addHook('onRequest', rateLimitHook);

  app.get(ROUTES.board, async () => buildBoardSnapshot(options.db ?? getDb()));
};

export default boardRoutes;
