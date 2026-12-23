import path from 'node:path';
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { saveConfig } from '../../config.js';
import {
  DRIVE_BASE,
  DriveError,
  ejectDrive,
  listDrives,
  removeDrive,
  setUpDrive,
  setUpShare,
  suggestName,
} from '../../drives.js';
import { splitShare } from '../../library/origins.js';
import type { AppContext } from '../context.js';
import { Name } from '../schemas.js';

/** An SMB account; all of it is left out for a guest. */
const Login = {
  user: Type.Optional(Type.String()),
  password: Type.Optional(Type.String()),
  domain: Type.Optional(Type.String()),
};

const login = (b: { user?: string; password?: string; domain?: string }) => ({
  user: b.user?.trim() ?? '',
  password: b.password ?? '',
  domain: b.domain?.trim() ?? '',
});

/** USB / SATA drives and SMB shares: set up in /etc/fstab under /mnt/harbor through the root helper. */
export const driveRoutes =
  ({ catalogue, getConfig, origins, settings, sources }: AppContext): FastifyPluginAsyncTypebox =>
  async (app) => {
    app.get('/api/v1/drives', async () => listDrives());

    app.post(
      '/api/v1/drives',
      { schema: { body: Type.Object({ uuid: Type.String(), name: Type.String() }) } },
      async ({ body }) => ({
        mountPoint: await setUpDrive(body.uuid, body.name).finally(() => void sources.checkAll()),
      })
    );

    // SMB share → /etc/fstab under /mnt/harbor; removed and ejected like a drive (by name).
    app.post(
      '/api/v1/shares',
      {
        schema: {
          body: Type.Object({ server: Type.String(), share: Type.String(), name: Type.String(), ...Login }),
        },
      },
      async ({ body }) => {
        const mountPoint = await setUpShare(
          { server: body.server.trim(), share: body.share.trim(), ...login(body) },
          body.name
        );
        void sources.checkAll();
        return { mountPoint };
      }
    );

    app.post('/api/v1/drives/eject', { schema: { body: Name } }, async (req) => {
      await ejectDrive(req.body.name);
      void sources.checkAll();
      return { ok: true };
    });

    // Removes the fstab entry and the library folders on the drive.
    app.delete('/api/v1/drives', { schema: { body: Name } }, async ({ body: { name } }) => {
      await removeDrive(name);
      const cfg = getConfig();
      const mountPoint = `${DRIVE_BASE}/${name}`;
      cfg.library.roots = cfg.library.roots.filter((r) => r !== mountPoint && !r.startsWith(`${mountPoint}/`));
      saveConfig(cfg);
      settings.changed();
      void sources.checkAll();
      return { roots: cfg.library.roots };
    });

    // A folder on a drive or share mounted by hand: set it up under /mnt/harbor (systemd
    // automount, back after every restart) and move the library — roots, tracks, labels,
    // playlists — over to the new mount point.
    app.post(
      '/api/v1/mounts/automount',
      { schema: { body: Type.Object({ path: Type.String(), name: Type.Optional(Type.String()), ...Login }) } },
      async ({ body, log }) => {
        const root = path.resolve(body.path);
        const origin = origins.get(root);
        if (!origin || !getConfig().library.roots.some((r) => path.resolve(r) === root)) {
          throw new DriveError('Harbor does not know where this folder comes from — connect it once first');
        }
        const name = suggestName(body.name?.trim() || path.basename(origin.mountPoint));
        let mountPoint: string;
        // Where the old mount point's files are now: a share mounted at a folder inside it
        // comes back as the whole share, the folder below its mount point.
        let target: string;
        if (origin.kind === 'drive') {
          mountPoint = await setUpDrive(origin.uuid, name);
          target = mountPoint;
        } else {
          const share = splitShare(origin.share);
          if (!share) throw new DriveError(`Cannot read the share ${origin.share}`);
          mountPoint = await setUpShare({ server: share.server, share: share.share, ...login(body) }, name);
          target = share.subfolder ? path.join(mountPoint, share.subfolder) : mountPoint;
        }

        const from = path.resolve(origin.mountPoint);
        const move = (r: string) => {
          const resolved = path.resolve(r);
          return resolved === from || resolved.startsWith(`${from}/`) ? target + resolved.slice(from.length) : r;
        };
        // The catalogue first (one transaction): a failure there leaves the roots as they were.
        const moved = catalogue.movePaths(from, target);
        const cfg = getConfig();
        const before = cfg.library.roots;
        cfg.library.roots = [...new Set(before.map(move))];
        saveConfig(cfg);
        origins.drop(before.filter((r) => move(r) !== r));
        log.info({ from, to: target, tracks: moved }, 'Library folder now mounts automatically');
        settings.changed();
        void sources.checkAll();
        return { mountPoint, roots: cfg.library.roots, movedTracks: moved };
      }
    );
  };
