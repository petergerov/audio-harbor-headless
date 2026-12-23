# Audio Harbor Headless — Marketing

Internal brief for product page, GitHub, App Store, forums, and release notes.
Public homepage: [index.html](index.html). Technical detail: [ARCHITECTURE.md](ARCHITECTURE.md).

## One-liner

A music player without a screen: one process on Mac, Linux, or Windows plays your library to a local DAC or a UPnP / DLNA network player. Your phone is the remote.

## Elevator (30 s)

Audio Harbor Headless is the quiet host for folders you already own. It runs on a Mac, a Raspberry Pi, or a Windows box — no desktop UI. Exclusive and DoP on native Core Audio, ALSA, and WASAPI. A network amp or streamer is just another output. SACD ISO (including DST) plays locally and over the network. A badge always says which path the audio took. No streaming, no account, no cloud.

## Positioning

| | |
|---|---|
| **Category** | Headless audiophile media host |
| **For** | People with a local high-res library and a DAC or network player |
| **Against** | Silent resampling, subscription cores, and “play to UPnP” bolted on with bridges |
| **Promise** | Hear the file. Know the path. |
| **Proof** | Native Exclusive / DoP, a path badge with the rate and bits that go out, SACD ISO → DSD / DoP / PCM to network players, optional DLNA server |

**Not competing as:** a Roon clone, a streaming aggregator, a smart-home hub, or a DSP suite.

## Audience

### Primary

1. **Local-library audiophiles** — FLAC / DSD / SACD ISO on disk; USB DAC or network amp (Naim, Linn, Devialet, WiiM, …). Want Exclusive / DoP and honesty about conversion.
2. **Roon-curious with UPnP gear** — like the headless-core + phone-remote idea, but their player is DLNA, not RAAT. Today they use bridges and lose metadata or setup time.
3. **Raspberry Pi / always-on hosts** — library on a NAS or attached disk (set up from the phone); phone remote; bit-perfect ALSA when a DAC is on the Pi; updates from Settings.

### Secondary

- Audio Harbor (Mac app) users who want the same rules on a headless machine or a network player.
- foobar2000 / JRiver users who want less UI and a phone-first remote without abandoning UPnP.

### Not for

- People whose library is mostly Spotify / Apple Music.
- Multiroom sync and party zones as the main job.
- Users who want EQ, room correction, or upsampling theatre in the main path.

## Message pillars

1. **No desktop UI — still hear the file**  
   The machine is the host; the phone is the remote. Shared by default; Exclusive / DoP when the DAC is ready.

2. **A network player is an output like a DAC**  
   Same queue, same library. Files untouched when the player lists the type; DSD as DSD, PCM, or DoP per player; gapless when the player can.

3. **Honest path**  
   Path badge always, with the rate and bits that leave the host (`96 kHz / 24-bit · Exclusive`, `FLAC 96 kHz / 24-bit · Network`). No silent resampling on Exclusive. DSD→PCM labelled, never faked into laptop speakers.

4. **Local first, no account**  
   Your folders. SQLite catalogue. Optional DLNA share. Nothing leaves the machine.

5. **Same brand soul as Audio Harbor**  
   Same listening rules as the Mac app — without the SwiftUI shell.

## Competitive frame (short)

Use in “vs” threads and FAQ — not as attack copy on the homepage.

| Product | Overlap | Where Headless differs |
|---|---|---|
| **Roon** | Headless core + phone remote, signal-path honesty | Roon does not do UPnP/DLNA natively; no SACD ISO / DST DFF. Headless plays to UPnP as a first-class output and keeps SACD in-library. |
| **Audirvana Studio (Linux)** | Headless, remote app, UPnP, DSD, SACD ISO | Closed, subscription/license; DSP and streaming front and centre. Headless is local-first, web remote + Bonjour, no account. |
| **JRiver** | DLNA server + control point, DSD/DoPE, SACD | Desktop-first, many knobs. Headless is one quiet process and a phone remote. |
| **Lyrion + UPnP Bridge** | Server-side queue → UPnP players | Bridge setup per device; gapless often needs “flow”. Headless owns the control point and media planner end-to-end. |
| **Music Assistant** | Server queue, DLNA outputs | Smart-home breadth; DLNA capped / no DSD story. Headless is audiophile-narrow: Exclusive, DoP, SACD ISO. |
| **moOde / Volumio** | Pi, web UI, bit-perfect ALSA | They *are* the renderer. Headless *drives* network players and can also be the DLNA server. |
| **Tune Server** | Closest OSS shape (API, DLNA out, web + iOS) | Broader (AirPlay, streaming, multiroom). Headless doubles down on native Exclusive/DoP, badge, SACD ISO→network. |

**Wedge line:** *Roon for people whose amp speaks UPnP — without the subscription, and with SACD ISO still in the library.*

### vs. an all-in-one streamer (Eversolo DMP-A10)

The question in forums: “Why a Pi when I can buy a streamer?” These are different classes of device. The DMP-A10 is streamer, DAC and preamp in one box. Headless is the host and source, and the sound comes from the DAC it feeds. So the fair comparison is **Pi + Headless + a DAC you choose** against the **DMP-A10**. Use this for the FAQ and “vs” threads. It is not homepage copy.

| | **Eversolo DMP-A10** | **Raspberry Pi + Audio Harbor Headless** |
|---|---|---|
| **Price** | about €3,780 / $3,999 | Pi 5, power supply and case about €100–150, plus the DAC |
| **DAC / analogue** | ES9039PRO, OCXO clock, linear power supplies, XLR + RCA, two sub outputs | none built in: any USB DAC (Exclusive, DoP) or DAC HAT, so the analogue stage is your choice |
| **Control** | 6.5″ touchscreen and Eversolo app | web remote at `ahh.local` (PWA, no app, no account) or the Audio Harbor iOS app |
| **Streaming services** | TIDAL Connect, Qobuz, Amazon Music, Roon Ready, AirPlay, Squeeze Connect, Bluetooth | none, on purpose: the library on disk, USB or SMB / NAS |
| **Inputs** | USB-B (DAC), 2× optical, 2× coax, HDMI ARC, analogue | S/PDIF for **recording** (e.g. HiFiBerry Digi+ I/O) |
| **DSP** | 10-band PEQ, FIR filters, loudness, room correction (mic not included) | plugin rack: CLAP, VST3, LV2. LSP graphic and parametric EQ, compressor, limiter and loudness come with it. A/B bypass without a dropout. An empty rack stays bit-perfect |
| **DSD / SACD** | DSD, SACD ISO | DSF, DFF, SACD ISO with DST. DoP to the DAC, or DSD→PCM at its own level, and the badge says which |
| **Network output** | is a renderer itself | drives **any** UPnP / DLNA renderer like a DAC: gapless, DoP over the network, hand playback over without losing the position |
| **Media server** | DLNA / UPnP | DLNA server; one NAS library for every host in the house |
| **Recording** | — | S/PDIF bit-perfect to FLAC, split into tracks, takes managed from the remote |
| **Signal path shown** | sample rate on screen | path badge: rate, bits and path (`Exclusive`, `Shared` with resampling, `Network`, `FX`) |
| **Open / extensible** | closed firmware | source on GitHub, REST API, GPIO start signal for the amp, updates from Settings |

**Where the DMP-A10 wins:** streaming services, Roon and AirPlay in one box; a strong analogue stage and preamp with nothing else to buy; HDMI ARC for the TV; room correction with its own measurement; a screen on the device.

**Where Pi + Headless wins:** a fraction of the price, even with a very good DAC. Real plugins instead of a fixed PEQ. An honest path badge. Any network player in the house as an output. S/PDIF recording. Open, scriptable, updated from the phone.

**They are not either/or.** The DMP-A10 is a UPnP renderer, so Headless can play to it as a network output. The Pi is then the library, rack and remote, and the A10 is the DAC. Do not claim this works until it has been tested on a real A10 (see *Known-good renderer list* in the launch checklist).

**Short answer for threads:** *If you stream TIDAL or Qobuz and want one box with a great analogue stage, buy the A10. If your music is files you own and you already have a good DAC, a Pi with Headless does more with them for a tenth of the price. Or use both.*

Facts about the DMP-A10 come from dealer pages and reviews (What Hi-Fi?, Hi-Fi+, The Absolute Sound, Ecoustics), as of December 2026. Check prices and features again before you publish.

## Differentiation (claim → proof)

| Claim | Proof in product |
|---|---|
| Bit-perfect when the device allows | Native Exclusive (Core Audio hog / ALSA `hw:` / WASAPI Exclusive); rate follows the file |
| Real DSD, not theatre | DoP on local DAC; Auto / PCM / DoP per network player; badge when it becomes PCM |
| SACD without a separate rip step | ISO → catalogue tracks; DST decoded; DFF cache; same path to DAC or UPnP |
| Phone is enough | Web remote at `ahh.local` / `audioharbor-headless.local`; Bonjour for Audio Harbor iOS; PIN pairing |
| Network player = output | SSDP discovery, `upnp:<UDN>`, Range-seekable WAV/DoP, SetNextAVTransportURI gapless |
| No silent surprises | Path badge on every path: rate and bits the DAC or player gets, and the path (`44.1 → 48 kHz / 24-bit · Shared` when the system resamples) |
| An appliance, not a project | `.deb` with systemd service, USB drives and SMB shares from the remote, Software Update in Settings |

## Taglines and headlines

**Primary**

- No desktop UI. Still hear the *file*.
- Your folders. Your files. No cloud required.
- Put the library in harbor.

**Alternates**

- One process. Phone remote. Honest path to the DAC.
- Exclusive when the DAC is ready. Shared for everything else.
- Play to the amp like to a USB DAC.
- Local high-res. No account. No resampling theatre.

**Hero trust line** (product page)

> No streaming · No account · Web remote + Bonjour · Shared by default · Exclusive when the DAC is ready

## Copy bank

### Short description (≤160 chars)

GUI-less audiophile host for Mac, Linux & Windows. Exclusive / DoP, UPnP players, SACD ISO, phone remote. No streaming, no account.

### GitHub About

Headless audiophile media host — native Exclusive/DoP, UPnP outputs, DLNA server, web + Bonjour remote.

### Release blurb template

```
Audio Harbor Headless <version>

Play your local library from a quiet host on Mac, Linux, or Windows.
Steer from Safari or the Audio Harbor iOS app. Outputs: USB DAC
(Shared / Exclusive / DoP) or UPnP / DLNA network players.

Highlights this release:
- …

Prebuilt: darwin-arm64, darwin-x64 (.pkg, .tar.gz), linux-arm64, linux-x64 (.deb, .tar.gz)
Raspberry Pi on 1.0.3 or newer: Settings → About → Software Update
Docs: https://petergerov.github.io/audio-harbor-headless/
```

### Forum opener (Audiophile Style / Reddit / Roon community)

> I built a headless host for people who keep their own FLAC/DSD/SACD library and play to a USB DAC *or* a UPnP amp. Same idea as a core + phone remote — but UPnP is first-class, SACD ISO (DST) stays in the library, and Exclusive/DoP on native stacks come with an honest conversion badge. No streaming, no account. Looking for feedback from anyone running Naim / Linn / Devialet / WiiM-style renderers.

### Objection handlers

| Objection | Answer |
|---|---|
| “Just use Roon.” | If every endpoint is Roon Ready, do. If the amp is UPnP-only, Roon needs a bridge. Headless speaks UPnP natively and keeps SACD ISO. |
| “Audirvana already does Linux headless.” | Yes — with a license and a streaming/DSP product around it. Headless is local-first and open on GitHub. |
| “DLNA is broken / not gapless.” | Many players are. We use SetNextAVTransportURI when the device has it, plan media from GetProtocolInfo, and fall back cleanly with a badge — not a silent resample. |
| “Why no Qobuz/Tidal?” | On purpose. Streaming dilutes the local-first promise. The job is the files on disk. |
| “Is Exclusive safe as default?” | No — Shared is the daily driver. Exclusive/DoP when a dedicated DAC is the point of the machine. |
| “Can I run my plugins / control them from the remote?” | Yes — CLAP and VST3 on Mac and Linux, AU on the Mac, LV2 on Linux and the Pi; the Linux package ships free LSP Plugins (graphic and parametric EQ, mastering compressor and limiter, loudness compensation). They run in their own process, so a crash does not stop the music; the remote shows each plugin's knobs and an A/B key. With plugins the DAC stays exclusive at the file's rate (`Exclusive · FX`), network players get the music through them too, and each plugin's own presets are a tap away; the iOS app switches the rack and its presets. An empty rack stays bit-perfect. |

## Brand voice

- Calm, precise, slightly dry. Prefer short sentences.
- Prefer “host”, “path”, “badge”, “folders you already own” over “ecosystem”, “AI”, “revolutionary”.
- Never claim bit-perfect when the path converts (DSD→PCM, Wi‑Fi downsample). Name the path.
- Same visual soul as Audio Harbor: warm paper, gold accent — see [index.html](index.html). Avoid purple SaaS gradients and dark-mode default marketing.

**Words to use:** host, remote, Exclusive, DoP, badge, local, folders, network player, honest  
**Words to avoid:** unlimited, magical, AI-powered, bit-perfect (without path), Roon-killer

## Channels and assets

| Channel | Asset | CTA |
|---|---|---|
| Product page | [docs/index.html](index.html) | Download release / GitHub |
| GitHub README | root README + Releases | `./start.sh` / pair |
| Audio Harbor (Mac) | Cross-link in docs | “Same rules, headless host” |
| Forums / Reddit | Short opener above | Feedback + renderer reports |
| iOS App Store (remote) | Point at Bonjour host | Pair with PIN |

Screenshots / clips that sell:

1. Terminal: `./start.sh` → `ahh.local` + QR  
2. Phone: album play → Deck + path badge — **done**: the gallery on the product page (`docs/images/web/shots/`, desktop and phone, `FLAC 96 kHz / 24-bit · Network`)  
3. Settings: output list with `(Network player)` and DSD Auto / PCM / DoP  
4. Badge strip: Shared → Exclusive → DoP (same track)

Screenshots come from a real host playing to the silent renderer simulator; keep personal label names, the pairing PIN and the host name out of them.

## Launch checklist

- [ ] Product page matches this brief (hero, pillars, formats, platforms)
- [ ] README “Network players” section linked from any UPnP forum post
- [ ] Release notes use the blurb template
- [ ] One demo clip: play album on USB DAC, switch to UPnP, badge updates, position retained
- [ ] Known-good renderer list (community-sourced) before claiming “works with X”
- [ ] LICENSE decision public if “open source” stays a homepage claim
## Out of scope (for now)

Do not market as included until built:

- Multiroom sync / zone groups  
- Qobuz, Tidal, or other streaming  
- AirPlay / Chromecast outputs  
- Desktop GUI shell  
- Upsampling / EQ / room correction as a selling point
