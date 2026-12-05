import type { FastifyPluginAsync } from 'fastify';

// Owner: S3 server + board. WS /ws/board goes here (@fastify/websocket is already registered).
const wsRoutes: FastifyPluginAsync = async () => {
  // TODO(S3 server + board): app.get(ROUTES.boardWs, { websocket: true }, ...)
};

export default wsRoutes;
