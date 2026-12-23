import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { HarborError } from '../../errors.js';
import type { AppContext } from '../context.js';
import { Name, Selection } from '../schemas.js';

const NamedSelection = Type.Intersect([Name, Selection]);

/** Labels, and the options and edits of one track. */
export const labelRoutes =
  ({ catalogue, getConfig }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    app.get('/api/v1/labels', async () => ({
      labels: catalogue.allLabels().map((name) => ({ name, trackCount: catalogue.tracksForLabel(name).length })),
    }));

    app.get('/api/v1/labels/:name/tracks', { schema: { params: Name } }, async ({ params: { name } }) => ({
      name,
      tracks: catalogue.tracksForLabel(name),
    }));

    app.post('/api/v1/labels/items', { schema: { body: NamedSelection } }, async (req) => {
      const name = req.body.name.trim();
      if (!name) throw new HarborError('label name required');
      const paths = catalogue.resolveSelectionPaths(getConfig().library.roots, req.body);
      if (!paths.length) throw new HarborError('nothing to label — pick a song, album, or artist');
      const added = catalogue.addLabelToPaths(name, paths);
      if (!added) throw new HarborError('could not apply label to any tracks');
      return { added, name };
    });

    const remove = (body: Selection & { name: string }) => {
      const name = body.name.trim();
      const paths = catalogue.resolveSelectionPaths(getConfig().library.roots, body);
      if (!name || !paths.length) throw new HarborError('name and selection required');
      // The songs that carried it: what Undo labels again.
      return { ok: true, removed: catalogue.removeLabelFromPaths(name, paths) };
    };
    // POST preferred — some stacks drop DELETE bodies.
    app.post('/api/v1/labels/remove-items', { schema: { body: NamedSelection } }, async (req) => remove(req.body));
    app.delete('/api/v1/labels/items', { schema: { body: NamedSelection } }, async (req) => remove(req.body));

    app.patch('/api/v1/labels/:name', { schema: { params: Name, body: Name } }, async (req) => {
      const to = req.body.name.trim();
      if (!to) throw new HarborError('name required');
      const renamed = catalogue.renameLabel(req.params.name, to);
      if (!renamed && !catalogue.allLabels().includes(to)) throw new HarborError('label not found', 404);
      return { name: to };
    });

    app.delete('/api/v1/labels/:name', { schema: { params: Name } }, async (req) => {
      const removed = catalogue.deleteLabel(req.params.name);
      if (!removed) throw new HarborError('label not found', 404);
      return { ok: true, removed };
    });

    app.get(
      '/api/v1/track-options',
      { schema: { querystring: Type.Object({ path: Type.String() }) } },
      async (req) => {
        const options = catalogue.trackOptions(req.query.path);
        if (!options) throw new HarborError('track not found', 404);
        return options;
      }
    );

    // One TrackEdit as the iOS app sends it, e.g. { "addLabel": { "name": "Jazz" } }.
    app.post(
      '/api/v1/track-edit',
      {
        schema: {
          body: Type.Object({ cataloguePath: Type.String(), edit: Type.Record(Type.String(), Type.Unknown()) }),
        },
      },
      async ({ body }) => {
        catalogue.applyTrackEdit(body.cataloguePath, body.edit);
        return catalogue.trackOptions(body.cataloguePath);
      }
    );
  };
