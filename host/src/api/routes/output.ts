import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { listLocalDevices } from '../../engine/bridge.js';
import { HarborError } from '../../errors.js';
import type { AppContext } from '../context.js';
import { OneOf } from '../schemas.js';

/** What to change; what is left out stays. */
const OutputChange = Type.Partial(
  Type.Object({
    /** null: the system default. */
    deviceUid: Type.Union([Type.String(), Type.Null()]),
    mode: OneOf('shared', 'exclusive', 'dop'),
    /** juce: from old clients, the same as native. */
    backend: OneOf('auto', 'native', 'juce'),
    networkStream: OneOf('full', 'wifi'),
    /** Stored for the picked network player. */
    networkDsd: OneOf('auto', 'pcm', 'dop'),
    dsdPcmLevel: OneOf(0, 3, 6),
  })
);

/** The DAC or network player, and how it is fed. */
export const outputRoutes =
  ({ getConfig, playback }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    app.get('/api/v1/devices', async () => ({ devices: listLocalDevices() }));
    app.get('/api/v1/output', async () => playback.outputStatus());

    // Search for network players now (the output picker opened); they show up within seconds.
    app.post('/api/v1/output/discover', async () => {
      playback.discoverNetworkPlayers();
      return playback.outputStatus();
    });

    // What a network player lists (DSD types), its volume and its DSD mode.
    app.get(
      '/api/v1/output/formats',
      { schema: { querystring: Type.Object({ uid: Type.String() }) } },
      async ({ query: { uid } }) => {
        if (!uid.startsWith('upnp:')) throw new HarborError('uid of a network player required');
        return playback.networkFormats(uid);
      }
    );

    app.put('/api/v1/output', { schema: { body: OutputChange } }, async ({ body }) => {
      const { output } = getConfig();
      if (body.dsdPcmLevel !== undefined) playback.setDsdPcmLevel(body.dsdPcmLevel);
      await playback.setOutput(
        body.deviceUid === undefined ? (output.device_uid ?? null) : body.deviceUid,
        body.mode ?? output.mode,
        body.backend === 'juce' ? 'native' : (body.backend ?? output.backend),
        body.networkStream,
        body.networkDsd
      );
      return playback.outputStatus();
    });
  };
