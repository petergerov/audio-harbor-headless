import path from 'node:path';
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { HarborError } from '../../errors.js';
import type { QueueSource, Track } from '../../types.js';
import type { AppContext } from '../context.js';
import { OneOf, Paths } from '../schemas.js';

/** Playing, the transport and the queue. */
export const playbackRoutes =
  ({ catalogue, getConfig, playback }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    app.get('/api/v1/now-playing', async () => playback.snapshot());
    app.get('/api/v1/queue', async () => playback.queueSnapshot());

    // The queue as listed, in a new order (no shuffle); a playlist it was started from follows.
    app.put('/api/v1/queue/order', { schema: { body: Paths } }, async (req) => {
      if (!playback.reorderQueue(req.body.paths)) throw new HarborError('The queue cannot be reordered now', 409);
      return playback.queueSnapshot();
    });

    app.post(
      '/api/v1/play',
      {
        schema: {
          body: Type.Partial(
            Type.Object({
              cataloguePath: Type.String(),
              albumId: Type.String(),
              artist: Type.String(),
              folder: Type.String(),
              playlistId: Type.String(),
              label: Type.String(),
            })
          ),
        },
      },
      async ({ body }) => {
        const { cataloguePath } = body;

        // A tap on the song already loaded pauses or resumes it; the queue stays.
        if (cataloguePath && playback.isCurrentTrack(cataloguePath)) {
          await playback.transport({ type: 'toggle' });
          return playback.snapshot();
        }

        // Context queues (album / artist / folder / playlist / label), optionally
        // starting at cataloguePath so next/prev walk the same list the user browsed.
        let tracks: Track[] | null = null;
        let source: QueueSource | undefined;
        if (body.albumId) {
          tracks = catalogue.albumTracks(body.albumId);
          source = { kind: 'Album', name: tracks[0]?.album ?? null };
        } else if (body.artist) {
          tracks = catalogue.artistTracks(body.artist);
          source = { kind: 'Artist', name: body.artist };
        } else if (body.folder) {
          tracks = catalogue
            .resolveSelectionPaths(getConfig().library.roots, { folder: body.folder })
            .map((p) => catalogue.getTrack(p))
            .filter((t): t is Track => Boolean(t));
          source = { kind: 'Folder', name: path.basename(body.folder) };
        } else if (body.playlistId) {
          tracks = catalogue.playlistTracks(body.playlistId);
          if (!tracks.length) throw new HarborError('playlist empty or missing', 404);
          const playlist = catalogue.getPlaylist(body.playlistId);
          source = { kind: 'Playlist', name: playlist?.name ?? null, playlistId: playlist?.id };
        } else if (body.label) {
          tracks = catalogue.tracksForLabel(body.label);
          if (!tracks.length) throw new HarborError('label empty or missing', 404);
          source = { kind: 'Label', name: body.label };
        }

        const start = tracks && cataloguePath ? tracks.findIndex((t) => t.cataloguePath === cataloguePath) : 0;
        if (tracks && start >= 0) {
          if (!tracks.length) throw new HarborError('nothing to play', 404);
          await playback.playTracks(tracks, start, source);
        } else if (cataloguePath) {
          // On its own, or not in its context (e.g. stale UI).
          await playback.playTrack(cataloguePath);
        } else {
          throw new HarborError('nothing to play');
        }
        return playback.snapshot();
      }
    );

    app.post(
      '/api/v1/transport',
      {
        schema: {
          body: Type.Object({
            command: OneOf(
              'play',
              'pause',
              'toggle',
              'stop',
              'next',
              'previous',
              'seek',
              'setVolume',
              'setShuffle',
              'setRepeat',
              'playQueueIndex'
            ),
            seconds: Type.Optional(Type.Number()),
            level: Type.Optional(Type.Number()),
            enabled: Type.Optional(Type.Boolean()),
            mode: Type.Optional(OneOf('off', 'all', 'one')),
            index: Type.Optional(Type.Integer()),
          }),
        },
      },
      async ({ body }) => {
        switch (body.command) {
          case 'seek':
            await playback.transport({ type: 'seek', seconds: body.seconds ?? 0 });
            break;
          case 'setVolume':
            await playback.transport({ type: 'setVolume', level: body.level ?? 0 });
            break;
          case 'setShuffle':
            await playback.transport({ type: 'setShuffle', enabled: body.enabled ?? false });
            break;
          case 'setRepeat':
            await playback.transport({ type: 'setRepeat', mode: body.mode ?? 'off' });
            break;
          // Jumps within the queue as it plays (shuffled or not); the current track toggles.
          case 'playQueueIndex':
            await playback.playQueueIndex(body.index ?? NaN);
            break;
          default:
            await playback.transport({ type: body.command });
        }
        return playback.snapshot();
      }
    );
  };
