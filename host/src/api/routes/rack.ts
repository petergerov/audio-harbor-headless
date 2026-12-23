import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { AppContext } from '../context.js';
import { Id, Name } from '../schemas.js';

const Bypass = Type.Object({ bypassed: Type.Boolean() });
const Params = Type.Object({ params: Type.Array(Type.String()) });

/** The plugin rack: inserts, their parameters, and presets. */
export const rackRoutes =
  ({ rack }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    app.get('/api/v1/rack', async () => rack.snapshot());

    app.put('/api/v1/rack/bypass', { schema: { body: Bypass } }, async (req) => rack.setBypass(req.body.bypassed));

    app.get(
      '/api/v1/rack/plugins',
      { schema: { querystring: Type.Object({ rescan: Type.Optional(Type.String()) }) } },
      async (req) => ({ plugins: await rack.plugins(req.query.rescan === '1') })
    );

    app.post(
      '/api/v1/rack/inserts',
      { schema: { body: Type.Object({ format: Type.String(), path: Type.String(), pluginId: Type.String() }) } },
      async ({ body }) => rack.addInsert(body.format, body.path, body.pluginId)
    );

    app.delete('/api/v1/rack/inserts/:id', { schema: { params: Id } }, async (req) => rack.removeInsert(req.params.id));

    app.post(
      '/api/v1/rack/inserts/:id/move',
      { schema: { params: Id, body: Type.Object({ offset: Type.Number() }) } },
      async (req) => rack.moveInsert(req.params.id, req.body.offset)
    );

    app.put('/api/v1/rack/inserts/:id/bypass', { schema: { params: Id, body: Bypass } }, async (req) =>
      rack.setInsertBypass(req.params.id, req.body.bypassed)
    );

    app.get('/api/v1/rack/inserts/:id/params', { schema: { params: Id } }, async (req) => ({
      params: await rack.params(req.params.id),
    }));

    // As a number, or as the text a person types ("-3 dB").
    app.put(
      '/api/v1/rack/inserts/:id/params/:param',
      {
        schema: {
          params: Type.Object({ id: Type.String(), param: Type.String() }),
          body: Type.Object({ value: Type.Optional(Type.Number()), text: Type.Optional(Type.String()) }),
        },
      },
      async ({ params, body }) => ({
        param: await rack.setParam(
          params.id,
          params.param,
          body.text !== undefined ? { text: body.text } : { value: body.value ?? NaN }
        ),
      })
    );

    // Polled while a plugin panel is open — kept out of the request log.
    app.get('/api/v1/rack/meters', { logLevel: 'warn' }, async () => ({ meters: await rack.meters() }));

    // A few parameter values (band meters) while a multiband panel is open.
    app.post(
      '/api/v1/rack/inserts/:id/values',
      { logLevel: 'warn', schema: { params: Id, body: Params } },
      async (req) => ({ values: await rack.paramValues(req.params.id, req.body.params) })
    );

    app.get('/api/v1/rack/inserts/:id/state', { schema: { params: Id } }, async (req) => ({
      state: await rack.state(req.params.id),
    }));

    app.put(
      '/api/v1/rack/inserts/:id/state',
      { schema: { params: Id, body: Type.Object({ state: Type.String() }) } },
      async (req) => rack.setState(req.params.id, req.body.state)
    );

    app.post('/api/v1/rack/inserts/:id/reset', { schema: { params: Id } }, async (req) =>
      rack.resetParams(req.params.id)
    );

    app.post('/api/v1/rack/inserts/:id/editor/open', { schema: { params: Id } }, async (req) =>
      rack.openEditor(req.params.id)
    );

    app.post('/api/v1/rack/inserts/:id/editor/close', { schema: { params: Id } }, async (req) =>
      rack.closeEditor(req.params.id)
    );

    app.put('/api/v1/rack/inserts/:id/pinned', { schema: { params: Id, body: Params } }, async (req) =>
      rack.setPinned(req.params.id, req.body.params)
    );

    // The plugin's own presets
    app.get('/api/v1/rack/inserts/:id/presets', { schema: { params: Id } }, async (req) => ({
      presets: await rack.pluginPresets(req.params.id),
    }));

    app.post(
      '/api/v1/rack/inserts/:id/presets/load',
      { schema: { params: Id, body: Type.Object({ preset: Type.String() }) } },
      async (req) => rack.loadPluginPreset(req.params.id, req.body.preset)
    );

    // Presets of the whole rack
    app.post('/api/v1/rack/presets', { schema: { body: Name } }, async (req) => rack.savePreset(req.body.name));

    app.post('/api/v1/rack/presets/:id/load', { schema: { params: Id } }, async (req) =>
      rack.loadPreset(req.params.id)
    );

    app.put('/api/v1/rack/presets/:id/save', { schema: { params: Id } }, async (req) =>
      rack.overwritePreset(req.params.id)
    );

    app.put('/api/v1/rack/presets/:id', { schema: { params: Id, body: Name } }, async (req) =>
      rack.renamePreset(req.params.id, req.body.name)
    );

    app.delete('/api/v1/rack/presets/:id', { schema: { params: Id } }, async (req) =>
      rack.deletePreset(req.params.id)
    );
  };
