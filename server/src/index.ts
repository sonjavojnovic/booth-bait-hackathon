import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { ROUTES, type HealthResponse } from '@allnighter/shared';
import { loadConfig } from '@allnighter/shared/config';
import { initAppState } from './appState';
import { getCurrentEvent, getDb } from './db';
import { paths } from './paths';
import adminRoutes from './routes/admin';
import boardRoutes from './routes/board';
import quizRoutes from './routes/quiz';
import runRoutes from './routes/run';
import wsRoutes from './ws';

async function main(): Promise<void> {
  const config = loadConfig(paths.config);
  initAppState(config);
  getCurrentEvent(getDb(), config.event.eventName);

  const app = Fastify({ logger: true });
  await app.register(fastifyWebsocket);

  app.get(ROUTES.health, async (): Promise<HealthResponse> => ({ ok: true }));

  await app.register(runRoutes);
  await app.register(boardRoutes);
  await app.register(quizRoutes);
  await app.register(adminRoutes);
  await app.register(wsRoutes);

  await serveClientBuild(app);

  const port = Number(process.env.PORT ?? 8080);
  await app.listen({ host: '0.0.0.0', port });
}

/** In production, serve the Vite build from client/dist (/, /board, /admin). */
async function serveClientBuild(app: FastifyInstance): Promise<void> {
  if (!existsSync(join(paths.clientDist, 'index.html'))) {
    app.log.info('client/dist not found: run `npm run build` (in dev, use the Vite server)');
    return;
  }
  await app.register(fastifyStatic, {
    root: paths.clientDist,
    cacheControl: false,
    setHeaders: setCacheHeaders,
  });
  app.get('/board', (_request, reply) => reply.sendFile('board.html'));
  app.get('/admin', (_request, reply) => reply.sendFile('admin.html'));
}

/**
 * (S6) Hashed build files in /assets never change: phones keep them for a year.
 * Everything else (HTML, sw.js, manifest, icons) is revalidated on every load (ETag -> 304),
 * so a new build shows up right away.
 */
function setCacheHeaders(reply: FastifyReply, path: string): void {
  const hashedAsset = /[\\/]assets[\\/]/.test(path);
  reply.header('cache-control', hashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
