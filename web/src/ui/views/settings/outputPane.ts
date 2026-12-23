import type { SettingsApi } from '../../../api/settingsApi';
import type { DsdPcmLevel, NetworkDsd, NetworkPlayerFormats, NetworkStream, OutputChange, OutputStatus } from '../../../api/types';
import { errorMessage } from '../../../core/errors';
import { escapeAttr, escapeHtml, required } from '../../../core/html';
import { openConfirmDialog, showToast } from '../../overlay';
import type { Pane } from '../settingsView';

/** Players come and go: the list refreshes this often while the pane is open. */
const REFRESH_MS = 4000;

const isNetworkUid = (uid: string | null | undefined) => Boolean(uid?.startsWith('upnp:'));

/** How a network player reads in the device list. */
const networkPlayer = (name: string) => `${name} (Network player)`;

/** Local devices, then network players; a pick that is gone right now stays listed. */
function deviceOptions(output: OutputStatus, value: string): string {
  const option = (uid: string, label: string) =>
    `<option value="${escapeAttr(uid)}" ${uid === value ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  const local = output.devices.filter((d) => d.kind === 'local');
  const network = output.devices.filter((d) => d.kind === 'network');
  let html = option('', 'System Default');
  if (local.length) {
    html += `<optgroup label="This Host">${local
      .map((d) => option(d.uid, `${d.name}${d.isExternal ? ' · DAC' : ''}`))
      .join('')}</optgroup>`;
  }
  if (network.length) {
    html += `<optgroup label="Network Players">${network
      .map((d) => option(d.uid, networkPlayer(d.name)))
      .join('')}</optgroup>`;
  }
  if (value && !output.devices.some((d) => d.uid === value)) {
    const name = value === output.selectedUid ? (output.selectedName ?? 'Unknown device') : value;
    html += option(
      value,
      isNetworkUid(value) ? `${networkPlayer(name)} · not on the network` : `${name} · not connected`
    );
  }
  return html;
}

/** The choices in the pane that shape what a network player gets. */
interface NetworkChoice {
  stream: NetworkStream;
  dsd: NetworkDsd;
  /** What the picked player lists; undefined until it answered. */
  formats: NetworkPlayerFormats | undefined;
}

const PCM_88 = 'PCM 88.2 kHz / 24-bit';

/** What DSF, DFF and SACD become on the picked network player. */
function dsdNote({ stream, dsd, formats }: NetworkChoice): string {
  if (stream === 'wifi') {
    return 'Wi‑Fi: DSF, DFF and SACD play as PCM 44.1 kHz / 16-bit (about 1.4 Mbit/s), whatever DSD is set to.';
  }
  if (dsd === 'pcm') return `DSF, DFF and SACD play as ${PCM_88}.`;
  if (dsd === 'dop') {
    const volume =
      formats?.volume != null && formats.volume < 0.995
        ? ` The player's volume is at ${Math.round(formats.volume * 100)}\u00a0% now.`
        : '';
    return (
      'DoP packs DSD bit-perfect into 24-bit PCM (DSD64 → 176.4 kHz, about 8.5 Mbit/s). Only for a player ' +
      'that hands PCM untouched to a DAC that plays DoP: volume at 100\u00a0% or fixed, no resampling, no EQ. ' +
      'Otherwise it plays as loud noise — try it with the amp turned down. In DoP mode the remote leaves ' +
      `the player's volume alone.${volume}`
    );
  }
  if (!formats?.online || !formats.listed) {
    return `Auto sends DSF, DFF and SACD untouched when the player lists DSD, else as ${PCM_88}.`;
  }
  const native = formats.nativeDsd;
  if (!native.length) return `This player does not list DSD: DSF, DFF and SACD play as ${PCM_88}.`;
  const lists = `This player lists DSD (${formats.dsd.join(', ')})`;
  if (native.length === 2) return `${lists}: DSF, DFF and SACD go to it untouched.`;
  return native[0] === 'dsf'
    ? `${lists}: DSF goes to it untouched; DFF and SACD play as ${PCM_88}.`
    : `${lists}: DFF and SACD go to it untouched; DSF plays as ${PCM_88}.`;
}

/**
 * What to know about a network pick: `warnings` (offline, discovery trouble) stay on the page;
 * `explain` (what gets sent) sits behind the section's info button.
 */
function outputNote(
  output: OutputStatus,
  deviceUid: string,
  choice: NetworkChoice
): { warnings: string; explain: string } {
  if (!isNetworkUid(deviceUid)) return { warnings: '', explain: '' };
  const warnings: string[] = [];
  if (deviceUid === output.selectedUid && !output.selectedAvailable) {
    warnings.push(
      `${output.selectedName ?? 'This player'} is not on the network right now — it comes back by itself when it is on.`
    );
  }
  if (output.discoveryError) warnings.push(`Searching for network players failed: ${output.discoveryError}.`);
  const explain = [
    'The player gets the file untouched when it takes the format, else WAV. Exclusive and DoP under Mode are for DACs on this host.',
    dsdNote(choice),
  ];
  const html = (lines: string[]) => lines.map((n) => escapeHtml(n)).join('<br><br>');
  return { warnings: html(warnings), explain: html(explain) };
}

/** A fixed choice in a select. */
const choice = (value: string, label: string, current: string) =>
  `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`;

/** Effective mode and the path the current track takes. */
function statusCells(output: OutputStatus): string {
  const effective = output.selectedKind === 'network' ? 'Network' : output.effectiveMode;
  return `
    <div class="cell"><span>Effective</span><span class="value">${escapeHtml(effective)}</span></div>
    ${
      output.conversionBadge
        ? `<div class="cell"><span>Path</span><span class="value">${escapeHtml(output.conversionBadge)}</span></div>`
        : ''
    }`;
}

/** The output as last seen: the pane shows it at once when opened again. */
let lastOutput: OutputStatus | null = null;

/** Device, mode, network stream and DSD; status. Every choice applies at once. */
export class OutputPane implements Pane {
  private refresh: number | undefined;

  constructor(private readonly settings: SettingsApi) {}

  async render(root: HTMLElement): Promise<void> {
    this.dispose();
    // Asks the host to search for network players now; new ones show up within seconds (the
    // refresh below). Seen before: that shows at once, the search runs behind it.
    const discovering = this.settings.discoverOutput().then((found) => (lastOutput = found));
    if (lastOutput) discovering.catch(() => undefined);
    let output = lastOutput ?? (await discovering);

    root.innerHTML = `
      <p class="group-label">Playback Destination</p>
      <div class="group">
        <div class="cell">
          <label for="device">Device</label>
          <select id="device">${deviceOptions(output, output.selectedUid ?? '')}</select>
        </div>
        <div class="cell">
          <label for="mode">Mode</label>
          <select id="mode">
            ${choice('shared', 'Shared', output.requestedMode)}
            ${choice('exclusive', 'Exclusive', output.requestedMode)}
            ${choice('dop', 'DoP', output.requestedMode)}
          </select>
        </div>
        <div class="cell" data-stream-cell>
          <label for="stream">Network Stream</label>
          <select id="stream">
            ${choice('full', 'Full', output.networkStream)}
            ${choice('wifi', 'Wi‑Fi', output.networkStream)}
          </select>
        </div>
        <div class="cell" data-dsd-cell>
          <label for="dsd">DSD</label>
          <select id="dsd">
            ${choice('auto', 'Auto', output.networkDsd)}
            ${choice('pcm', 'PCM', output.networkDsd)}
            ${choice('dop', 'DoP', output.networkDsd)}
          </select>
        </div>
      </div>
      <p class="footer-note" data-note></p>
      <p class="footer-note" data-note-explain data-explain></p>
      <p class="group-label">DSD as PCM</p>
      <div class="group">
        <div class="cell">
          <label for="dsdLevel">Gain</label>
          <select id="dsdLevel">
            ${choice('0', '0 dB', String(output.dsdPcmLevel))}
            ${choice('3', '+3 dB', String(output.dsdPcmLevel))}
            ${choice('6', '+6 dB', String(output.dsdPcmLevel))}
          </select>
        </div>
      </div>
      <p class="footer-note">For DSD converted to PCM, here and on network players. +6 dB matches most DACs' DSD level but can clip hot SACD masters. DoP and DSD sent untouched are left alone.</p>
      <p class="group-label">Status</p>
      <div class="group" data-status>${statusCells(output)}</div>
      <p class="footer-note">Exclusive and DoP use the native stack (Core Audio / ALSA / WASAPI).</p>
    `;

    const device = required<HTMLSelectElement>(root, '#device');
    const mode = required<HTMLSelectElement>(root, '#mode');
    const stream = required<HTMLSelectElement>(root, '#stream');
    const dsd = required<HTMLSelectElement>(root, '#dsd');
    const dsdLevel = required<HTMLSelectElement>(root, '#dsdLevel');
    const streamCell = required(root, '[data-stream-cell]');
    const dsdCell = required(root, '[data-dsd-cell]');
    const note = required(root, '[data-note]');
    const noteExplain = required(root, '[data-note-explain]');
    const status = required(root, '[data-status]');

    /** What each network player lists, as it answered. */
    const formats = new Map<string, NetworkPlayerFormats>();
    /** Changes on their way to the host, one after the other. */
    let sending: Promise<void> = Promise.resolve();
    let pending = 0;

    // A network player has no Exclusive / DoP mode; it has the stream and DSD choices instead.
    const reflectPick = () => {
      const toNetwork = isNetworkUid(device.value);
      mode.disabled = toNetwork;
      streamCell.hidden = !toNetwork;
      dsdCell.hidden = !toNetwork;
      // Wi‑Fi makes every DSD track 44.1 kHz PCM.
      dsd.disabled = stream.value === 'wifi';
      const { warnings, explain } = outputNote(output, device.value, {
        stream: stream.value as NetworkStream,
        dsd: dsd.value as NetworkDsd,
        formats: formats.get(device.value),
      });
      note.innerHTML = warnings;
      note.hidden = !warnings;
      noteExplain.innerHTML = explain;
    };

    /** The pane as the host has it; `keepFocused` leaves a list alone that may be open. */
    const showOutput = (keepFocused: boolean) => {
      const free = (select: HTMLSelectElement) => !keepFocused || document.activeElement !== select;
      const uid = output.selectedUid ?? '';
      if (free(device)) {
        device.innerHTML = deviceOptions(output, uid);
        device.value = uid;
      }
      if (free(mode)) mode.value = output.requestedMode;
      if (free(stream)) stream.value = output.networkStream;
      if (free(dsd)) dsd.value = output.networkDsd;
      if (free(dsdLevel)) dsdLevel.value = String(output.dsdPcmLevel);
      status.innerHTML = statusCells(output);
      reflectPick();
    };

    /** Reads the output again, unless a change went out meanwhile: its own read follows. */
    const readOutput = async (keepFocused: boolean) => {
      const answer = await this.settings.output();
      if (pending) return;
      output = answer;
      lastOutput = answer;
      if (root.isConnected) showOutput(keepFocused);
    };

    const loadFormats = async (uid: string) => {
      if (!isNetworkUid(uid)) return;
      let answer: NetworkPlayerFormats;
      try {
        answer = await this.settings.networkFormats(uid);
      } catch {
        return;
      }
      formats.set(uid, answer);
      if (root.isConnected && device.value === uid) reflectPick();
    };

    /** Sends one change; then the pane shows what the host made of it, also when it failed. */
    const send = (change: OutputChange): Promise<void> => {
      pending += 1;
      sending = sending.then(async () => {
        try {
          await this.settings.setOutput(change);
        } catch (err) {
          showToast(errorMessage(err, 'Could not change the output'), { error: true });
        }
        pending -= 1;
        if (!pending) await readOutput(false).catch(() => undefined);
      });
      return sending;
    };

    // A player that changes the samples turns DoP into loud noise: ask before it goes out.
    // Until then (and when the answer is no) the pane keeps showing what is in use.
    const confirmDop = (change: OutputChange) => {
      showOutput(false);
      openConfirmDialog({
        title: 'Use DoP?',
        message:
          'If the player changes the samples — volume below 100\u00a0%, resampling, EQ — DoP plays as loud noise. Turn the amp down before the first DSD track.',
        confirmLabel: 'Use DoP',
        onConfirm: () => send(change),
      });
    };

    device.addEventListener('change', async () => {
      const uid = device.value;
      if (!isNetworkUid(uid)) {
        reflectPick();
        void send({ deviceUid: uid || null });
        return;
      }
      // Each player keeps its own DSD mode: known before the player is used, as it may be DoP.
      pending += 1; // no refresh puts the old device back while the host asks the player
      let answer: NetworkPlayerFormats | undefined;
      try {
        answer = await this.settings.networkFormats(uid);
        formats.set(uid, answer);
      } catch (err) {
        showToast(errorMessage(err, 'Could not change the output'), { error: true });
      }
      pending -= 1;
      if (!root.isConnected || device.value !== uid) return; // left, or another pick since
      if (!answer) {
        showOutput(false);
        return;
      }
      if (answer.dsdMode === 'dop' && stream.value === 'full' && uid !== output.selectedUid) {
        confirmDop({ deviceUid: uid });
        return;
      }
      dsd.value = answer.dsdMode;
      reflectPick();
      void send({ deviceUid: uid });
    });

    mode.addEventListener('change', () => void send({ mode: mode.value }));

    stream.addEventListener('change', () => {
      const change: OutputChange = { networkStream: stream.value as NetworkStream };
      // DoP goes out with Full only (Wi‑Fi makes DSD PCM).
      if (stream.value === 'full' && dsd.value === 'dop') {
        confirmDop(change);
        return;
      }
      reflectPick();
      void send(change);
    });

    dsd.addEventListener('change', () => {
      const uid = device.value;
      const change: OutputChange = { deviceUid: uid, networkDsd: dsd.value as NetworkDsd };
      if (dsd.value === 'dop') {
        confirmDop(change);
        // The note shows the player's volume for DoP.
        void loadFormats(uid);
        return;
      }
      reflectPick();
      void send(change);
    });

    dsdLevel.addEventListener('change', () => void send({ dsdPcmLevel: Number(dsdLevel.value) as DsdPcmLevel }));

    reflectPick();
    void loadFormats(device.value);
    // Shown from memory: what the host has now follows right behind.
    void discovering.then(() => readOutput(true)).catch(() => undefined);

    this.refresh = window.setInterval(() => {
      if (!root.isConnected) {
        this.dispose();
        return;
      }
      if (!pending) void readOutput(true).catch(() => undefined);
    }, REFRESH_MS);
  }

  dispose(): void {
    window.clearInterval(this.refresh);
    this.refresh = undefined;
  }
}
