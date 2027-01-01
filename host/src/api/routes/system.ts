import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { saveConfig } from '../../config.js';
import { HarborError } from '../../errors.js';
import { dataDir } from '../../paths.js';
import { isHeaderGpio } from '../../startSignal.js';
import { systemStatus } from '../../system.js';
import type { AppContext } from '../context.js';
import { OneOf } from '../schemas.js';

/** The Settings snapshot, music sharing, and the host itself: status, update, power, log, GPIO. */
export const systemRoutes =
  ({ getConfig, hostLog, playback, power, settings, sharing, sources, startSignal, updates }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    // The same snapshot the iOS app gets (Swift SettingsSnapshot).
    app.get('/api/v1/settings', async () => settings.snapshot());

    // One Swift SettingsPatch, e.g. { "dsdPCMLevel": { "value": 6 } } or { "rebuildIndex": true };
    // the settings check it themselves, as for the iOS app.
    app.put('/api/v1/settings', { schema: { body: Type.Unknown() } }, async (req) => {
      const failure = await settings.apply(req.body);
      if (failure) throw new HarborError(failure);
      return settings.snapshot();
    });

    const sharingStatus = () => ({
      ...getConfig().sharing,
      statusText: sharing.statusText,
      activeStreams: sharing.activeStreams,
    });
    app.get('/api/v1/sharing', async () => sharingStatus());

    // Takes effect at once: the DLNA server starts, stops, or starts again on the new port / name.
    app.put(
      '/api/v1/sharing',
      {
        schema: {
          body: Type.Object({
            enabled: Type.Optional(Type.Boolean()),
            port: Type.Optional(Type.Integer({ minimum: 0, maximum: 65535 })),
            friendly_name: Type.Optional(Type.String()),
          }),
        },
      },
      async ({ body: { enabled, port, friendly_name } }) => {
        const cfg = getConfig();
        const wasRunning = sharing.running;
        let moved = false;
        if (port !== undefined && port !== cfg.sharing.port) {
          cfg.sharing.port = port;
          moved = true;
        }
        if (friendly_name !== undefined && friendly_name !== cfg.sharing.friendly_name) {
          cfg.sharing.friendly_name = friendly_name;
          moved = true;
        }
        saveConfig(cfg);
        if (enabled !== undefined) await sharing.setEnabled(enabled);
        if (moved && wasRunning && sharing.running) await sharing.restart();
        return sharingStatus();
      }
    );

    // CPU, memory and disk space of the host, for Settings → About.
    app.get('/api/v1/system', async () =>
      systemStatus(
        dataDir(),
        // Only connected ones: a stat of a gone share would hang a pool thread.
        getConfig().library.roots.filter((r) => sources.state(r) === 'connected')
      )
    );

    // Software update: the latest release on GitHub (`check=1` asks now, else at most hourly).
    // On a .deb install the root helper installs it in its own unit and apt restarts Harbor.
    app.get(
      '/api/v1/update',
      { schema: { querystring: Type.Object({ check: Type.Optional(Type.String()) }) } },
      async (req) => updates.status(req.query.check === '1')
    );

    app.post(
      '/api/v1/update',
      { schema: { body: Type.Object({ version: Type.String() }) } },
      async ({ body: { version: tag }, log }) => {
        const status = await updates.install(tag);
        log.info({ tag }, 'Update started');
        return status;
      }
    );

    // Shut down or restart the host (Linux package, through the root helper harbor-power), and
    // the power button on GPIO3 of a Raspberry Pi 3/4.
    app.get('/api/v1/power', async () => power.status());

    app.post(
      '/api/v1/power',
      { schema: { body: Type.Object({ action: OneOf('poweroff', 'reboot') }) } },
      async ({ body: { action }, log }) => {
        // Quiet first: the DAC or network player is not cut off mid-note.
        await playback.transport({ type: 'pause' }).catch(() => undefined);
        await power.act(action);
        log.info({ action }, 'Host power');
        return { ok: true };
      }
    );

    app.put('/api/v1/power/button', { schema: { body: Type.Object({ on: Type.Boolean() }) } }, async (req) =>
      power.setButton(req.body.on)
    );

    // Linux package: the system log kept on disk across restarts (root helper harbor-log).
    app.get('/api/v1/log', async () => hostLog.status());

    app.put('/api/v1/log', { schema: { body: Type.Object({ on: Type.Boolean() }) } }, async (req) =>
      hostLog.set(req.body.on)
    );

    // Raspberry Pi: a GPIO (17 = pin 11 by default) high while Harbor runs.
    app.get('/api/v1/gpio/start-signal', async () => startSignal.status());

    app.put(
      '/api/v1/gpio/start-signal',
      {
        schema: {
          body: Type.Object({ enabled: Type.Optional(Type.Boolean()), gpio: Type.Optional(Type.Integer()) }),
        },
      },
      async ({ body: { enabled, gpio }, log }) => {
        if (gpio !== undefined && !isHeaderGpio(gpio)) {
          throw new HarborError('gpio: a GPIO of the 40-pin header (2–27)');
        }
        const status = await startSignal.set({ enabled, gpio });
        log.info({ enabled: status.enabled, gpio: status.gpio, active: status.active }, 'Start signal');
        return status;
      }
    );
  };
