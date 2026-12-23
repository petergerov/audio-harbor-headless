import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { loadPairing } from '../pairing.js';
import { webDistPath } from '../paths.js';
import type { AppContext } from './context.js';
import { setUpHttp } from './http.js';
import { accessRoutes } from './routes/access.js';
import { driveRoutes } from './routes/drives.js';
import { labelRoutes } from './routes/labels.js';
import { libraryRoutes } from './routes/library.js';
import { liveRoutes } from './routes/live.js';
import { outputRoutes } from './routes/output.js';
import { playbackRoutes } from './routes/playback.js';
import { playlistRoutes } from './routes/playlists.js';
import { rackRoutes } from './routes/rack.js';
import { recordingRoutes } from './routes/recording.js';
import { systemRoutes } from './routes/system.js';
import { guardApi } from './security.js';

const ROUTES = [
  accessRoutes,
  libraryRoutes,
  driveRoutes,
  playbackRoutes,
  outputRoutes,
  playlistRoutes,
  labelRoutes,
  rackRoutes,
  recordingRoutes,
  systemRoutes,
  liveRoutes,
];

/** REST and WebSocket under /api/v1, and the web remote for every other path. */
export async function buildServer(ctx: AppContext, options: FastifyServerOptions = { logger: true }) {
  const app = Fastify(options);
  // Before any route, so that every plugin inherits them.
  setUpHttp(app);
  guardApi(app, ctx.access);
  await app.register(websocket);

  const webRoot = webDistPath();
  if (fs.existsSync(webRoot)) {
    await app.register(fastifyStatic, { root: webRoot, prefix: '/', wildcard: false });
  }

  for (const routes of ROUTES) await app.register(routes(ctx));

  // SPA fallback
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
    const index = path.join(webRoot, 'index.html');
    if (fs.existsSync(index)) return reply.type('text/html').send(fs.readFileSync(index));
    return reply.code(404).send('Web UI not built. Run npm run build:web');
  });

  return app;
}

export function printPairingInfo(required: boolean): void {
  if (!required) {
    console.log('Remotes on this network connect without a code (Settings → About to require one)');
    return;
  }
  console.log(`Pairing PIN: ${loadPairing().pin}`);
}
