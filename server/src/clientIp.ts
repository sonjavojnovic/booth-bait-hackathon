import type { FastifyRequest } from 'fastify';

/** Real player IP. Players come through a Cloudflare tunnel, so prefer CF-Connecting-IP. */
export function clientIp(request: FastifyRequest): string {
  const cfIp = request.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.length > 0) return cfIp;
  return request.ip;
}
