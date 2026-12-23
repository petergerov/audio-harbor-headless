import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { AppContext } from '../context.js';
import { fileErrorsAre400 } from '../http.js';
import { OneOf, Paths, Strings } from '../schemas.js';

const Split = OneOf('none', 'silence');

/** Any part of RecordingConfig. */
const SettingsPatch = Type.Object({
  enabled: Type.Optional(Type.Boolean()),
  device: Type.Optional(Type.String()),
  rate: Type.Optional(Type.Number()),
  folder: Type.Optional(Type.String()),
  split: Type.Optional(Split),
  silence_db: Type.Optional(Type.Number()),
  silence_seconds: Type.Optional(Type.Number()),
  keep_raw: Type.Optional(Type.Boolean()),
});

/** Recording from the digital input (S/PDIF HAT): bit-perfect takes into the library. */
export const recordingRoutes =
  ({ recording }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    fileErrorsAre400(app);

    // Polled while the record view is open (meters) — kept out of the request log.
    app.get('/api/v1/recording', { logLevel: 'warn' }, async () => recording.snapshot());
    app.get('/api/v1/recording/inputs', async () => ({ inputs: recording.inputs() }));

    app.post(
      '/api/v1/recording/start',
      {
        schema: {
          body: Type.Object({
            device: Type.Optional(Type.String()),
            rate: Type.Optional(Type.Number()),
            split: Type.Optional(Split),
          }),
        },
      },
      async ({ body: { device, rate, split } }) => recording.start({ device, rate, split })
    );

    app.post(
      '/api/v1/recording/stop',
      { schema: { body: Type.Object({ discard: Type.Optional(Type.Boolean()) }) } },
      async (req) => recording.stop(req.body.discard ?? false)
    );

    app.put('/api/v1/recording/settings', { schema: { body: SettingsPatch } }, async (req) => {
      await recording.updateSettings(req.body);
      return recording.snapshot();
    });

    // The recordings folder as a file manager: list, new folder, rename, move, delete.
    app.get(
      '/api/v1/recording/files',
      { schema: { querystring: Type.Object({ path: Type.Optional(Type.String()) }) } },
      async (req) => recording.files.list(req.query.path ?? '')
    );

    app.get('/api/v1/recording/folders', async () => ({ folders: await recording.files.folders() }));

    app.post(
      '/api/v1/recording/files/folder',
      { schema: { body: Type.Object({ path: Type.Optional(Type.String()), name: Type.String() }) } },
      async ({ body }) =>
        recording.edit(async (files) => ({ path: await files.createFolder(body.path ?? '', body.name) }))
    );

    app.post(
      '/api/v1/recording/files/rename',
      { schema: { body: Type.Object({ path: Type.String(), name: Type.String() }) } },
      async ({ body }) => recording.edit(async (files) => ({ path: await files.rename(body.path, body.name) }))
    );

    // to: "" is the recordings folder itself.
    app.post(
      '/api/v1/recording/files/move',
      { schema: { body: Type.Object({ paths: Strings, to: Type.String() }) } },
      async ({ body }) => recording.edit(async (files) => ({ moved: await files.move(body.paths, body.to) }))
    );

    app.post('/api/v1/recording/files/delete', { schema: { body: Paths } }, async ({ body }) =>
      recording.edit(async (files) => ({ removed: await files.remove(body.paths) }))
    );
  };
