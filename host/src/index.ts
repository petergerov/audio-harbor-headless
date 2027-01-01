#!/usr/bin/env node
import fs from 'node:fs';
import qrcode from 'qrcode-terminal';
import { AccessPolicy } from './access.js';
import { buildServer, printPairingInfo } from './api/server.js';
import { configLacked, loadConfig, saveConfig } from './config.js';
import { engineVersion } from './engine/bridge.js';
import { Catalogue, isUnderRoots } from './library/catalogue.js';
import { SourceOrigins } from './library/origins.js';
import { SourceMonitor } from './library/sources.js';
import { lanBaseUrl } from './net.js';
import { HostLog } from './hostLog.js';
import { HostPower } from './hostPower.js';
import { loadPairing, rotatePin } from './pairing.js';
import { hostPackagePath } from './paths.js';
import { PlaybackService } from './playback/service.js';
import { KeepAwake } from './power.js';
import { Rack } from './rack.js';
import { RecordingService } from './recording/service.js';
import { StartSignal } from './startSignal.js';
import { startBonjourRemote } from './remote/bonjour.js';
import { RemoteRack } from './remote/rack.js';
import { Mdns } from './remote/mdns.js';
import { RemoteSettings } from './remote/settings.js';
import { MediaHttpServer } from './upnp/mediaHttp.js';
import { NetworkPlayer } from './upnp/networkPlayer.js';
import { Sharing } from './upnp/sharing.js';
import { RendererBrowser } from './upnp/ssdp.js';
import { Updater } from './update.js';

/** The host's version, from its package.json. */
function hostVersion(): string {
  try {
    return String(JSON.parse(fs.readFileSync(hostPackagePath(), 'utf8')).version ?? '');
  } catch {
    return '';
  }
}

async function main(): Promise<void> {
  const [cmd = 'serve', ...rest] = process.argv.slice(2);

  if (cmd === 'pair') {
    const state = rest.includes('--rotate') ? rotatePin() : loadPairing();
    console.log(`Pairing PIN: ${state.pin}`);
    return;
  }

  if (cmd === 'rescan') {
    const cfg = loadConfig();
    const catalogue = new Catalogue();
    const result = await catalogue.scanRoots(cfg.library.roots);
    catalogue.close();
    console.log(`Scanned ${result.scanned}, indexed ${result.indexed}`);
    return;
  }

  if (cmd !== 'serve') {
    console.log(`Usage: harbor <serve|pair|rescan>`);
    process.exit(1);
  }

  let cfg = loadConfig();
  const getConfig = () => cfg;
  const persist = (next: typeof cfg) => {
    cfg = next;
    saveConfig(cfg);
  };

  const catalogue = new Catalogue();
  // Which folders, drives and shares are there — looked at off Harbor's threads, every 30 s.
  const sources = new SourceMonitor(() => cfg.library.roots);
  catalogue.sources = sources;
  // Linux: where folders mounted by hand come from, noted while they are connected — so they
  // can be set up to mount on their own after a restart.
  const origins = new SourceOrigins();
  origins.keep(cfg.library.roots);
  sources.on('change', () => {
    for (const root of cfg.library.roots) if (sources.state(root) === 'connected') origins.record(root);
  });
  sources.start();
  // In the background: the remote is up at once and shows the scan's progress.
  if (cfg.library.roots.length) {
    void catalogue
      .scanRoots(cfg.library.roots)
      .then((result) => console.log(`Library: scanned ${result.scanned}, updated ${result.indexed}`))
      .catch((err) => console.warn('Library scan failed:', err));
  }

  // Network players (UPnP / DLNA renderers) show up in the output list like a DAC.
  const browser = new RendererBrowser();
  browser.start();
  // Asks for the output only once playback exists (rack.start below).
  const rack: Rack = new Rack(() => playback.isNetworkOutput());
  const network = new NetworkPlayer(
    browser,
    new MediaHttpServer(cfg.network.media_port),
    catalogue,
    new KeepAwake('Playing to a network player'),
    rack
  );

  const playback = new PlaybackService(catalogue, getConfig, persist, browser, network);
  playback.applyConfigOutput();

  rack.on('change', () => playback.refreshNowPlaying());
  await rack.start().catch((err) => console.warn('Plugin rack could not start:', err));

  const sharing = new Sharing(catalogue, getConfig, persist);
  const settings = new RemoteSettings({
    playback,
    catalogue,
    sharing,
    getConfig,
    sources,
    rescan: () => catalogue.scanRoots(cfg.library.roots),
    version: hostVersion() || 'unknown',
  });

  // Recording from the digital input; a take a crash left behind is finished in the background.
  const recording = new RecordingService(getConfig, persist, {
    getTrack: (p) => catalogue.getTrack(p),
    movePaths: (from, to) => catalogue.movePaths(from, to),
    forgetPaths: (p) => catalogue.forgetPaths(p),
    rescan: () => catalogue.scanRoots(getConfig().library.roots),
    inLibrary: (p) => isUnderRoots(p, getConfig().library.roots),
  });
  void recording.recover().catch((err) => console.warn('Recording recovery failed:', err));

  const updates = new Updater(hostVersion() || '0.0.0');
  const access = new AccessPolicy(getConfig, persist);
  if (configLacked('remote.require_pairing')) access.adoptExistingInstall();

  // Raspberry Pi: a GPIO goes high once the remote is up, low when Harbor stops.
  const startSignal = new StartSignal(getConfig, persist);
  process.once('exit', () => startSignal.stopSync());

  let remoteUrl: string | null = null;
  const app = await buildServer({
    catalogue,
    sources,
    origins,
    playback,
    getConfig,
    settings,
    sharing,
    updates,
    hostLog: new HostLog(),
    power: new HostPower(),
    startSignal,
    remoteUrl: () => remoteUrl,
    rack,
    access,
    recording,
  });
  const address = await app.listen({ host: cfg.server.host, port: cfg.server.port });
  await startSignal.start().catch((err) => console.warn('Start signal:', err));

  // mDNS: http://ahh.local:<port> (+ aliases) — not audioharbor.local, so the macOS
  // Audio Harbor app keeps that name. A new DHCP address does not break a saved home screen.
  const mdns = cfg.server.local_hostname || cfg.remote.bonjour_enabled ? new Mdns() : null;
  const localName = mdns && cfg.server.local_hostname ? await mdns.claim(cfg.server.local_hostname) : null;
  const aliasNames: string[] = [];
  if (mdns && localName) {
    for (const alias of cfg.server.local_hostname_aliases) {
      const claimed = await mdns.claimAlias(alias);
      if (claimed && claimed !== localName) aliasNames.push(claimed);
    }
    // The web remote as a Bonjour service; its address records make the name resolve, so
    // a clash of service names must not take them down (the name itself was probed).
    mdns.publish({ name: cfg.server.name, type: 'http', port: cfg.server.port, probe: false });
  }
  // Plugin settings go to rack.json before the process ends.
  const shutdown = () => {
    startSignal.stopSync();
    recording.shutdown();
    setTimeout(() => process.exit(0), 1500).unref();
    void Promise.allSettled([rack.flush(), mdns?.close()]).then(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  const lan = lanBaseUrl(cfg.server.port);
  const url = localName ? `http://${localName}:${cfg.server.port}` : lan;
  remoteUrl = url;
  console.log(`Audio Harbor Headless listening on ${address}`);
  console.log(`Engine: ${engineVersion()}`);
  console.log(`Open on iPhone: ${url}`);
  if (localName) console.log(`            or: ${lan}`);
  for (const alias of aliasNames) {
    console.log(`            or: http://${alias}:${cfg.server.port}`);
  }
  if (localName && localName !== mdns?.wanted) {
    console.log(`(${mdns?.wanted} is taken by another device on the network)`);
  }
  printPairingInfo(access.pairingRequired);
  qrcode.generate(url, { small: true });

  await sharing.start();
  if (cfg.sharing.enabled && !sharing.running) console.warn(`DLNA music server: ${sharing.statusText}`);

  if (mdns && cfg.remote.bonjour_enabled) {
    try {
      await startBonjourRemote({
        port: cfg.remote.bonjour_port,
        name: cfg.server.name,
        playback,
        catalogue,
        settings,
        rack: new RemoteRack(rack),
        getConfig,
        mdns,
        access,
      });
      console.log(`Bonjour remote _audioharbor._tcp on port ${cfg.remote.bonjour_port}`);
    } catch (err) {
      console.warn(`Bonjour remote could not start on port ${cfg.remote.bonjour_port}:`, err);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
