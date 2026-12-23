import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AccessPolicy } from '../access.js';

const API = '/api/v1/';
export const WS_ROUTE = '/api/v1/ws';

/** Routes that need no token, by their full pattern — never by prefix. */
const OPEN_ROUTES = new Set(['/api/v1/health', '/api/v1/pair', '/api/v1/pair/setup']);

const READING = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The pairing token a request carries: `Authorization: Bearer …` or `?token=`. */
export function tokenOf(req: Pick<FastifyRequest, 'headers' | 'query'>): string | null {
  const header = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
  if (header) return header;
  if (typeof req.query === 'object' && req.query && 'token' in req.query) {
    // Query parsers turn unescaped + into space; restore for base64 tokens.
    return String((req.query as { token?: string }).token ?? '').replace(/ /g, '+') || null;
  }
  return null;
}

/**
 * Whether a browser sent this from a page of this host. Browsers put `Origin` on every WebSocket
 * and every writing request, and no page can change it; apps and scripts send none.
 */
export function fromOwnPage({ headers }: Pick<FastifyRequest, 'headers'>): boolean {
  if (headers.origin === undefined) return true;
  try {
    const origin = new URL(headers.origin);
    // Parsed alike, so a default port (":80") counts the same with and without it.
    return origin.host !== '' && origin.host === new URL(`${origin.protocol}//${headers.host}`).host;
  } catch {
    return false; // "null": a sandboxed frame or a local file
  }
}

/**
 * Guards every API route. It looks at the route the router found, not at the URL as sent:
 * `/%61pi/v1/…` reaches the same handler as `/api/v1/…`.
 */
export function guardApi(app: FastifyInstance, access: AccessPolicy): void {
  app.addHook('onRequest', async (req, reply) => {
    const route = req.routeOptions.url;
    if (!route?.startsWith(API)) return;
    // No CORS headers go out, so other websites cannot read answers. That alone does not stop
    // them from sending: simple POSTs and WebSockets go through without asking.
    if ((route === WS_ROUTE || !READING.has(req.method)) && !fromOwnPage(req)) {
      return reply.code(403).send({ error: 'Requests from other websites are not allowed' });
    }
    if (OPEN_ROUTES.has(route) || access.allows(tokenOf(req))) return;
    return reply.code(401).send({ error: 'unauthorized' });
  });
}
