import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { engineVersion } from '../../engine/bridge.js';
import { HarborError } from '../../errors.js';
import { isFirstRun, loadPairing, pairingLockedOut, pairWithPin, rotatePin } from '../../pairing.js';
import type { AppContext } from '../context.js';
import { tokenOf } from '../security.js';

/** Health, pairing, and who needs the code. */
export const accessRoutes =
  ({ access, getConfig, remoteUrl }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    // Polled every few seconds by the macOS menu bar app — keep it out of the request log.
    app.get('/api/v1/health', { logLevel: 'warn' }, async () => ({
      ok: true,
      name: getConfig().server.name,
      engine: engineVersion(),
      url: remoteUrl?.() ?? null,
    }));

    app.post('/api/v1/pair', { schema: { body: Type.Object({ pin: Type.String() }) } }, async (req) => {
      if (pairingLockedOut()) throw new HarborError('Too many failed attempts — try again shortly', 429);
      const token = pairWithPin(req.body.pin);
      if (!token) throw new HarborError('invalid pin', 401);
      return { token };
    });

    // Whether a remote needs the code at all. With the code on, until a device pairs, the
    // pairing screen shows the PIN — nobody can read it from a headless host otherwise.
    app.get('/api/v1/pair/setup', async () => {
      if (!access.pairingRequired) return { required: false, firstRun: false };
      return isFirstRun()
        ? { required: true, firstRun: true, pin: loadPairing().pin }
        : { required: true, firstRun: false };
    });

    // Code on or off (Settings → About). Switching it on answers with a token for this device —
    // it stays connected — and signs every other device out.
    app.get('/api/v1/access', async () => ({ pairingRequired: access.pairingRequired }));

    app.put(
      '/api/v1/access',
      { schema: { body: Type.Object({ pairingRequired: Type.Boolean() }) } },
      async (req) => {
        const token = access.setPairingRequired(req.body.pairingRequired, tokenOf(req));
        return { pairingRequired: access.pairingRequired, ...(token ? { token } : {}) };
      }
    );

    // The PIN for pairing another device, on a paired one (Settings → About).
    app.get('/api/v1/remotes/pin', async () => ({ pin: loadPairing().pin }));
    app.post('/api/v1/remotes/pin', async () => ({ pin: rotatePin().pin }));
  };
