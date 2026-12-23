import path from 'node:path';
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { HarborError } from '../../errors.js';
import type { AppContext } from '../context.js';
import { fileErrorsAre400 } from '../http.js';
import { Id, Name, Paths, Selection, Strings } from '../schemas.js';

export const playlistRoutes =
  ({ catalogue, playback, getConfig }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    fileErrorsAre400(app); // the export folder

    app.get('/api/v1/playlists', async () => ({
      playlists: catalogue.listPlaylists().map((p) => ({ id: p.id, name: p.name, trackCount: p.paths.length })),
    }));

    app.post('/api/v1/playlists', { schema: { body: Name } }, async (req) => {
      const playlist = catalogue.createPlaylist(req.body.name);
      return { id: playlist.id, name: playlist.name, trackCount: playlist.paths.length };
    });

    app.patch('/api/v1/playlists/:id', { schema: { params: Id, body: Name } }, async (req) => {
      catalogue.renamePlaylist(req.params.id, req.body.name);
      return catalogue.getPlaylist(req.params.id);
    });

    app.delete('/api/v1/playlists/:id', { schema: { params: Id } }, async (req) => {
      catalogue.deletePlaylist(req.params.id);
      return { ok: true };
    });

    app.get('/api/v1/playlists/:id/tracks', { schema: { params: Id } }, async (req) => {
      const playlist = catalogue.getPlaylist(req.params.id);
      if (!playlist) throw new HarborError('playlist not found', 404);
      return { id: playlist.id, name: playlist.name, tracks: catalogue.playlistTracks(playlist.id) };
    });

    app.post('/api/v1/playlists/:id/items', { schema: { params: Id, body: Selection } }, async (req) => {
      const paths = catalogue.resolveSelectionPaths(getConfig().library.roots, req.body);
      if (!paths.length) throw new HarborError('nothing to add');
      const added = catalogue.addPathsToPlaylist(req.params.id, paths);
      return { added, trackCount: catalogue.getPlaylist(req.params.id)?.paths.length ?? 0 };
    });

    app.delete(
      '/api/v1/playlists/:id/items',
      {
        schema: {
          params: Id,
          body: Type.Object({ paths: Type.Optional(Strings), cataloguePath: Type.Optional(Type.String()) }),
        },
      },
      async ({ params, body }) => {
        const paths = [...(body.paths ?? []), ...(body.cataloguePath ? [body.cataloguePath] : [])];
        // What went, and the entries before: Undo puts them back in their places.
        const { removed, snapshot } = catalogue.removePathsFromPlaylist(params.id, paths);
        return { ok: true, removed, snapshot };
      }
    );

    // Undo for a removal: the removed entries back where they stood in the snapshot.
    app.post(
      '/api/v1/playlists/:id/restore',
      { schema: { params: Id, body: Type.Object({ snapshot: Strings, removed: Strings }) } },
      async ({ params, body }) => ({
        restored: catalogue.restorePlaylistPaths(params.id, body.snapshot, body.removed),
      })
    );

    // Playlists in the order they are listed; a list that no longer matches is ignored.
    app.put('/api/v1/playlists/order', { schema: { body: Type.Object({ ids: Strings }) } }, async (req) => ({
      moved: catalogue.reorderPlaylists(req.body.ids),
    }));

    // A playlist's songs as listed, in their new order; a queue playing it follows.
    app.put('/api/v1/playlists/:id/order', { schema: { params: Id, body: Paths } }, async (req) => {
      const moved = catalogue.reorderPlaylistTracks(req.params.id, req.body.paths);
      if (moved) playback.playlistReordered(req.params.id);
      return { moved };
    });

    // The playlists for several songs, each marked if it holds every one of them, and every label
    // with whether none, some or all of them carry it.
    app.post('/api/v1/playlists/choices', { schema: { body: Paths } }, async ({ body }) => ({
      playlists: catalogue.playlistChoices(body.paths),
      labels: catalogue.labelChoices(body.paths),
    }));

    // Every playlist as <name>.m3u8 into a folder on this host.
    app.post('/api/v1/playlists/export', { schema: { body: Type.Object({ folder: Type.String() }) } }, async (req) => {
      const folder = req.body.folder.trim();
      if (!path.isAbsolute(folder)) throw new HarborError('Choose a folder');
      return catalogue.exportPlaylists(folder);
    });
  };
