import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseFile } from 'music-metadata';
import { artworkDir, cataloguePath } from '../paths.js';
import type { Album, Artist, AudioFormat, BrowseScope, Track } from '../types.js';
import { isSacdIso, listSacdTracks, parseSacdPath } from './sacd.js';
import { HarborError } from '../errors.js';
import { byName, matchesWords, nameContains, searchWords } from './search.js';

export const AUDIO_EXT = new Set([
  '.flac',
  '.m4a',
  '.mp4',
  '.alac',
  '.wav',
  '.aiff',
  '.aif',
  '.aac',
  '.mp3',
  '.dsf',
  '.dff',
  '.iso',
]);

/**
 * `current` with the entries for `ordered` put into that order, in the places they held; entries
 * not listed stay where they are. Null when `ordered` does not hold exactly those entries
 * (duplicates included), or nothing would move.
 */
export function fillSlots(current: string[], ordered: string[]): string[] | null {
  const wanted = new Set(ordered);
  const slots = current.flatMap((p, index) => (wanted.has(p) ? [index] : []));
  if (slots.length !== ordered.length) return null;
  const held = slots.map((i) => current[i]!).sort();
  const asked = [...ordered].sort();
  if (held.some((p, i) => p !== asked[i])) return null;
  const next = current.slice();
  slots.forEach((slot, i) => {
    next[slot] = ordered[i]!;
  });
  return next.some((p, i) => p !== current[i]) ? next : null;
}

/** A playlist name as a file name: no path separators or colons, never empty or hidden. */
function m3uFileName(name: string): string {
  const cleaned = name.replace(/[/\\:]/g, '-').replace(/[\u0000-\u001f]/g, '').trim().replace(/^\.+/, '');
  return cleaned || 'Playlist';
}

/**
 * Extended M3U8 as the Mac writes it: UTF-8, `\n`, absolute paths. SACD ISO tracks share one
 * file, so a disc is written once.
 */
export function renderM3u8(name: string, tracks: Track[]): string {
  const single = (text: string) => text.replace(/[\r\n]+/g, ' ');
  const lines = ['#EXTM3U', `#PLAYLIST:${single(name)}`];
  const containers = new Set<string>();
  for (const track of tracks) {
    const sacd = parseSacdPath(track.cataloguePath);
    const file = sacd?.filePath ?? track.cataloguePath;
    if (sacd) {
      if (containers.has(file)) continue;
      containers.add(file);
    }
    const seconds = track.durationSecs && track.durationSecs > 0 ? Math.round(track.durationSecs) : -1;
    const display = track.artist ? `${track.artist} - ${track.title}` : track.title;
    lines.push(`#EXTINF:${seconds},${single(display)}`, file);
  }
  return `${lines.join('\n')}\n`;
}

function formatFromExt(ext: string): AudioFormat {
  switch (ext.toLowerCase()) {
    case '.flac':
      return 'flac';
    case '.m4a':
    case '.mp4':
    case '.alac':
      return 'alac';
    case '.wav':
      return 'wav';
    case '.aiff':
    case '.aif':
      return 'aiff';
    case '.aac':
      return 'aac';
    case '.mp3':
      return 'mp3';
    case '.dsf':
      return 'dsf';
    case '.dff':
      return 'dff';
    case '.iso':
      return 'sacd';
    default:
      return 'unknown';
  }
}

function trackId(cataloguePathValue: string): string {
  return crypto.createHash('sha256').update(cataloguePathValue).digest('hex').slice(0, 32);
}

function albumId(artist: string, title: string): string {
  return crypto.createHash('sha1').update(`${artist}\0${title}`).digest('hex').slice(0, 16);
}

/** Stable UUID of a library root, from its path — the remotes' directory and folder IDs. */
export function rootUuid(root: string): string {
  const h = crypto.createHash('sha1').update(path.resolve(root)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Whether `filePath` is one of `roots` or lies below one. */
export function isUnderRoots(filePath: string, roots: string[]): boolean {
  const resolved = path.resolve(filePath);
  return roots.some((r) => {
    const root = path.resolve(r);
    return resolved === root || resolved.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  });
}

/** Remote folder ID of a directory under `roots`: `rootUUID` or `rootUUID/rel/path`. */
export function encodeFolderId(roots: string[], folderPath: string): string | null {
  const resolved = path.resolve(folderPath);
  for (const root of roots) {
    const rel = path.relative(path.resolve(root), resolved);
    if (rel === '') return rootUuid(root);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
    return `${rootUuid(root)}/${rel.split(path.sep).join('/')}`;
  }
  return null;
}

/** The directory a remote folder ID names; null when it is not under `roots`. */
export function resolveFolderId(roots: string[], id: string): string | null {
  if (id.length < 36 || (id.length > 36 && id[36] !== '/')) return null;
  const uuid = id.slice(0, 36).toLowerCase();
  const root = roots.find((r) => rootUuid(r) === uuid);
  if (!root) return null;
  const parts = id.slice(37).split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..' || p.includes(path.sep))) return null;
  const resolved = path.resolve(root, ...parts);
  return isUnderRoots(resolved, [root]) ? resolved : null;
}

/** `a/b` path under the root that holds `filePath`, for sorting and hints. */
function relativeUnder(roots: string[], filePath: string): string {
  const root = roots.find((r) => isUnderRoots(filePath, [r]));
  return root ? path.relative(path.resolve(root), path.resolve(filePath)).split(path.sep).join('/') : filePath;
}

/** Paths as a person sorts them ("2" before "10"). Made once: localeCompare is slow on long lists. */
const PATH_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** How many hits a browse with a query answers unless asked for fewer or more. */
const SEARCH_LIMIT = 500;

/** A track the search matched, with what scope filters need. */
export interface SearchHit {
  cataloguePath: string;
  title: string;
  album: string;
  albumArtist: string;
  albumId: string;
}

/** A hit of the remote's folder search: a directory or a track, under a root. */
export type FolderHit =
  | { kind: 'directory'; path: string; relativePath: string }
  | { kind: 'track'; cataloguePath: string; relativePath: string };

function sacdToTrack(
  sacd: import('./sacd.js').SacdTrackInfo,
  fileSize: number
): Track {
  return {
    id: trackId(sacd.cataloguePath),
    cataloguePath: sacd.cataloguePath,
    title: sacd.title,
    artist: sacd.artist,
    album: sacd.album,
    albumArtist: sacd.albumArtist,
    trackNumber: sacd.number,
    discNumber: 1,
    year: sacd.year,
    durationSecs: sacd.durationSecs || null,
    sampleRate: sacd.sampleRateHz,
    bitDepth: 1,
    channels: sacd.channels,
    format: 'sacd',
    artworkHash: null,
    labels: sacd.isDst ? ['DST'] : [],
    fileSize,
  };
}

/** Where a library scan is; `lastScan` stays after it ends. */
export interface ScanProgress {
  scanning: boolean;
  /** listing: looking for files; reading: tags of new / changed files; finishing: search index. */
  phase: 'idle' | 'listing' | 'reading' | 'finishing';
  /** The folder being walked. */
  root: string | null;
  /** Files looked at so far, of `total` (0 while listing). */
  done: number;
  total: number;
  /** New or changed files read so far. */
  indexed: number;
  lastScan: { at: number; scanned: number; indexed: number } | null;
}

/** How often `progress` is emitted while a scan runs. */
const PROGRESS_MS = 300;
/** The scan gives the event loop back this often, so requests and playback keep going. */
const YIELD_MS = 12;

const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Whether the folder, drive or share a path lies on can be read now (library/sources.ts). */
export interface SourceAvailability {
  /** Last look: readable — reading it will not hang. */
  isConnected(filePath: string): boolean;
  /** Last look: unplugged, unmounted, unreachable or empty. */
  isDisconnected(filePath: string): boolean;
  /** Looks now when not known yet. */
  ensure(filePath: string): Promise<boolean>;
}

/** Without a monitor (`harbor rescan`): every source counts as there. */
const ALWAYS_THERE: SourceAvailability = {
  isConnected: () => true,
  isDisconnected: () => false,
  ensure: (filePath) => fs.promises.stat(filePath).then(() => true, () => false),
};

/** One entry of a folder listing. */
export interface FolderEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  track: Track | null;
  /** False on a source that is not connected (shown from the catalogue, not the disk). */
  available?: boolean;
  /** Search hits: where it is, under its root. */
  relativePath?: string;
}

/**
 * Emits `scanning` (true / false) when a scan of the roots starts and ends, and
 * `progress` (ScanProgress) while it runs.
 */
export class Catalogue extends EventEmitter {
  private db: DatabaseSync;
  private running: Promise<{ scanned: number; indexed: number }> | null = null;
  private state: ScanProgress = {
    scanning: false,
    phase: 'idle',
    root: null,
    done: 0,
    total: 0,
    indexed: 0,
    lastScan: null,
  };
  private lastEmit = 0;
  /** Directories holding tracks (and those above them); rebuilt after a scan. */
  private directories: string[] | null = null;
  /** Which sources are connected; set by the server once its SourceMonitor runs. */
  sources: SourceAvailability = ALWAYS_THERE;

  constructor(dbPath = cataloguePath()) {
    super();
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.migrate();
  }

  /** A scan of the roots is running. */
  get isScanning(): boolean {
    return this.running !== null;
  }

  get progress(): ScanProgress {
    return { ...this.state };
  }

  private report(change: Partial<ScanProgress>, force = false): void {
    const phaseChanged = change.phase !== undefined && change.phase !== this.state.phase;
    this.state = { ...this.state, ...change };
    const now = Date.now();
    if (!force && !phaseChanged && now - this.lastEmit < PROGRESS_MS) return;
    this.lastEmit = now;
    this.emit('progress', this.progress);
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tracks (
        catalogue_path TEXT PRIMARY KEY,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL,
        album_artist TEXT NOT NULL,
        track_number INTEGER,
        disc_number INTEGER,
        year INTEGER,
        duration_secs REAL,
        sample_rate INTEGER,
        bit_depth INTEGER,
        channels INTEGER,
        format TEXT NOT NULL,
        artwork_hash TEXT,
        file_size INTEGER,
        mtime INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS labels (
        catalogue_path TEXT NOT NULL,
        label TEXT NOT NULL,
        PRIMARY KEY (catalogue_path, label)
      );
      CREATE TABLE IF NOT EXISTS playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        paths_json TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5(
        title, artist, album, album_artist, catalogue_path,
        content='tracks', content_rowid='rowid'
      );
    `);
    // Playlists keep the order they are dragged into; before that they listed by name.
    const playlistColumns = this.db.prepare('PRAGMA table_info(playlists)').all() as Array<{ name: string }>;
    if (!playlistColumns.some((c) => c.name === 'position')) {
      this.db.exec('ALTER TABLE playlists ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
      const rows = this.db.prepare('SELECT id FROM playlists ORDER BY name').all() as Array<{ id: string }>;
      const setPosition = this.db.prepare('UPDATE playlists SET position = ? WHERE id = ?');
      rows.forEach((row, index) => setPosition.run(index, row.id));
    }
  }

  close(): void {
    this.db.close();
  }

  /** Scans the roots; while a scan runs, a second call joins it instead of starting another. */
  scanRoots(roots: string[]): Promise<{ scanned: number; indexed: number }> {
    if (this.running) return this.running;
    this.report({ scanning: true, phase: 'listing', root: null, done: 0, total: 0, indexed: 0 }, true);
    this.emit('scanning', true);
    const run = (async () => {
      try {
        const result = await this.scan(roots);
        this.state.lastScan = { at: Date.now(), ...result };
        return result;
      } finally {
        this.running = null;
        this.directories = null;
        this.report({ scanning: false, phase: 'idle', root: null }, true);
        this.emit('scanning', false);
      }
    })();
    this.running = run;
    return run;
  }

  private async scan(roots: string[]): Promise<{ scanned: number; indexed: number }> {
    let scanned = 0;
    let indexed = 0;
    const upsert = this.db.prepare(`
      INSERT INTO tracks (
        catalogue_path, id, title, artist, album, album_artist,
        track_number, disc_number, year, duration_secs, sample_rate, bit_depth,
        channels, format, artwork_hash, file_size, mtime
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?
      )
      ON CONFLICT(catalogue_path) DO UPDATE SET
        title=excluded.title, artist=excluded.artist, album=excluded.album,
        album_artist=excluded.album_artist, track_number=excluded.track_number,
        disc_number=excluded.disc_number, year=excluded.year,
        duration_secs=excluded.duration_secs, sample_rate=excluded.sample_rate,
        bit_depth=excluded.bit_depth, channels=excluded.channels, format=excluded.format,
        artwork_hash=excluded.artwork_hash, file_size=excluded.file_size, mtime=excluded.mtime
    `);

    const existing = this.db.prepare('SELECT catalogue_path, mtime FROM tracks').all() as Array<{
      catalogue_path: string;
      mtime: number;
    }>;
    const mtimeMap = new Map(existing.map((r) => [r.catalogue_path, r.mtime]));
    const seen = new Set<string>();
    const resolvedRoots = roots.map((r) => path.resolve(r));
    const scannedRoots: string[] = [];

    // List every root first, so the progress has a total.
    const listed: Array<{ root: string; files: string[] }> = [];
    let foundBefore = 0;
    for (const root of roots) {
      // Not on Harbor's threads: an unplugged drive's automount takes seconds to fail.
      if (!(await this.sources.ensure(root))) {
        console.warn(`Library: ${root} is not connected — keeping its tracks`);
        continue;
      }
      this.report({ phase: 'listing', root });
      const files = await listAudioFiles(root, (found) => this.report({ total: foundBefore + found }));
      foundBefore += files.length;
      listed.push({ root, files });
    }
    const total = listed.reduce((n, l) => n + l.files.length, 0);
    this.report({ phase: 'reading', total, done: 0 }, true);
    let lastYield = performance.now();

    for (const { root, files } of listed) {
      this.report({ root }, true);
      // An unmounted share leaves an empty mount point: keep its tracks, labels
      // and playlist entries as for a missing root instead of dropping them.
      if (
        !files.length &&
        existing.some((r) => isUnderRoots(parseSacdPath(r.catalogue_path)?.filePath ?? r.catalogue_path, [root]))
      ) {
        console.warn(`Library: ${root} is empty or unreadable (share not mounted?) — keeping its tracks`);
        continue;
      }
      scannedRoots.push(path.resolve(root));
      for (const file of files) {
        scanned += 1;
        this.report({ done: scanned, indexed });
        if (performance.now() - lastYield > YIELD_MS) {
          await nextTick();
          lastYield = performance.now();
        }
        let st: fs.Stats;
        try {
          st = fs.statSync(file);
        } catch {
          continue;
        }
        const mtime = Math.floor(st.mtimeMs);
        try {
          if (path.extname(file).toLowerCase() === '.iso' && isSacdIso(file)) {
            for (const sacd of listSacdTracks(file)) {
              seen.add(sacd.cataloguePath);
              if (mtimeMap.get(sacd.cataloguePath) === mtime) continue;
              const track = sacdToTrack(sacd, st.size);
              upsert.run(
                track.cataloguePath,
                track.id,
                track.title,
                track.artist,
                track.album,
                track.albumArtist,
                track.trackNumber,
                track.discNumber,
                track.year,
                track.durationSecs,
                track.sampleRate,
                track.bitDepth,
                track.channels,
                track.format,
                track.artworkHash,
                track.fileSize,
                mtime
              );
              if (sacd.isDst) {
                this.db
                  .prepare('INSERT OR IGNORE INTO labels (catalogue_path, label) VALUES (?, ?)')
                  .run(track.cataloguePath, 'DST');
              }
              indexed += 1;
            }
            continue;
          }
          seen.add(file);
          if (mtimeMap.get(file) === mtime) continue;
          const track = await readTrack(file, st.size);
          upsert.run(
            track.cataloguePath,
            track.id,
            track.title,
            track.artist,
            track.album,
            track.albumArtist,
            track.trackNumber,
            track.discNumber,
            track.year,
            track.durationSecs,
            track.sampleRate,
            track.bitDepth,
            track.channels,
            track.format,
            track.artworkHash,
            track.fileSize,
            mtime
          );
          indexed += 1;
        } catch {
          // skip unreadable
        }
      }
    }

    this.report({ phase: 'finishing', done: scanned, indexed }, true);
    await nextTick();
    this.removeOrphanTracks(seen, resolvedRoots, scannedRoots);
    this.db.exec(`INSERT INTO tracks_fts(tracks_fts) VALUES('rebuild')`);
    return { scanned, indexed };
  }

  /**
   * Drop tracks deleted from disk (under a root we walked) or no longer under any
   * configured source. Roots that are temporarily missing are left alone.
   */
  private removeOrphanTracks(
    seen: Set<string>,
    resolvedRoots: string[],
    scannedRoots: string[]
  ): void {
    const under = (filePath: string, rootList: string[]): boolean => {
      const norm = path.resolve(filePath);
      return rootList.some((r) => norm === r || norm.startsWith(r + path.sep));
    };
    const fileOf = (cataloguePathValue: string): string =>
      parseSacdPath(cataloguePathValue)?.filePath ?? cataloguePathValue;

    const all = this.db.prepare('SELECT catalogue_path FROM tracks').all() as Array<{
      catalogue_path: string;
    }>;
    const orphans: string[] = [];
    for (const { catalogue_path: cp } of all) {
      const file = fileOf(cp);
      if (!under(file, resolvedRoots)) {
        orphans.push(cp);
        continue;
      }
      if (under(file, scannedRoots) && !seen.has(cp)) orphans.push(cp);
    }
    if (!orphans.length) return;

    const delTrack = this.db.prepare('DELETE FROM tracks WHERE catalogue_path = ?');
    const delLabel = this.db.prepare('DELETE FROM labels WHERE catalogue_path = ?');
    const orphanSet = new Set(orphans);
    this.db.exec('BEGIN');
    try {
      for (const cp of orphans) {
        delTrack.run(cp);
        delLabel.run(cp);
      }
      const playlists = this.db.prepare('SELECT id, paths_json FROM playlists').all() as Array<{
        id: string;
        paths_json: string;
      }>;
      const updatePl = this.db.prepare('UPDATE playlists SET paths_json = ? WHERE id = ?');
      for (const pl of playlists) {
        let paths: string[] = [];
        try {
          paths = JSON.parse(pl.paths_json) as string[];
        } catch {
          continue;
        }
        const next = paths.filter((p) => !orphanSet.has(p));
        if (next.length !== paths.length) updatePl.run(JSON.stringify(next), pl.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getTrack(cataloguePathValue: string): Track | null {
    const row = this.db
      .prepare('SELECT * FROM tracks WHERE catalogue_path = ?')
      .get(cataloguePathValue) as Record<string, unknown> | undefined;
    if (row) return this.toTrack(row);

    // Folder browse can surface SACD ISO tracks before/without a library rescan.
    const parsed = parseSacdPath(cataloguePathValue);
    if (!parsed || !this.sources.isConnected(parsed.filePath) || !fs.existsSync(parsed.filePath)) return null;
    try {
      const st = fs.statSync(parsed.filePath);
      const sacd = listSacdTracks(parsed.filePath).find(
        (t) => t.cataloguePath === cataloguePathValue || t.number === parsed.track
      );
      return sacd ? sacdToTrack(sacd, st.size) : null;
    } catch {
      return null;
    }
  }

  listTracks(limit = 200, offset = 0): Track[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM tracks ORDER BY album_artist, album, track_number, title LIMIT ? OFFSET ?'
      )
      .all(limit, offset) as Array<Record<string, unknown>>;
    return rows.map((r) => this.toTrack(r));
  }

  /** Songs only, the ones titled like the query first. */
  search(query: string, limit = 50): Track[] {
    if (!query.trim()) return this.listTracks(limit, 0);
    return byName(this.searchHits(query), query, (h) => h.title)
      .slice(0, Math.max(0, limit))
      .map((h) => this.getTrack(h.cataloguePath))
      .filter((t): t is Track => t !== null);
  }

  /**
   * Every track the search finds for `query`, as the Mac app does: each word begins a word of the
   * title, artist, album, file name or a label. Folders above the file do not count — a library
   * in "Music" would match "music" everywhere.
   */
  searchHits(query: string): SearchHit[] {
    const [first, ...others] = new Set(searchWords(query));
    if (!first) return [];
    let ids = this.rowsWithWord(first);
    for (const word of others) {
      if (!ids.size) break;
      const found = this.rowsWithWord(word);
      ids = new Set([...ids].filter((id) => found.has(id)));
    }
    const rows = this.db
      .prepare(
        `SELECT t.catalogue_path, t.title, t.album, t.album_artist FROM json_each(?) j
         JOIN tracks t ON t.rowid = j.value
         ORDER BY t.album_artist, t.album, t.disc_number, t.track_number, t.title`
      )
      .all(JSON.stringify([...ids])) as Array<Record<'catalogue_path' | 'title' | 'album' | 'album_artist', string>>;
    return rows.map((r) => ({
      cataloguePath: r.catalogue_path,
      title: r.title,
      album: r.album,
      albumArtist: r.album_artist,
      albumId: albumId(r.album_artist, r.album),
    }));
  }

  /** The tracks (by rowid) with a word that begins with `word`, itself one word from `searchWords`. */
  private rowsWithWord(word: string): Set<number> {
    const tags = this.db
      .prepare('SELECT rowid AS id FROM tracks_fts WHERE tracks_fts MATCH ?')
      .all(`{title artist album album_artist} : "${word}"*`) as Array<{ id: number }>;
    const ids = new Set(tags.map((r) => r.id));
    // The index holds the whole path; only the file's own name counts.
    const paths = this.db
      .prepare(
        `SELECT t.rowid AS id, t.catalogue_path AS path FROM tracks_fts f
         JOIN tracks t ON t.rowid = f.rowid WHERE tracks_fts MATCH ?`
      )
      .all(`catalogue_path : "${word}"*`) as Array<{ id: number; path: string }>;
    for (const row of paths) {
      if (ids.has(row.id)) continue;
      if (matchesWords(path.basename(parseSacdPath(row.path)?.filePath ?? row.path), [word])) ids.add(row.id);
    }
    const labelled = this.db.prepare(
      'SELECT t.rowid AS id FROM labels l JOIN tracks t ON t.catalogue_path = l.catalogue_path WHERE l.label = ?'
    );
    for (const label of this.allLabels()) {
      if (!matchesWords(label, [word])) continue;
      for (const row of labelled.all(label) as Array<{ id: number }>) ids.add(row.id);
    }
    return ids;
  }

  /** Albums with a matching track: first by their title, then by their artist, then by a song. */
  findAlbums(query: string): Album[] {
    const ids = new Set(this.searchHits(query).map((h) => h.albumId));
    return byName(this.albums().filter((a) => ids.has(a.id)), query, (a) => a.title, (a) => a.artist);
  }

  /** Artists with a matching track, counting those: first by their name, then by an album or song. */
  findArtists(query: string): Artist[] {
    const counts = new Map<string, number>();
    for (const hit of this.searchHits(query)) counts.set(hit.albumArtist, (counts.get(hit.albumArtist) ?? 0) + 1);
    const artists = this.artists()
      .filter((a) => counts.has(a.name))
      .map((a) => ({ ...a, trackCount: counts.get(a.name)! }));
    return byName(artists, query, (a) => a.name);
  }

  /** Playlists by their name, then the ones that hold a matching track. */
  findPlaylists(query: string): Array<{ id: string; name: string; paths: string[] }> {
    const found = new Set(this.searchHits(query).map((h) => h.cataloguePath));
    const lists = this.listPlaylists().filter((p) => nameContains(p.name, query) || p.paths.some((x) => found.has(x)));
    return byName(lists, query, (p) => p.name);
  }

  /** The tracks among `tracks` the search finds; all of them without a query. */
  matching(tracks: Track[], query: string): Track[] {
    if (!query.trim()) return tracks;
    const found = new Set(this.searchHits(query).map((h) => h.cataloguePath));
    return tracks.filter((t) => found.has(t.cataloguePath));
  }

  /** A playlist's matching tracks — all of them when the search finds it by its name. */
  matchingInPlaylist(playlist: { id: string; name: string }, query: string): Track[] {
    const tracks = this.playlistTracks(playlist.id);
    return nameContains(playlist.name, query) ? tracks : this.matching(tracks, query);
  }

  /**
   * Directories (by name), then tracks (by the search) under every root, each sorted by their path
   * under the root — the remote's Folders search.
   */
  searchFolders(roots: string[], query: string): FolderHit[] {
    if (!query.trim()) return [];
    const inOrder = (hits: FolderHit[]) =>
      hits.sort((a, b) => PATH_ORDER.compare(a.relativePath, b.relativePath));
    const tracks: FolderHit[] = [];
    for (const { cataloguePath } of this.searchHits(query)) {
      const file = parseSacdPath(cataloguePath)?.filePath ?? cataloguePath;
      if (!isUnderRoots(file, roots)) continue;
      tracks.push({ kind: 'track', cataloguePath, relativePath: relativeUnder(roots, cataloguePath) });
    }
    const directories: FolderHit[] = [];
    const rootSet = new Set(roots.map((r) => path.resolve(r)));
    for (const dir of this.trackDirectories()) {
      if (rootSet.has(dir) || !isUnderRoots(dir, roots) || !nameContains(path.basename(dir), query)) continue;
      directories.push({ kind: 'directory', path: dir, relativePath: relativeUnder(roots, dir) });
    }
    return [...inOrder(directories), ...inOrder(tracks)];
  }

  /** Directories that hold catalogued tracks, and every directory above them. */
  private trackDirectories(): string[] {
    if (!this.directories) {
      const dirs = new Set<string>();
      const rows = this.db.prepare('SELECT catalogue_path FROM tracks').all() as Array<{
        catalogue_path: string;
      }>;
      for (const { catalogue_path: cp } of rows) {
        let dir = path.dirname(path.resolve(parseSacdPath(cp)?.filePath ?? cp));
        while (!dirs.has(dir)) {
          dirs.add(dir);
          const up = path.dirname(dir);
          if (up === dir) break;
          dir = up;
        }
      }
      this.directories = [...dirs];
    }
    return this.directories;
  }

  albums(): Album[] {
    const rows = this.db
      .prepare(
        `SELECT album as title, album_artist as artist,
                MIN(year) as year, COUNT(*) as track_count,
                MAX(artwork_hash) as artwork_hash,
                MIN(catalogue_path) as sample_path
         FROM tracks
         GROUP BY album_artist, album
         ORDER BY album_artist, album`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const title = String(r.title);
      const artist = String(r.artist);
      return {
        id: albumId(artist, title),
        title,
        artist,
        year: r.year == null ? null : Number(r.year),
        trackCount: Number(r.track_count),
        artworkHash: r.artwork_hash ? String(r.artwork_hash) : null,
        available: !this.sources.isDisconnected(String(r.sample_path)),
      };
    });
  }

  albumTracks(albumId: string): Track[] {
    const album = this.albums().find((a) => a.id === albumId);
    if (!album) return [];
    return this.tracksForAlbum(album.title, album.artist);
  }

  /** Tracks of the album that contains this path (for next/prev when a single song is tapped). */
  albumTracksForPath(cataloguePathValue: string): Track[] {
    const track = this.getTrack(cataloguePathValue);
    if (!track) return [];
    const siblings = this.tracksForAlbum(track.album, track.albumArtist);
    return siblings.length ? siblings : [track];
  }

  private tracksForAlbum(album: string, albumArtist: string): Track[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tracks WHERE album = ? AND album_artist = ?
         ORDER BY disc_number, track_number, title`
      )
      .all(album, albumArtist) as Array<Record<string, unknown>>;
    return rows.map((r) => this.toTrack(r));
  }

  artists(): Artist[] {
    const rows = this.db
      .prepare(
        `SELECT album_artist as name,
                COUNT(DISTINCT album) as album_count,
                COUNT(*) as track_count
         FROM tracks
         GROUP BY album_artist
         ORDER BY album_artist`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      name: String(r.name),
      albumCount: Number(r.album_count),
      trackCount: Number(r.track_count),
    }));
  }

  artistTracks(name: string): Track[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tracks WHERE album_artist = ?
         ORDER BY album, disc_number, track_number, title`
      )
      .all(name) as Array<Record<string, unknown>>;
    return rows.map((r) => this.toTrack(r));
  }

  browseFolder(rootPaths: string[], folderPath?: string | null): FolderEntry[] {
    if (!folderPath) {
      // Every root, the ones not connected too — greyed out by the remotes.
      return rootPaths.map((r) => ({
        name: path.basename(r),
        path: r,
        isDirectory: true,
        track: null,
        available: !this.sources.isDisconnected(r),
      }));
    }
    if (!isUnderRoots(folderPath, rootPaths)) return [];
    // Not connected (or not looked at yet): what the catalogue knows, without touching the disk.
    if (!this.sources.isConnected(folderPath)) return this.cataloguedFolder(folderPath);

    // Drill into SACD ISO as a virtual folder of tracks (#sacd/N).
    if (fs.existsSync(folderPath) && fs.statSync(folderPath).isFile()) {
      if (path.extname(folderPath).toLowerCase() === '.iso' && isSacdIso(folderPath)) {
        const size = fs.statSync(folderPath).size;
        return listSacdTracks(folderPath).map((sacd) => {
          const track = this.getTrack(sacd.cataloguePath) ?? sacdToTrack(sacd, size);
          const label = sacd.number
            ? `${String(sacd.number).padStart(2, '0')} ${sacd.title}`
            : sacd.title;
          return {
            name: label,
            path: sacd.cataloguePath,
            isDirectory: false,
            track,
          };
        });
      }
      return [];
    }

    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return [];
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    const out: FolderEntry[] = [];

    // Count SACD ISOs so multi-disc folders can prefix track labels.
    let sacdIsoCount = 0;
    for (const ent of entries) {
      if (ent.name.startsWith('.') || !ent.isFile()) continue;
      const full = path.join(folderPath, ent.name);
      if (path.extname(ent.name).toLowerCase() === '.iso' && isSacdIso(full)) sacdIsoCount += 1;
    }

    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(folderPath, ent.name);
      if (ent.isDirectory()) {
        out.push({ name: ent.name, path: full, isDirectory: true, track: null });
      } else if (
        path.extname(ent.name).toLowerCase() === '.iso' &&
        isSacdIso(full)
      ) {
        // Inline disc tracks — no extra click through a virtual ISO folder.
        const size = fs.statSync(full).size;
        const discName = ent.name.replace(/\.iso$/i, '');
        for (const sacd of listSacdTracks(full)) {
          const track = this.getTrack(sacd.cataloguePath) ?? sacdToTrack(sacd, size);
          const trackLabel = sacd.number
            ? `${String(sacd.number).padStart(2, '0')} ${sacd.title}`
            : sacd.title;
          out.push({
            name: sacdIsoCount > 1 ? `${discName} · ${trackLabel}` : trackLabel,
            path: sacd.cataloguePath,
            isDirectory: false,
            track,
          });
        }
      } else if (AUDIO_EXT.has(path.extname(ent.name).toLowerCase())) {
        out.push({
          name: ent.name,
          path: full,
          isDirectory: false,
          track: this.getTrack(full),
        });
      }
    }
    return out;
  }

  /**
   * A folder as the last scan saw it: its subfolders that hold tracks, and its catalogued
   * tracks (an SACD ISO path: the disc's tracks). For sources that are not connected.
   */
  private cataloguedFolder(folderPath: string): FolderEntry[] {
    const dir = path.resolve(folderPath);
    const available = !this.sources.isDisconnected(dir);
    const byName = (a: FolderEntry, b: FolderEntry) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    const folders: FolderEntry[] = this.trackDirectories()
      .filter((d) => d !== dir && path.dirname(d) === dir)
      .map((d) => ({ name: path.basename(d), path: d, isDirectory: true, track: null, available }));
    const rows = this.db
      .prepare('SELECT * FROM tracks WHERE substr(catalogue_path, 1, length(?)) = ?')
      .all(dir, dir) as Array<Record<string, unknown>>;
    const tracks: FolderEntry[] = [];
    for (const row of rows) {
      const track = this.toTrack(row);
      const sacd = parseSacdPath(track.cataloguePath);
      const file = path.resolve(sacd?.filePath ?? track.cataloguePath);
      if (file !== dir && path.dirname(file) !== dir) continue;
      const name = sacd
        ? `${file !== dir ? `${path.basename(file).replace(/\.iso$/i, '')} · ` : ''}${
            track.trackNumber ? `${String(track.trackNumber).padStart(2, '0')} ` : ''
          }${track.title}`
        : path.basename(file);
      tracks.push({ name, path: track.cataloguePath, isDirectory: false, track, available });
    }
    return [...folders.sort(byName), ...tracks.sort(byName)];
  }

  /**
   * A scope's top level, or what is inside `folderPath` (a folder, or the id of an album, artist,
   * playlist or label). With a query only what it finds, the scope's own kind by name first;
   * Folders then looks through every root.
   */
  browse(scope: BrowseScope, roots: string[], folderPath?: string | null, query = '', limit = SEARCH_LIMIT) {
    if (query.trim()) return this.browseFound(scope, roots, folderPath, query, Math.max(0, limit));
    switch (scope) {
      case 'albums':
        if (folderPath) {
          return this.albumTracks(folderPath).map((t) => ({
            ...t,
            cataloguePath: t.cataloguePath,
          }));
        }
        return this.albums();
      case 'artists':
        if (folderPath) {
          return this.artistTracks(folderPath).map((t) => ({
            ...t,
            cataloguePath: t.cataloguePath,
          }));
        }
        return this.artists();
      case 'folders':
        return this.browseFolder(roots, folderPath);
      case 'playlists':
        if (folderPath) {
          return this.playlistTracks(folderPath).map((t) => ({
            ...t,
            cataloguePath: t.cataloguePath,
          }));
        }
        return this.listPlaylists().map((p) => ({
          id: p.id,
          name: p.name,
          trackCount: p.paths.length,
          kind: 'playlist' as const,
        }));
      case 'labels':
        if (folderPath) {
          return this.tracksForLabel(folderPath);
        }
        return this.allLabels().map((name) => ({
          id: name,
          name,
          trackCount: this.tracksForLabel(name).length,
          kind: 'label' as const,
        }));
      default:
        return [];
    }
  }

  private browseFound(
    scope: BrowseScope,
    roots: string[],
    parent: string | null | undefined,
    query: string,
    limit: number
  ) {
    switch (scope) {
      case 'albums':
        return (parent ? this.matching(this.albumTracks(parent), query) : this.findAlbums(query)).slice(0, limit);
      case 'artists':
        return (parent ? this.matching(this.artistTracks(parent), query) : this.findArtists(query)).slice(0, limit);
      case 'playlists': {
        if (!parent) {
          return this.findPlaylists(query)
            .slice(0, limit)
            .map((p) => ({ id: p.id, name: p.name, trackCount: p.paths.length, kind: 'playlist' }));
        }
        const playlist = this.getPlaylist(parent);
        return playlist ? this.matchingInPlaylist(playlist, query).slice(0, limit) : [];
      }
      case 'folders':
        return this.searchFolders(roots, query).slice(0, limit).flatMap((hit): FolderEntry[] => {
          if (hit.kind === 'directory') {
            const available = !this.sources.isDisconnected(hit.path);
            const { path: dir, relativePath } = hit;
            return [{ name: path.basename(dir), path: dir, isDirectory: true, track: null, available, relativePath }];
          }
          const track = this.getTrack(hit.cataloguePath);
          const file = hit.cataloguePath;
          const relativePath = hit.relativePath.replace(/#sacd\/\d+$/, '');
          return track ? [{ name: track.title, path: file, isDirectory: false, track, relativePath }] : [];
        });
      default:
        return this.search(query, limit);
    }
  }

  artworkFile(hash: string): string | null {
    const p = path.join(artworkDir(), `${hash}.jpg`);
    return fs.existsSync(p) ? p : null;
  }

  listPlaylists(): Array<{ id: string; name: string; paths: string[] }> {
    const rows = this.db
      .prepare('SELECT id, name, paths_json FROM playlists ORDER BY position, name')
      .all() as Array<{
      id: string;
      name: string;
      paths_json: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      paths: JSON.parse(r.paths_json) as string[],
    }));
  }

  /** By id, in any letter case (the iOS app sends UUIDs upper case). */
  getPlaylist(id: string): { id: string; name: string; paths: string[] } | null {
    const want = id.toLowerCase();
    return this.listPlaylists().find((p) => p.id.toLowerCase() === want) ?? null;
  }

  playlistTracks(id: string): Track[] {
    const pl = this.getPlaylist(id);
    if (!pl) return [];
    return pl.paths
      .map((p) => this.getTrack(p))
      .filter((t): t is Track => Boolean(t));
  }

  createPlaylist(name: string, paths: string[] = []): { id: string; name: string; paths: string[] } {
    const trimmed = name.trim();
    if (!trimmed) throw new HarborError('name required');
    const id = crypto.randomUUID();
    const unique = [...new Set(paths.filter((p) => Boolean(this.getTrack(p))))];
    // A new playlist goes to the top, as on the Mac.
    const top = this.db.prepare('SELECT MIN(position) AS top FROM playlists').get() as { top: number | null };
    this.db
      .prepare('INSERT INTO playlists (id, name, paths_json, position) VALUES (?, ?, ?, ?)')
      .run(id, trimmed, JSON.stringify(unique), (top.top ?? 1) - 1);
    return { id, name: trimmed, paths: unique };
  }

  renamePlaylist(id: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) throw new HarborError('name required');
    const r = this.db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(trimmed, id);
    if (r.changes === 0) throw new HarborError('playlist not found', 404);
  }

  deletePlaylist(id: string): void {
    const r = this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
    if (r.changes === 0) throw new HarborError('playlist not found', 404);
  }

  addPathsToPlaylist(id: string, paths: string[]): number {
    const row = this.db.prepare('SELECT paths_json FROM playlists WHERE id = ?').get(id) as
      | { paths_json: string }
      | undefined;
    if (!row) throw new HarborError('playlist not found', 404);
    const current = JSON.parse(row.paths_json) as string[];
    const known = new Set(current);
    let added = 0;
    for (const p of paths) {
      if (known.has(p) || !this.getTrack(p)) continue;
      known.add(p);
      current.push(p);
      added += 1;
    }
    this.db.prepare('UPDATE playlists SET paths_json = ? WHERE id = ?').run(JSON.stringify(current), id);
    return added;
  }

  /**
   * Takes the songs out of the playlist, every entry of each. Answers which of them it held and
   * the entries as they stood before — what `restorePlaylistPaths` needs to put them back.
   */
  removePathsFromPlaylist(id: string, paths: string[]): { removed: string[]; snapshot: string[] } {
    const row = this.db.prepare('SELECT paths_json FROM playlists WHERE id = ?').get(id) as
      | { paths_json: string }
      | undefined;
    if (!row) throw new HarborError('playlist not found', 404);
    const snapshot = JSON.parse(row.paths_json) as string[];
    const held = new Set(snapshot);
    const removed = [...new Set(paths)].filter((p) => held.has(p));
    if (!removed.length) return { removed, snapshot };
    const drop = new Set(removed);
    const next = snapshot.filter((p) => !drop.has(p));
    this.db.prepare('UPDATE playlists SET paths_json = ? WHERE id = ?').run(JSON.stringify(next), id);
    return { removed, snapshot };
  }

  /**
   * Undo for `removePathsFromPlaylist`: puts the `removed` entries back where they stood in
   * `snapshot` (the entries before the removal). Entries added since stay, after the restored
   * ones; entries taken out since stay out. Answers whether anything changed.
   */
  restorePlaylistPaths(id: string, snapshot: string[], removed: string[]): boolean {
    const playlist = this.getPlaylist(id);
    if (!playlist) throw new HarborError('playlist not found', 404);
    const current = playlist.paths;
    const kept = new Set(current);
    const back = new Set(removed);
    const before = new Set(snapshot);
    const restored = [
      ...snapshot.filter((p) => kept.has(p) || back.has(p)),
      ...current.filter((p) => !before.has(p)),
    ];
    if (restored.length === current.length && restored.every((p, i) => p === current[i])) return false;
    this.db
      .prepare('UPDATE playlists SET paths_json = ? WHERE id = ?')
      .run(JSON.stringify(restored), playlist.id);
    return true;
  }

  /**
   * Puts the playlists listed in `orderedIds` into that order, in the places they held among the
   * others, so a list that shows only some of them (a search) moves those and leaves the rest.
   * A list that no longer matches (a playlist was deleted meanwhile) is ignored. Returns whether
   * anything moved.
   */
  reorderPlaylists(orderedIds: string[]): boolean {
    const playlists = this.listPlaylists();
    const byId = new Map<string, { id: string }>();
    for (const p of playlists) byId.set(p.id.toLowerCase(), p);
    const ordered = orderedIds.map((id) => byId.get(id.toLowerCase()));
    const wanted = new Set(ordered.map((p) => p?.id));
    if (ordered.some((p) => !p) || wanted.size !== orderedIds.length) return false;
    const slots = playlists.flatMap((p, index) => (wanted.has(p.id) ? [index] : []));
    const result = playlists.map((p) => p.id);
    slots.forEach((slot, i) => {
      result[slot] = ordered[i]!.id;
    });
    if (result.every((id, i) => id === playlists[i]!.id)) return false;
    const setPosition = this.db.prepare('UPDATE playlists SET position = ? WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      result.forEach((id, index) => setPosition.run(index, id));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return true;
  }

  /**
   * Puts the playlist's entries for `orderedPaths` into that order, in the places they held.
   * Entries that are not listed (songs on a drive that is offline) stay where they are. The list
   * must hold exactly the playlist's entries for those paths; a stale one is ignored. Returns
   * whether anything moved.
   */
  reorderPlaylistTracks(id: string, orderedPaths: string[]): boolean {
    const playlist = this.getPlaylist(id);
    if (!playlist) throw new HarborError('playlist not found', 404);
    const next = fillSlots(playlist.paths, orderedPaths);
    if (!next) return false;
    this.db.prepare('UPDATE playlists SET paths_json = ? WHERE id = ?').run(JSON.stringify(next), playlist.id);
    return true;
  }

  /** The playlists, each marked if it holds every one of `paths` (the remote's Add to Playlist). */
  playlistChoices(paths: string[]): Array<{ id: string; name: string; containsTrack: boolean }> {
    const wanted = [...new Set(paths)];
    return this.listPlaylists().map((p) => {
      const held = new Set(p.paths);
      return { id: p.id, name: p.name, containsTrack: wanted.length > 0 && wanted.every((x) => held.has(x)) };
    });
  }

  /**
   * Every label, and whether none, some or all of the songs at `paths` carry it — the remote's
   * Labels for several songs.
   */
  labelChoices(paths: string[]): Array<{ name: string; coverage: 'none' | 'some' | 'all' }> {
    const wanted = [...new Set(paths)].filter((p) => this.getTrack(p));
    const carrying = new Map<string, number>();
    const stmt = this.db.prepare('SELECT label FROM labels WHERE catalogue_path = ?');
    for (const p of wanted) {
      for (const { label } of stmt.all(p) as Array<{ label: string }>) {
        carrying.set(label, (carrying.get(label) ?? 0) + 1);
      }
    }
    return this.allLabels().map((name) => {
      const n = carrying.get(name) ?? 0;
      return { name, coverage: n === 0 ? 'none' : n === wanted.length ? 'all' : 'some' };
    });
  }

  /**
   * Writes every playlist as `<name>.m3u8` into `folder`, replacing files of the same name there;
   * two playlists with one name get " 2", " 3". Empty playlists are left out. Songs on a drive
   * that is offline are kept: their paths work again once it is back.
   */
  exportPlaylists(folder: string): { folder: string; written: number; empty: string[]; failed: string[] } {
    const target = path.resolve(folder);
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) throw new HarborError('folder not found');
    const used = new Set<string>();
    let written = 0;
    const empty: string[] = [];
    const failed: string[] = [];
    for (const playlist of this.listPlaylists()) {
      const tracks = this.playlistTracks(playlist.id);
      if (!tracks.length) {
        empty.push(playlist.name);
        continue;
      }
      const base = m3uFileName(playlist.name);
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
      used.add(name.toLowerCase());
      const file = path.join(target, `${name}.m3u8`);
      try {
        const temp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(temp, renderM3u8(playlist.name, tracks));
        fs.renameSync(temp, file);
        written += 1;
      } catch (err) {
        failed.push(`${playlist.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { folder: target, written, empty, failed };
  }

  allLabels(): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT label FROM labels ORDER BY label COLLATE NOCASE')
      .all() as Array<{ label: string }>;
    return rows.map((r) => r.label);
  }

  tracksForLabel(label: string): Track[] {
    const rows = this.db
      .prepare(
        `SELECT t.* FROM tracks t
         INNER JOIN labels l ON l.catalogue_path = t.catalogue_path
         WHERE l.label = ?
         ORDER BY t.album_artist, t.album, t.disc_number, t.track_number, t.title`
      )
      .all(label) as Array<Record<string, unknown>>;
    return rows.map((r) => this.toTrack(r));
  }

  addLabelToPaths(label: string, paths: string[]): number {
    const name = label.trim();
    if (!name) throw new HarborError('name required');
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO labels (catalogue_path, label) VALUES (?, ?)'
    );
    let n = 0;
    for (const p of paths) {
      if (!this.getTrack(p)) continue;
      const r = stmt.run(p, name);
      if (r.changes > 0) n += 1;
    }
    return n;
  }

  /** Takes the label off the songs; answers the ones that carried it (what an undo puts back). */
  removeLabelFromPaths(label: string, paths: string[]): string[] {
    const name = label.trim();
    const stmt = this.db.prepare(
      'DELETE FROM labels WHERE catalogue_path = ? AND label = ?'
    );
    const removed: string[] = [];
    for (const p of new Set(paths)) {
      if (stmt.run(p, name).changes > 0) removed.push(p);
    }
    return removed;
  }

  /** Remove a label from every track. Returns how many rows were deleted. */
  deleteLabel(label: string): number {
    const name = label.trim();
    if (!name) return 0;
    const r = this.db.prepare('DELETE FROM labels WHERE label = ?').run(name);
    return Number(r.changes ?? 0);
  }

  renameLabel(from: string, to: string): number {
    const prev = from.trim();
    const next = to.trim();
    if (!prev || !next) throw new HarborError('name required');
    if (prev === next) return 0;
    // Move associations; ignore conflicts already tagged with the new name.
    const rows = this.db
      .prepare('SELECT catalogue_path FROM labels WHERE label = ?')
      .all(prev) as Array<{ catalogue_path: string }>;
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO labels (catalogue_path, label) VALUES (?, ?)'
    );
    const del = this.db.prepare('DELETE FROM labels WHERE catalogue_path = ? AND label = ?');
    let n = 0;
    for (const row of rows) {
      insert.run(row.catalogue_path, next);
      del.run(row.catalogue_path, prev);
      n += 1;
    }
    return n;
  }

  /** Expand album / artist / folder / paths into catalogue paths (like Mac TrackMenuItems). */
  resolveSelectionPaths(
    roots: string[],
    sel: {
      paths?: string[];
      cataloguePath?: string;
      albumId?: string;
      artist?: string;
      folder?: string;
    }
  ): string[] {
    const out: string[] = [];
    const push = (p: string) => {
      if (p && this.getTrack(p) && !out.includes(p)) out.push(p);
    };
    if (sel.cataloguePath) push(sel.cataloguePath);
    if (Array.isArray(sel.paths)) for (const p of sel.paths) push(p);
    if (sel.albumId) {
      for (const t of this.albumTracks(sel.albumId)) push(t.cataloguePath);
    }
    if (sel.artist) {
      for (const t of this.artistTracks(sel.artist)) push(t.cataloguePath);
    }
    if (sel.folder && isUnderRoots(sel.folder, roots) && !this.sources.isConnected(sel.folder)) {
      // Not connected: only what the catalogue holds, nothing read from the disk.
      const dir = path.resolve(sel.folder);
      const rows = this.db
        .prepare(
          `SELECT catalogue_path FROM tracks WHERE substr(catalogue_path, 1, length(?)) = ?
           ORDER BY catalogue_path`
        )
        .all(dir, dir) as Array<{ catalogue_path: string }>;
      for (const { catalogue_path: cp } of rows) {
        const file = path.resolve(parseSacdPath(cp)?.filePath ?? cp);
        if (isUnderRoots(file, [dir])) push(cp);
      }
    } else if (sel.folder && isUnderRoots(sel.folder, roots)) {
      // Playing an SACD ISO "folder" → all virtual tracks on that disc.
      if (
        fs.existsSync(sel.folder) &&
        fs.statSync(sel.folder).isFile() &&
        path.extname(sel.folder).toLowerCase() === '.iso' &&
        isSacdIso(sel.folder)
      ) {
        for (const sacd of listSacdTracks(sel.folder)) push(sacd.cataloguePath);
      } else {
        const entries = this.browseFolder(roots, sel.folder);
        for (const e of entries) {
          if (e.track) push(e.track.cataloguePath);
          // Nested ISO presented as directory — expand its tracks too.
          if (e.isDirectory && e.path.toLowerCase().endsWith('.iso')) {
            for (const sacd of listSacdTracks(e.path)) push(sacd.cataloguePath);
          }
        }
        for (const file of walkAudioFiles(sel.folder)) {
          if (path.extname(file).toLowerCase() === '.iso' && isSacdIso(file)) {
            for (const sacd of listSacdTracks(file)) push(sacd.cataloguePath);
          } else {
            push(file);
          }
        }
        const prefix = sel.folder.endsWith(path.sep) ? sel.folder : sel.folder + path.sep;
        const rows = this.db
          .prepare(
            `SELECT catalogue_path FROM tracks
             WHERE catalogue_path = ? OR catalogue_path LIKE ? OR catalogue_path LIKE ?`
          )
          .all(sel.folder, prefix + '%', prefix + '%' + '#sacd/%') as Array<{
          catalogue_path: string;
        }>;
        for (const r of rows) push(r.catalogue_path);
      }
    }
    return out;
  }

  trackOptions(cataloguePathValue: string): {
    cataloguePath: string;
    playlists: Array<{ id: string; name: string; containsTrack: boolean }>;
    labels: string[];
    trackLabels: string[];
  } | null {
    if (!this.getTrack(cataloguePathValue)) return null;
    const trackLabels = this.labelsFor(cataloguePathValue);
    const playlists = this.listPlaylists().map((p) => ({
      id: p.id,
      name: p.name,
      containsTrack: p.paths.includes(cataloguePathValue),
    }));
    return {
      cataloguePath: cataloguePathValue,
      playlists,
      labels: this.allLabels(),
      trackLabels,
    };
  }

  applyTrackEdit(cataloguePathValue: string, edit: Record<string, unknown>): void {
    if (!this.getTrack(cataloguePathValue)) throw new HarborError('track not found', 404);
    this.applyTracksEdit([cataloguePathValue], edit);
  }

  /** One edit (the remote's `TrackEdit`) for several songs at once, in the order given. */
  applyTracksEdit(paths: string[], edit: Record<string, unknown>): void {
    if (edit.addToPlaylist && typeof edit.addToPlaylist === 'object') {
      const id = String((edit.addToPlaylist as { id?: string }).id ?? '');
      this.addPathsToPlaylist(this.getPlaylist(id)?.id ?? id, paths);
      return;
    }
    if (edit.removeFromPlaylist && typeof edit.removeFromPlaylist === 'object') {
      const id = String((edit.removeFromPlaylist as { id?: string }).id ?? '');
      this.removePathsFromPlaylist(this.getPlaylist(id)?.id ?? id, paths);
      return;
    }
    if (edit.addToNewPlaylist && typeof edit.addToNewPlaylist === 'object') {
      const name = String((edit.addToNewPlaylist as { name?: string }).name ?? '').trim();
      this.createPlaylist(name, paths);
      return;
    }
    if (edit.addLabel && typeof edit.addLabel === 'object') {
      const name = String((edit.addLabel as { name?: string }).name ?? '').trim();
      this.addLabelToPaths(name, paths);
      return;
    }
    if (edit.removeLabel && typeof edit.removeLabel === 'object') {
      const name = String((edit.removeLabel as { name?: string }).name ?? '').trim();
      this.removeLabelFromPaths(name, paths);
      return;
    }
    throw new HarborError('unknown edit');
  }

  /**
   * Moves every track below `from` to the same place below `to` — a drive or share that now
   * mounts somewhere else. Tags, labels and playlist entries go with it; nothing is read again.
   * Answers how many tracks moved.
   */
  movePaths(from: string, to: string): number {
    const a = path.resolve(from);
    const b = path.resolve(to);
    if (a === b) return 0;
    const moved = (p: string): string | null =>
      p === a ? b : p.startsWith(`${a}/`) ? b + p.slice(a.length) : null;
    const below = 'WHERE substr(catalogue_path, 1, length(?)) = ?';

    let count = 0;
    this.db.exec('BEGIN');
    try {
      const tracks = this.db.prepare(`SELECT catalogue_path FROM tracks ${below}`).all(a, a) as Array<{
        catalogue_path: string;
      }>;
      const updateTrack = this.db.prepare(
        'UPDATE OR REPLACE tracks SET catalogue_path = ?, id = ? WHERE catalogue_path = ?'
      );
      for (const { catalogue_path: cp } of tracks) {
        const next = moved(cp);
        if (!next) continue;
        updateTrack.run(next, trackId(next), cp);
        count += 1;
      }
      const labels = this.db.prepare(`SELECT catalogue_path, label FROM labels ${below}`).all(a, a) as Array<{
        catalogue_path: string;
        label: string;
      }>;
      const addLabel = this.db.prepare('INSERT OR IGNORE INTO labels (catalogue_path, label) VALUES (?, ?)');
      const dropLabel = this.db.prepare('DELETE FROM labels WHERE catalogue_path = ? AND label = ?');
      for (const { catalogue_path: cp, label } of labels) {
        const next = moved(cp);
        if (!next) continue;
        addLabel.run(next, label);
        dropLabel.run(cp, label);
      }
      const playlists = this.db.prepare('SELECT id, paths_json FROM playlists').all() as Array<{
        id: string;
        paths_json: string;
      }>;
      const updatePlaylist = this.db.prepare('UPDATE playlists SET paths_json = ? WHERE id = ?');
      for (const pl of playlists) {
        let paths: string[];
        try {
          paths = JSON.parse(pl.paths_json) as string[];
        } catch {
          continue;
        }
        const next = paths.map((p) => moved(p) ?? p);
        if (next.some((p, i) => p !== paths[i])) updatePlaylist.run(JSON.stringify(next), pl.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.db.exec(`INSERT INTO tracks_fts(tracks_fts) VALUES('rebuild')`);
    this.directories = null;
    return count;
  }

  /**
   * Forgets the tracks at or below `target` (deleted from disk): their labels and playlist
   * entries go with them. Answers how many tracks went.
   */
  forgetPaths(target: string): number {
    const a = path.resolve(target);
    const gone = (p: string) => p === a || p.startsWith(`${a}/`) || p.startsWith(`${a}#`);
    const rows = this.db.prepare('SELECT catalogue_path FROM tracks').all() as Array<{ catalogue_path: string }>;
    const paths = rows.map((r) => r.catalogue_path).filter(gone);
    if (!paths.length) return 0;
    const set = new Set(paths);
    const delTrack = this.db.prepare('DELETE FROM tracks WHERE catalogue_path = ?');
    const delLabel = this.db.prepare('DELETE FROM labels WHERE catalogue_path = ?');
    this.db.exec('BEGIN');
    try {
      for (const cp of paths) {
        delTrack.run(cp);
        delLabel.run(cp);
      }
      const playlists = this.db.prepare('SELECT id, paths_json FROM playlists').all() as Array<{
        id: string;
        paths_json: string;
      }>;
      const updatePl = this.db.prepare('UPDATE playlists SET paths_json = ? WHERE id = ?');
      for (const pl of playlists) {
        let list: string[];
        try {
          list = JSON.parse(pl.paths_json) as string[];
        } catch {
          continue;
        }
        const next = list.filter((p) => !set.has(p));
        if (next.length !== list.length) updatePl.run(JSON.stringify(next), pl.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.db.exec(`INSERT INTO tracks_fts(tracks_fts) VALUES('rebuild')`);
    this.directories = null;
    return paths.length;
  }

  private toTrack(row: Record<string, unknown>): Track {
    const cp = String(row.catalogue_path);
    return { ...rowToTrack(row, this.labelsFor(cp)), available: !this.sources.isDisconnected(cp) };
  }

  private labelsFor(cataloguePathValue: string): string[] {
    const rows = this.db
      .prepare('SELECT label FROM labels WHERE catalogue_path = ? ORDER BY label COLLATE NOCASE')
      .all(cataloguePathValue) as Array<{ label: string }>;
    return rows.map((r) => r.label);
  }
}

function walkAudioFiles(root: string): string[] {
  const out: string[] = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (AUDIO_EXT.has(path.extname(ent.name).toLowerCase())) out.push(full);
    }
  }
  return out;
}

/** walkAudioFiles without blocking: one directory per await, `onFound` with the count so far. */
async function listAudioFiles(root: string, onFound: (count: number) => void): Promise<string[]> {
  const out: string[] = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (AUDIO_EXT.has(path.extname(ent.name).toLowerCase())) out.push(full);
    }
    onFound(out.length);
  }
  return out;
}

async function readTrack(file: string, fileSize: number): Promise<Track> {
  const ext = path.extname(file);
  const format = formatFromExt(ext);
  let title = path.basename(file, ext);
  let artist = 'Unknown Artist';
  let album = 'Unknown Album';
  let albumArtist = artist;
  let trackNumber: number | null = null;
  let discNumber: number | null = null;
  let year: number | null = null;
  let durationSecs: number | null = null;
  let sampleRate: number | null = null;
  let bitDepth: number | null = null;
  let channels: number | null = null;
  let artworkHash: string | null = null;

  if (format !== 'dsf' && format !== 'dff' && format !== 'sacd') {
    try {
      const meta = await parseFile(file, { duration: true });
      title = meta.common.title ?? title;
      artist = meta.common.artist ?? artist;
      album = meta.common.album ?? album;
      albumArtist = meta.common.albumartist ?? artist;
      trackNumber = meta.common.track?.no ?? null;
      discNumber = meta.common.disk?.no ?? null;
      year = meta.common.year ?? null;
      durationSecs = meta.format.duration ?? null;
      sampleRate = meta.format.sampleRate ?? null;
      bitDepth = meta.format.bitsPerSample ?? null;
      channels = meta.format.numberOfChannels ?? null;
      const pic = meta.common.picture?.[0];
      if (pic?.data) {
        artworkHash = crypto.createHash('sha1').update(pic.data).digest('hex');
        const dest = path.join(artworkDir(), `${artworkHash}.jpg`);
        if (!fs.existsSync(dest)) fs.writeFileSync(dest, pic.data);
      }
    } catch {
      // keep filename defaults
    }
  }

  const cataloguePathValue = file;
  return {
    id: trackId(cataloguePathValue),
    cataloguePath: cataloguePathValue,
    title,
    artist,
    album,
    albumArtist,
    trackNumber,
    discNumber,
    year,
    durationSecs,
    sampleRate,
    bitDepth,
    channels,
    format,
    artworkHash,
    labels: [],
    fileSize,
  };
}

function rowToTrack(row: Record<string, unknown>, labels: string[]): Track {
  return {
    id: String(row.id),
    cataloguePath: String(row.catalogue_path),
    title: String(row.title),
    artist: String(row.artist),
    album: String(row.album),
    albumArtist: String(row.album_artist),
    trackNumber: row.track_number == null ? null : Number(row.track_number),
    discNumber: row.disc_number == null ? null : Number(row.disc_number),
    year: row.year == null ? null : Number(row.year),
    durationSecs: row.duration_secs == null ? null : Number(row.duration_secs),
    sampleRate: row.sample_rate == null ? null : Number(row.sample_rate),
    bitDepth: row.bit_depth == null ? null : Number(row.bit_depth),
    channels: row.channels == null ? null : Number(row.channels),
    format: String(row.format) as AudioFormat,
    artworkHash: row.artwork_hash ? String(row.artwork_hash) : null,
    labels,
    fileSize: row.file_size == null ? null : Number(row.file_size),
  };
}
