# Audio Harbor Headless

GUI-less audiophile media host for **macOS**, **Linux**, and **Windows**. Control everything from an iPhone (web remote / Bonjour). Plays to UPnP / DLNA network players like to a DAC, and also acts as a DLNA music server. Runs the plugins you already have — CLAP and VST3, AU on the Mac, LV2 on Linux / Raspberry Pi — in a rack you steer from the phone.

**Why Audio Harbor:** [top10.md](top10.md) — ten things most players can't do ([Deutsch](top10.de.md)).

**Product page:** [docs/index.html](docs/index.html), with screenshots of the remote on desktop and phone — same brand design as [Audio Harbor](https://github.com/petergerov/audio-harbor/tree/main/docs).

## Stack

| Layer | Tech |
|---|---|
| Audio engine | **C++ via Node-API** — native Core Audio / ALSA / WASAPI |
| Plugin rack | **harbor-fx**, its own process — CLAP, VST3 (SDK subset, MIT), AU (AudioToolbox) on macOS, LV2 (lilv) on Linux |
| Host | **TypeScript / Node** (Fastify) |
| Remote UI | **Vite + TypeScript** (mobile web) |

Audio uses the OS stack (`output.backend = "auto"` or `"native"`):

```toml
# ~/.audio-harbor-headless/config.toml
[output]
backend = "auto"    # auto | native → Core Audio / ALSA / WASAPI
```

## Quick start

```bash
npm install
npm run build:engine   # builds harbor_engine.node (native Core Audio / ALSA / WASAPI)
npm run build:web
npm run serve          # or: npm run harbor -- serve
```

Open `http://ahh.local:8887` on your iPhone (also `http://audioharbor-headless.local:8887`, or scan the QR in the terminal; the IP URL printed next to it works too). **No code is needed**: any phone, tablet or the Audio Harbor iOS app on the same network connects at once. To let in only paired devices, turn on **Settings → About → Require Pairing Code** (`remote.require_pairing = true`): the device that turns it on stays connected, every other one pairs once with the PIN shown there. With the code on and no device paired yet, the remote fills in the PIN itself. A host that already had paired devices before the code became optional keeps asking for it.

```bash
npm run harbor -- pair     # show / rotate pairing PIN
npm run harbor -- rescan   # re-index library roots
```

At start the host scans the library roots in the background (only changed files); Settings → Sources → Rescan does it again with live progress.

Config lives at `~/.audio-harbor-headless/config.toml` (created from `config.example.toml` on first run).

DLNA sharing (`Share Library on the Network` in Settings, or `sharing.enabled` in the config) starts and stops while the host runs — no restart. Bonjour remote (`_audioharbor._tcp`) starts when `remote.bonjour_enabled = true`.

### Name on the network

The host answers to **`ahh.local`** (and **`audioharbor-headless.local`**) over mDNS / Bonjour — not `audioharbor.local`, so it does not clash with the macOS Audio Harbor app. The remote is at `http://ahh.local:8887`. The QR code uses that name, so an app saved to the iPhone home screen keeps working when the host gets a new IP. The web remote (`_http._tcp`) and the Bonjour remote are announced on it, IPv4 only.

- When another device already answers to the primary name, the host takes `ahh-2.local` (then `-3` …) and says so at start.
- Change names with `server.local_hostname` / `server.local_hostname_aliases` (`local_hostname = ""` turns them off).
- For a bare name through the router's DNS (e.g. `ahh.fritz.box`), give the machine that hostname — on a Raspberry Pi `sudo hostnamectl set-hostname ahh`.

### Prebuilt packages (ready to start)

GitHub Actions builds one archive **per platform** (native audio on Mac/Linux/Windows) and attaches them to [Releases](https://github.com/petergerov/audio-harbor-headless/releases). A release holds the platforms ticked when it was built — all but Windows by default, so the `.zip` is only there when Windows was ticked:

| Asset | Platform |
|---|---|
| `*-darwin-arm64.pkg` | Apple Silicon Mac — **signed installer** |
| `*-darwin-x64.pkg` | Intel Mac — **signed installer** |
| `*-darwin-arm64.tar.gz` | Apple Silicon Mac (portable) |
| `*-darwin-x64.tar.gz` | Intel Mac (portable) |
| `*_arm64.deb` | Raspberry Pi 64-bit / ARM64 — **Debian package + systemd service** |
| `*_amd64.deb` | Linux Intel/AMD — **Debian package + systemd service** |
| `install-linux.sh` | one-line installer for the `.deb` |
| `*-linux-x64.tar.gz` | Linux Intel/AMD (portable) |
| `*-linux-arm64.tar.gz` | Raspberry Pi 64-bit / ARM64 (portable) |
| `*-win32-x64.zip` | Windows x64 |

Intel and Apple Silicon Macs both use the native Core Audio path (`backend = "native"`). Prefer the `.pkg` on Mac; for portable installs pick the `.tar.gz` that matches `uname -m` (`arm64` vs `x86_64`).

Prebuilt archives **bundle Node.js 22** under `runtime/` — you do not need a system Node install. `./start.sh` uses the bundled binary so it always matches `harbor_engine.node` (requires Node ≥22.5 for `node:sqlite`). macOS typically needs **11 Big Sur or newer**.

#### Raspberry Pi / Debian / Ubuntu

```bash
curl -fsSL https://github.com/petergerov/audio-harbor-headless/releases/latest/download/install-linux.sh | sudo bash
```

Installs to `/opt/audio-harbor-headless` and runs as systemd service `audioharbor@<user>` (starts at boot; config stays in `~/.audio-harbor-headless`). Needs 64-bit Raspberry Pi OS Bookworm or newer, Debian 12+ or Ubuntu 22.04+ (a 32-bit `armhf` package builds with `release-local.sh --platforms linux-armv7`, but releases do not carry it for now).

Later versions install from the remote: Settings → About → **Software Update** → Install (downloads the release `.deb` for this CPU from GitHub, checks its checksum and restarts the service). A Mac or a portable install sees the new version there and installs it by hand.

On the `.deb`, Settings → Sources → **Drives & Network Shares** sets up a USB drive or an SMB share (an `/etc/fstab` entry under `/mnt/harbor`) and adds its music folder, without a terminal.

Service, USB drives, music on a network share (several hosts, one library), update, removal, portable `.tar.gz`, troubleshooting and building the `.deb`: **[docs/LINUX.md](docs/LINUX.md)**.

Windows: unpack the `.zip` and run `start.cmd` (bundled Node 22, or system Node 22+).

Publish a release (manual only):

1. Push `main` with the commits you want
2. Set macOS signing secrets (once) — see [packaging/macos/README.md](packaging/macos/README.md)
3. GitHub → **Actions** → **Release packages** → **Run workflow**
4. Enter tag (e.g. `v1.2.12`), tick the platforms (all but Windows by default) — optional: draft / skip notarization

The macOS jobs import **Developer ID** certificates from secrets, sign binaries, build a `.pkg`, and notarize when App Store Connect / Apple ID secrets are present.

Or the whole release from an Apple Silicon Mac, without GitHub Actions — builds the packages, creates the release `v<package.json version>` at the pushed HEAD and uploads them:

```bash
./release-local.sh                                   # linux-arm64 (Docker) + darwin-arm64 (signed .pkg)
./release-local.sh --platforms linux-arm64,linux-x64,darwin-arm64   # + Intel Linux (Docker, emulated: slow)
./release-local.sh --dry-run                         # build and check only → dist/release/<tag>/
./release-local.sh --draft | --replace | --require-notary
```

It needs `gh` signed in, Docker for Linux, the Developer ID certificates in the keychain for macOS, and notarizes when `HARBOR_NOTARY_PROFILE` (a `notarytool` keychain profile) or the `APPLE_*` variables are set. It builds from a clean snapshot of HEAD with Node 22, so uncommitted changes are not packaged and the working tree stays untouched. Intel Macs and Windows still come from the workflow. Details: `./release-local.sh --help`.

Or package by hand:

```bash
npm run package:prebuilt                 # → dist/packages/*-<platform>.tar.gz
npm run package:macos                    # signed .pkg (Developer ID; Apple Silicon/Intel host)
npm run package:deb                      # .deb (Linux host with dpkg-deb)
./create-package.sh                      # source-only (compile on device via install.sh)
```

macOS `.pkg` installs to `/usr/local/audio-harbor-headless`, adds `audioharbor` on `PATH`, and installs the **Audio Harbor** menu bar app in `/Applications`:

- Menu bar: start / stop the server, QR code for the iPhone (and the pairing PIN when the code is on), open the remote or Settings, config file, log.
- Toggles in the menu: *Start Server When App Opens* and *Open at Login* (macOS 13+).
- Server output goes to `~/.audio-harbor-headless/harbor.log`. Quitting the app stops a server it started.
- Terminal: start with `audioharbor`, stop with Ctrl+C or `audioharbor stop` (also `pair`, `rescan`).

### Web remote (Deck · Catalogue · Settings)

The Vite remote looks like Audio Harbor: on a desktop like the Mac app, on a phone like the iPhone remote. Deck (Turntable or Reel-to-Reel stage, aluminium transport, the path badge between the times), Catalogue (Directories · Albums · Artists · Playlists), Recordings when recording is switched on, and Settings.

- **Phone:** the Deck fits above the floating tab bar without scrolling; Up Next is a sheet; a mini player shows when you leave the Deck; a long press on a row opens its actions.
- **Desktop:** sidebar (Catalogue · Recordings · Deck · Settings, playlists and labels, a Live / Standby lamp), serif screen titles and a compact player at the top right; on Deck a numbered queue rail on the right.
- **Search:** finds what the tab lists, by name first — artists in Artists, albums in Albums (by title, then by artist), playlists in Playlists, folders then files in Directories — and after them the ones with a matching song. An opened hit shows only the matching songs; the query stays when you switch tabs. Accents do not matter.
- **Catalogue:** under the search a path bar — Up, Home, every folder on the way to tap straight back to, and Play. Albums show the artist in amber and an amber play key (desktop); a song shows a speaker in front of its title while it plays and its format quietly at the end.
- **Settings:** long explanations sit behind an ⓘ at their section's title.

Details: [web/README.md](web/README.md).

Settings has five panes:

- **Sources** — music folders (add, remove, Update Library / Rescan with progress); on the Linux package also USB drives and SMB shares.
- **Output** — device, mode, network stream and DSD for network players, DSD as PCM gain, and the current path.
- **Rack** — the plugin rack: add, order, switch and remove plugins, their knobs, and the A/B bypass (see [Plugin rack](#plugin-rack)).
- **Sharing** — the DLNA music server.
- **About** — the host's CPU, memory and disk space, **Require Pairing Code** (off: no code on this network) and, with it on, the PIN for another device, the version and **Software Update**.

### Playlists & labels

Same idea as Audio Harbor: playlists and labels are sets of catalogue paths.

- Web remote: Catalogue → **Playlists**; labels open as a drill-in. **···** on album, artist, folder, or track → add to playlist or label (albums/artists/folders expand to their tracks).
- **Several songs at once:** Catalogue → **Select** (beside the search) ticks songs instead of playing them, across folders, albums, artists and searches; **Select All** ticks the songs on screen. **Add to Playlist** files them all — a ✓ marks a playlist that already holds every one — or into a new one. On a desktop, ⌘- / Ctrl-click ticks a song without Select, ⇧-click the songs between.
- **Order by drag:** **Reorder** on the Playlists list and in an open playlist's path bar shows ≡ handles (drag, or ↑ ↓ on a focused handle). New playlists go to the top, as on the Mac. While a playlist plays unshuffled, the Deck's queue has **Reorder** too: a move goes into the queue and the playlist, the song plays on; reordering the playlist elsewhere moves the playing queue along.
- **Take songs out (as the Mac app 1.1.8):** in an open playlist, **Select** → **Remove** takes the ticked songs out; in an open label, **Select** → **Remove Label** takes it off them. **···** / right click on a song → **Remove from Playlist** / **Remove Label**, for every ticked song when that one is ticked. No question asked: a notice with **Undo** puts the songs back in their places. The files stay where they are. **Select** → **Labels** puts a label on every ticked song, or takes it off (✓ all of them carry it, – some do).
- **Export All…** (Playlists list) writes every playlist as `<name>.m3u8` into a folder on the host: absolute host paths, songs on a drive that is offline kept, empty playlists left out, a second one of the same name gets " 2", files of the same name are replaced.
- API: `GET/POST /api/v1/playlists`, `POST /api/v1/playlists/:id/items` (`paths` for several), `PUT /api/v1/playlists/order` (`{ids}`), `PUT /api/v1/playlists/:id/order` (`{paths}`), `DELETE /api/v1/playlists/:id/items` (answers `removed` and `snapshot`), `POST /api/v1/playlists/:id/restore` (`{snapshot, removed}`, the undo), `POST /api/v1/playlists/choices` (`{paths}`; the playlists, and every label with `coverage` none / some / all), `POST /api/v1/playlists/export` (`{folder}`), `PUT /api/v1/queue/order` (`{paths}`, not while shuffled), `POST /api/v1/labels/items`, `POST /api/v1/labels/remove-items` (answers the `removed` paths), `POST /api/v1/play` with `playlistId` or `label`. A reorder puts the listed entries into the slots they held, so offline songs and playlists not listed stay put; a stale list is ignored.
- Bonjour (protocol 6, as the Mac app 1.1.8): browse `playlists` / `labels`, `playSelection.playlist` / `.label`, `trackOptions` / `editTrack`, and for the iOS app's Select and Reorder `playlistChoices` / `editTracks` and `reorderPlaylists` / `reorderPlaylistTracks`. From protocol 6 `playlistChoices` also lists the labels with none / some / all of the songs, so the iOS app shows **Labels** in its selection bar; its **Remove** in a playlist is `editTracks(removeFromPlaylist)`.

### Output modes

- **Shared** — system mixer path on the OS stack
- **Exclusive** — Core Audio hog / ALSA `hw:` / WASAPI Exclusive
- **DoP** — native DoP into a DSD DAC (DSD→PCM with a badge when the path cannot do DoP)

The Deck badge (also the bottom player and Settings → Output → Path) shows what the DAC gets — the rate and bits the device runs at, then the path:

| Badge | Means |
|---|---|
| `96 kHz / 24-bit · Exclusive` | the file's rate, bit-perfect |
| `44.1 → 48 kHz / 24-bit · Shared` | the system resamples to the rate the device is set to (Audio MIDI Setup on a Mac); Exclusive avoids that |
| `DSD→PCM 88.2 kHz / 24-bit · Exclusive` | DSD as PCM |
| `DoP DSD64` | DoP into the DAC |
| `… · Shared (no external DAC)` | Exclusive / DoP asked for, but the device is not an external DAC |
| `… · FX` / `… · FX bypassed` | the [plugin rack](#plugin-rack) shapes the sound / holds plugins but passes the sound on (A/B) |

macOS reads the device's rate and physical format; Linux the `hw:` format (significant bits, e.g. 24 in a 32-bit sample), or in Shared what the card runs at behind `plughw` (`/proc/asound/card*/pcm*p/sub*/hw_params`, the sample width). Windows shows the path only.

### Plugin rack

Inserts on the local output, steered from the remote — the plugins you already own: EQ, headphone or room correction, a limiter.

- **Included** on Linux (`.deb`, `.tar.gz`, `install.sh`) and Apple Silicon Macs (`.pkg`, `.tar.gz`; LSP's x86 SIMD code does not build for Intel Macs): [LSP Plugins](https://lsp-plug.in), free (LGPL), built without their UI — one CLAP file (8–11 MB) that needs only `libsndfile` on Linux (instead of ~240 MB of desktop libraries from the distribution packages) and only system frameworks on macOS. **Settings → Rack → Add Plugin** lists five first, by their job:

  | Job | Plugin |
  |---|---|
  | Graphic EQ | LSP Graphic Equalizer x16 Stereo |
  | Parametric EQ | LSP Parametric Equalizer x16 Stereo |
  | Mastering Compressor | LSP Multiband Compressor Stereo x8 |
  | Mastering Limiter | LSP Limiter Stereo (true peak, oversampling) |
  | Loudness Compensation | LSP Loudness Compensator Stereo — equal-loudness curves, so quiet listening keeps its bass and treble |

  The other ~110 LSP stereo effects (crossovers, clippers, dynamics, …) follow under *LSP*.
- **Formats**:

  | Format | Where | Found in |
  |---|---|---|
  | CLAP | macOS, Linux | `~/Library/Audio/Plug-Ins/CLAP`, `/Library/Audio/Plug-Ins/CLAP`; `~/.clap`, `/usr/lib/clap`; `CLAP_PATH` |
  | VST3 | macOS, Linux | `~/Library/Audio/Plug-Ins/VST3`, `/Library/Audio/Plug-Ins/VST3`; `~/.vst3`, `/usr/lib/vst3`, `/usr/local/lib/vst3`; `VST3_PATH` |
  | AU | macOS | every installed effect Audio Unit (AUv2 and AUv3 app extensions) |
  | LV2 | Linux, Pi | where lilv looks (`/usr/lib/lv2`, `~/.lv2`, `LV2_PATH`), e.g. `sudo apt install x42-plugins` |

  Stereo effects only (2 in, 2 out). A plugin installed in several formats is listed once, in the first of CLAP, VST3, AU, LV2 (*also AU, VST3* below it). The first scan opens every plugin once, each in its own harbor-fx, six at a time — about two minutes for 1,000 plugins; later scans open only new or updated ones (`~/.audio-harbor-headless/plugins.json`). A plugin built only for Intel Macs, one that crashes, or one that waits for a licence window (no answer in 20 s) is left out. Windows comes later.
- **Remote**: the fader button on the Deck (amber while plugins shape the sound) opens the rack — the path, one key that takes the whole rack out and back in for an **A/B** without a gap, the presets, each plugin's power key and up to six pinned knobs as rotary knobs. **Settings → Rack** adds plugins from the ones installed on the host, orders and removes them, and keeps the **presets** (*Headphones*, *Speakers* — the whole rack under a name: Save as New, Save when *Edited*, Rename, Delete). On a host with a screen — a Mac with someone logged in, a Linux desktop (X11) — a plugin's own editor opens in a window there (*Open the Plugin Window* in its sheet): CLAP, VST3, AU and LV2 X11 UIs. What is turned there reaches the remote within a moment. A host without a screen (a Pi as a service) has no editors.
- **A plugin's sheet** (*Open*): the five shipped plugins have their own **panel** — the graphic EQ as faders, the parametric EQ as a curve with points to drag (frequency sideways, gain up and down), the compressor with a tab per band, the limiter with its knobs, and a live **meter** (in, out, gain change) for the dynamics. **All** shows every parameter with the control its kind wants: switches, choices with the plugin's names, sliders on the right scale (log for Hz, a detent at the default) with − / +, a value to tap and type ("-3.5 dB", "1.2 kHz"), double tap for the default; display-only parameters hidden, bands grouped, unused bands behind *+ Band*. Above both: **A/B** (before ↔ now since the sheet opened), **Undo**, **Reset** to the plugin's defaults, and the plugin's own **Presets** — grouped, searchable when there are many, one step to undo: factory presets and preset files of AU and VST3 plugins (`.aupreset`, `.vstpreset` in `~/Library/Audio/Presets`), CLAP presets the plugin indexes (Pro-Q 4: 166), LV2 presets, and LSP's own (parametric EQ: *Rock*, *Pop*, *Kick* …; compressor: 36 mastering, bass and guitar presets). While a knob moves, the rack renders with a short lead, so the change is heard within a moment.
- **Sound**: with plugins the DAC stays exclusive at the file's rate (`… · Exclusive · FX`); the plugins change the sound, so it is not bit-perfect. DSD plays as PCM while the rack holds plugins (from the next track). **An empty rack is bit-perfect and plays DoP**, as before. **Network players** get the music through the plugins too, as 24-bit WAV at the file's rate (`PCM 44.1 kHz / 24-bit · Network · FX`; DSD as PCM); a change is heard once the player has played what it already fetched, which can be the rest of the track. An empty rack sends the file as before.
- **Safe**: plugins run in **harbor-fx**, a process of their own. A plugin that crashes does not stop the music — it plays on dry and the rack comes back by itself; three crashes in half a minute stop the rack until you change it. Changes are heard after about 0.2 s (the rack renders ahead, so a slow plugin causes no dropouts); latency is compensated.
- **iOS app** (Bonjour protocol 4 and later, as with the Mac app): the rack's path, each plugin's power key, the whole rack in and out, and the rack presets. Editing stays with the web remote.
- **Kept** in `~/.audio-harbor-headless/rack.json`: the plugins, their order, switches, pinned knobs, every setting and the presets.
- **API**: `GET /api/v1/rack`, `PUT /api/v1/rack/bypass`, `GET /api/v1/rack/plugins[?rescan=1]`, `POST /api/v1/rack/inserts`, `DELETE /api/v1/rack/inserts/:id`, `POST …/:id/move`, `PUT …/:id/bypass`, `GET …/:id/params`, `PUT …/:id/params/:param`, `PUT …/:id/pinned`, `GET/PUT …/:id/state`, `POST …/:id/reset`, `GET …/:id/presets`, `POST …/:id/presets/load` (`{preset}`), `POST …/:id/editor/open`, `POST …/:id/editor/close`, `GET /api/v1/rack/meters`, presets under `/api/v1/rack/presets` (`POST` save, `POST …/:id/load`, `PUT …/:id/save`, `PUT …/:id` rename, `DELETE`); the WebSocket pushes `rack`.

### Recording (S/PDIF in)

Records the digital input **bit-perfect, in the format the source sends** — on Linux with an S/PDIF input such as the **HiFiBerry Digi+ I/O** on a Raspberry Pi (`dtoverlay=hifiberry-digi`), and on **macOS** from an audio interface with a digital input (Core Audio). Plan and background: [pi-recording.md](pi-recording.md).

- **Mac**: the interface's stereo inputs are listed (interfaces before built-in devices). Harbor sets the device to the chosen rate, checks it, and stops the read if another app changes it (it is set back; counted as lost). No hog mode, so other apps can keep playing through the interface. Set the interface's **clock source to S/PDIF / external** (vendor panel or Audio MIDI Setup), or it runs on its own clock and the input is resampled or slips. macOS asks once whether Audio Harbor may use audio inputs (Privacy → Microphone); without it inputs deliver silence — the remote says so. Tested bit-exact through a virtual cable (Harbor's player → VB-Cable → recorder).

- **Settings → Record**: turn Recording on, pick the input, the **rate the source sends** (the input cannot tell it; nothing resamples, a wrong rate fails) and where takes go (**Save To** — walk the host's folders, e.g. a USB drive; default: `Recordings` in the first library folder). Input, rate and folder are fixed while a take runs.
- **Recordings** (in the menu below Catalogue once Recording is on; the entry glows red while a take runs): Record / Stop, and while it runs time, meters, what comes in (`44.1 kHz · 16 bit`, `DSD64 via DoP`, `Dolby / DTS bitstream`, `No signal`) and whether samples were lost. Below, the takes folder as a small file manager: open folders, play takes, **New Folder**, and per row (`···` or right click) **Rename**, **Move to…**, **Delete**. Move by dragging too: a long press (touch) or a mouse drag onto a folder or onto the path above the list. Renaming a take's folder sets ALBUM in its FLACs, renaming a track sets TITLE (the recorder's FLACs carry 4 KB padding, so this is written in place); labels and playlist entries follow a rename or move. Kept raw takes (`keep_raw`) are listed there to delete.
- **Files**: FLAC at the bit depth really used (a CD source → 16-bit, else 24-bit), **DSD sent as DoP → native DSF**, Dolby / DTS → raw IEC 61937 (`.spdif`, not played by the library). A new file wherever the content changes; optionally at silence (`split = "silence"`). Into `<folder>/<date time> (<format>)/Track NN.flac`, tagged, and the library picks them up. The FLAC encoder is Harbor's own (no libFLAC); its MD5 lets `flac -t` prove every sample.
- **Safe**: the input goes to a raw 32-bit WAV first (8 s buffer to the disk, header updated every 5 s); a take cut off by a crash or power cut is finished at the next start (a kept raw take is renamed `.kept.wav` once written, so it is not written twice). Stops by itself with the disk nearly full; won't start with less than 2 GB free.
- **Config** `[recording]`: `enabled`, `device`, `rate`, `folder`, `split`, `silence_db`, `silence_seconds`, `keep_raw`.
- **API**: `GET /api/v1/recording` (state, live meters, last take), `GET /api/v1/recording/inputs`, `POST /api/v1/recording/start` (`{device?, rate?, split?}`), `POST /api/v1/recording/stop` (`{discard?}`), `PUT /api/v1/recording/settings`. Files, paths relative to the takes folder: `GET /api/v1/recording/files?path=`, `GET /api/v1/recording/folders`, `POST /api/v1/recording/files/folder` (`{path, name}`), `…/rename` (`{path, name}`), `…/move` (`{paths, to}`), `…/delete` (`{paths}`). The push channel sends `recording` (on / off, state) and `recordingFiles` (something changed).
- **Test** without the HAT: `HARBOR_RECORD_TEST_INPUT=/path/file.wav` offers that WAV as a live input; `npm run test:record -w @harbor/engine` checks FLAC, DSF and bitstream output sample by sample.

### Network players (UPnP / DLNA)

A UPnP / DLNA renderer on the home network — a streamer, an amp such as a Devialet Expert, some TVs and soundbars — is an output like a DAC. The host stays the player with library and queue; the renderer pulls the audio over HTTP. Same behaviour as [Audio Harbor](https://github.com/petergerov/audio-harbor/blob/main/docs/UPNP.md).

- **Pick it** under Settings → Output → Device (listed under *Network Players*, marked `(Network player)`), or `PUT /api/v1/output` with `{ "deviceUid": "upnp:uuid:…" }`. The host searches all the time (SSDP M-SEARCH every 30 s, NOTIFY alive / byebye); a new player shows up within seconds. The pick is stored by UDN and comes back after the player's power cycle; while it is off, its name stays in the list.
- **What is sent:**

  | File | Goes to the player as |
  |---|---|
  | FLAC, WAV, AIFF, ALAC / AAC (M4A), MP3 the player lists (`GetProtocolInfo`) | the file itself, untouched |
  | a format the player does not list | WAV at the file's rate (16-bit sources stay 16-bit, else 24-bit) |
  | DSF, DFF, SACD ISO (also DST) | by the player's **DSD** setting, below |

  WAV is made on the fly with a computed `Content-Length`, so `Range` requests map to frames and seeking works.
- **Shown on the Deck** (and in the bottom player, and as Path under Settings → Output): what goes to the player and at what resolution:

  | Badge | Means |
  |---|---|
  | `FLAC 44.1 kHz / 24-bit · Network` | the file untouched (`MP3 44.1 kHz · Network` for lossy files, which have no bit depth) |
  | `PCM 48 kHz / 24-bit · Network` | a format the player does not list, as WAV |
  | `DSD64 · Network` | the DSD file untouched |
  | `DSD→PCM 88.2 kHz / 24-bit · Network` | DSD as PCM |
  | `Wi‑Fi PCM 44.1 kHz / 16-bit · Network` | DSD on **Wi‑Fi** stream |
  | `DoP DSD64 · Network` | DoP; the WAV runs at DSD rate / 16 (DSD64 → 176.4 kHz / 24-bit) |

- **Network stream** (`output.network_stream`, shown under Output once a network player is picked): `full` sends the best the player takes; `wifi` turns only DSD / SACD into 44.1 kHz / 16-bit PCM (about 1.4 instead of 4.2 Mbit/s), whatever DSD is set to. Use it when DSD drops out over Wi‑Fi.
- **DSD** (Settings → Output → DSD for a network player, stored per player in `network.dsd_modes`):

  | DSD | DSF, DFF and SACD go to the player as |
  |---|---|
  | **Auto** (default) | the DSD file untouched (`audio/x-dsf`, `audio/x-dff`; an SACD track as its extracted DFF) when the player lists DSD in `GetProtocolInfo`; else PCM |
  | **PCM** | PCM WAV, ~88.2 kHz / 24-bit, with `dsd_pcm_level` applied |
  | **DoP** | DoP in a 24-bit WAV at DSD rate / 16 (DSD64 → 176.4 kHz, about 8.5 Mbit/s; DSD128 → 352.8 kHz) — the DSD bits untouched, for a DAC behind the player that plays DoP |

  Output shows which DSD types the picked player lists. **DoP works only when the player hands PCM through bit-perfect:** volume at 100 % or fixed, no resampling, no EQ or room correction. Otherwise the DAC gets PCM and plays loud noise — try it with the amp turned down. While DoP is on (with Full), the host leaves the player's volume alone: no `SetVolume`, and the remotes show no volume. The web remote asks before it turns DoP on.
- **Gapless** with `SetNextAVTransportURI` when the player has it; otherwise tracks change with a short gap.
- **Volume** from the web remote and the iPhone remote sets the player's volume (RenderingControl); a knob on the device shows up in the remote. Not with DSD set to DoP (above).
- Exclusive and DoP under Mode are for DACs on this host and are greyed out for a network player (DSD to a network player: see DSD above). Moving between this host and a network player carries the current track over at the same position; changing Network stream or DSD reloads a DSD track at the same position.
- **Player gone** (off, Wi‑Fi drop): playback stops with a message; once it is back, Play loads the track again where it was.
- The host is kept from idle sleep while a player streams (`caffeinate` on macOS, `systemd-inhibit` on Linux).
- **Firewall:** players connect *in* to `network.media_port` (default 49253, any free port when taken). On macOS 15+ allow **Local Network** access for the terminal / Node when asked, or players are not found.

```toml
[output]
device_uid = "upnp:uuid:…"   # a network player
network_stream = "full"      # full | wifi

[network]
media_port = 49253

[network.dsd_modes]          # per player: auto | pcm | dop (missing = auto)
"upnp:uuid:…" = "dop"
```

API: `PUT /api/v1/output` takes `networkStream` and `networkDsd` (stored for the picked player); `GET /api/v1/output/formats?uid=upnp:uuid:…` tells which DSD types a player lists, its volume and its DSD mode.

## Layout

```
host/     TypeScript daemon (API, library, DLNA server, network players, Bonjour)
engine/   C++ + N-API — Mac / Linux / Windows native players
web/      Mobile web remote
```

How the parts fit together — ports, data on disk, the engine, network players, flows: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
