import type { AccessPolicy } from '../access.js';
import type { HostLog } from '../hostLog.js';
import type { HostPower } from '../hostPower.js';
import type { Catalogue } from '../library/catalogue.js';
import type { SourceOrigins } from '../library/origins.js';
import type { SourceMonitor } from '../library/sources.js';
import type { PlaybackService } from '../playback/service.js';
import type { Rack } from '../rack.js';
import type { RecordingService } from '../recording/service.js';
import type { RemoteSettings } from '../remote/settings.js';
import type { StartSignal } from '../startSignal.js';
import type { HarborConfig } from '../types.js';
import type { Updater } from '../update.js';
import type { Sharing } from '../upnp/sharing.js';

/** What the routes work with; each plugin takes the parts it needs. */
export interface AppContext {
  catalogue: Catalogue;
  /** Where library folders mounted by hand come from (Linux). */
  origins: SourceOrigins;
  /** Which library folders, drives and shares are connected now. */
  sources: SourceMonitor;
  playback: PlaybackService;
  getConfig: () => HarborConfig;
  /** The Settings snapshot the remotes show, and changes to it. */
  settings: RemoteSettings;
  sharing: Sharing;
  /** The latest release, and installing it (Settings → About). */
  updates: Updater;
  /** The system log kept across restarts, or not (Settings → About → System Log). */
  hostLog: HostLog;
  /** Shut down / restart the host, and the Raspberry Pi's power button (Settings → About). */
  power: HostPower;
  /** Raspberry Pi: a GPIO high while Harbor runs (Settings → About → Start Signal). */
  startSignal: StartSignal;
  /** The URL the remotes should open (mDNS name or LAN IP); null until known. */
  remoteUrl?: () => string | null;
  /** The plugin rack. */
  rack: Rack;
  /** Who may connect: anyone on the network, or paired devices only. */
  access: AccessPolicy;
  /** Recording from the digital input. */
  recording: RecordingService;
}
