import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../context.js';
import { WS_ROUTE } from '../security.js';

/** The push channel: every snapshot when a remote connects, then each change. */
export const liveRoutes =
  ({ catalogue, playback, rack, recording, settings }: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.get(WS_ROUTE, { websocket: true }, (socket) => {
      const send = (type: string, payload: unknown) => {
        socket.send(JSON.stringify({ type, payload }));
      };
      send('nowPlaying', playback.snapshot());
      send('queue', playback.queueSnapshot());
      send('settings', settings.snapshot());
      send('scan', catalogue.progress);
      void rack.snapshot().then((p) => send('rack', p), () => {});
      send('recording', recording.brief());

      const onNp = (p: unknown) => send('nowPlaying', p);
      const onQ = (p: unknown) => send('queue', p);
      const onScan = (p: unknown) => send('scan', p);
      const onRack = (p: unknown) => send('rack', p);
      const onRecording = () => send('recording', recording.brief());
      const onRecordingFiles = () => send('recordingFiles', {});
      playback.on('nowPlaying', onNp);
      playback.on('queue', onQ);
      catalogue.on('progress', onScan);
      rack.on('change', onRack);
      recording.on('change', onRecording);
      recording.on('files', onRecordingFiles);
      const unwatch = settings.watch((p) => send('settings', p));
      socket.on('close', () => {
        playback.off('nowPlaying', onNp);
        playback.off('queue', onQ);
        catalogue.off('progress', onScan);
        rack.off('change', onRack);
        recording.off('change', onRecording);
        recording.off('files', onRecordingFiles);
        unwatch();
      });
    });
  };
