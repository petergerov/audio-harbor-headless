import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { saveConfig } from '../../config.js';
import { folderStarts, listFolder, suggestName } from '../../drives.js';
import { HarborError } from '../../errors.js';
import type { SourceOrigin } from '../../library/origins.js';
import type { AppContext } from '../context.js';
import { OneOf } from '../schemas.js';

const FolderPath = Type.Object({ path: Type.String() });
const Limit = Type.Optional(Type.Integer());

/** What the remote shows for setting a folder up to mount on its own; null: nothing to offer. */
function automountOffer(origin: SourceOrigin | null) {
  if (!origin) return null;
  return {
    kind: origin.kind,
    source: origin.kind === 'share' ? origin.share : `UUID ${origin.uuid} (${origin.fsType})`,
    mountPoint: origin.mountPoint,
    suggestedName: suggestName(path.basename(origin.mountPoint)),
  };
}

/** Library folders, scanning, browsing, search and covers. */
export const libraryRoutes =
  ({ catalogue, getConfig, origins, settings, sources }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    app.get('/api/v1/mounts', async () =>
      getConfig().library.roots.map((p) => ({
        id: Buffer.from(p).toString('base64url'),
        path: p,
        displayName: path.basename(p),
        state: sources.state(p),
        automount: automountOffer(origins.get(p)),
      }))
    );

    app.post('/api/v1/mounts', { schema: { body: FolderPath } }, async (req) => {
      const p = path.resolve(req.body.path);
      // Async: a path on a share that is gone must not stall the server.
      const st = await fs.promises.stat(p).catch(() => null);
      if (!st?.isDirectory()) throw new HarborError('invalid directory');
      const cfg = getConfig();
      if (!cfg.library.roots.includes(p)) cfg.library.roots.push(p);
      saveConfig(cfg);
      settings.changed();
      void sources.checkAll();
      // No scan here — the library reads the new folder on Rescan.
      return { roots: cfg.library.roots };
    });

    app.delete('/api/v1/mounts', { schema: { body: FolderPath } }, async (req) => {
      const cfg = getConfig();
      cfg.library.roots = cfg.library.roots.filter((r) => r !== req.body.path);
      saveConfig(cfg);
      origins.keep(cfg.library.roots);
      settings.changed();
      void sources.checkAll();
      return { roots: cfg.library.roots };
    });

    // Folder picker: the folders inside `path`, or the places to start from without it.
    app.get(
      '/api/v1/folders',
      { schema: { querystring: Type.Partial(FolderPath) } },
      async (req) => {
        if (!req.query.path) return { path: null, parent: null, folders: folderStarts(os.homedir()) };
        try {
          return listFolder(req.query.path);
        } catch {
          throw new HarborError('Folder not readable');
        }
      }
    );

    // Starts a scan (or joins the running one) and answers at once; progress comes over the
    // WebSocket as `scan` and from GET /api/v1/library/scan.
    app.post('/api/v1/library/rescan', async (req) => {
      void catalogue.scanRoots(getConfig().library.roots).catch((err) => req.log.warn(err, 'Scan failed'));
      return catalogue.progress;
    });

    app.get('/api/v1/library/scan', async () => catalogue.progress);

    // With q only what it finds, named like it first: artists in artists, albums in albums …
    app.get(
      '/api/v1/browse',
      {
        schema: {
          querystring: Type.Object({
            scope: Type.Optional(OneOf('folders', 'albums', 'artists', 'playlists', 'labels')),
            path: Type.Optional(Type.String()),
            q: Type.Optional(Type.String()),
            limit: Limit,
          }),
        },
      },
      async ({ query }) => ({
        items: catalogue.browse(
          query.scope ?? 'albums',
          getConfig().library.roots,
          query.path,
          query.q,
          query.limit
        ),
      })
    );

    // Songs only, whatever the scope.
    app.get(
      '/api/v1/search',
      { schema: { querystring: Type.Object({ q: Type.Optional(Type.String()), limit: Limit }) } },
      async ({ query }) => ({ items: catalogue.search(query.q ?? '', query.limit ?? 50) })
    );

    app.get(
      '/api/v1/artwork/:hash',
      { schema: { params: Type.Object({ hash: Type.String() }) } },
      async (req, reply) => {
        const file = catalogue.artworkFile(req.params.hash);
        if (!file) throw new HarborError('not found', 404);
        const buf = await fs.promises.readFile(file);
        const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
        reply.header('Cache-Control', 'private, max-age=604800, immutable');
        return reply.type(isPng ? 'image/png' : 'image/jpeg').send(buf);
      }
    );
  };
