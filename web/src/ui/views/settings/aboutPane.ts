import type { SettingsApi } from '../../../api/settingsApi';
import { reloadRemote } from '../../reloadRemote';
import type { HostLogStatus, PowerStatus, StartSignalStatus, SystemStatus, UpdateStatus } from '../../../api/types';
import { errorMessage } from '../../../core/errors';
import { escapeHtml, required } from '../../../core/html';
import type { Store } from '../../../core/store';
import type { HostSettings } from '../../../services/settingsService';
import type { AppState } from '../../../state/appState';
import { openConfirmDialog, showToast } from '../../overlay';
import type { Pane } from '../settingsView';

/** How often the host's CPU / memory / disks refresh while About is open. */
const SYSTEM_REFRESH_MS = 3000;
/** How often an update in progress is asked about, and when it counts as stuck. */
const UPDATE_POLL_MS = 2000;
const UPDATE_GIVE_UP_MS = 15 * 60 * 1000;
const UPDATE_RUNNING: UpdateStatus['state'][] = ['starting', 'downloading', 'installing'];

function bytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function duration(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

/** A labelled value with a bar for how full it is. */
function meter(label: string, value: string, used: number, sub = ''): string {
  const pct = Math.max(0, Math.min(100, used * 100));
  const level = pct >= 90 ? ' high' : pct >= 75 ? ' warn' : '';
  return `
    <div class="cell meter-cell">
      <div class="row-text">
        <div class="meter-line"><span>${escapeHtml(label)}</span><span class="value">${escapeHtml(value)}</span></div>
        <div class="meter${level}"><span style="width:${pct.toFixed(1)}%"></span></div>
        ${sub ? `<div class="row-sub">${escapeHtml(sub)}</div>` : ''}
      </div>
    </div>`;
}

function systemHtml(s: SystemStatus): string {
  const temp = s.cpu.temperatureC !== null ? ` · ${s.cpu.temperatureC.toFixed(1)} °C` : '';
  const usedMem = s.memory.totalBytes - s.memory.availableBytes;
  const rows = [
    meter('CPU', `${s.cpu.usagePercent.toFixed(0)} %${temp}`, s.cpu.usagePercent / 100, `${s.cpu.cores} cores · ${s.cpu.model} · load ${s.cpu.load1}`),
    meter('Memory', `${bytes(usedMem)} of ${bytes(s.memory.totalBytes)}`, usedMem / s.memory.totalBytes, `Harbor uses ${bytes(s.memory.harborBytes)}`),
    ...s.disks.map((d) =>
      meter(
        d.mount,
        `${bytes(d.freeBytes)} free of ${bytes(d.totalBytes)}`,
        d.totalBytes ? 1 - d.freeBytes / d.totalBytes : 0,
        d.uses.join(', ')
      )
    ),
  ];
  return rows.join('');
}

/**
 * An update in progress, kept when Settings is left: asks the host until it answers with
 * another version, then loads the new remote. `paint` is the About pane while it is open;
 * it gets null while the host restarts.
 */
class UpdateWatch {
  private timer: number | null = null;
  paint: ((s: UpdateStatus | null) => void) | null = null;

  get active(): boolean {
    return this.timer !== null;
  }

  start(api: SettingsApi, from: string): void {
    if (this.timer !== null) return;
    const until = Date.now() + UPDATE_GIVE_UP_MS;
    const tick = async () => {
      let s: UpdateStatus | null = null;
      try {
        s = await api.update();
      } catch {
        /* restarting */
      }
      if (s && s.current !== from) {
        this.timer = null;
        showToast(`Updated to ${s.current}`);
        window.setTimeout(() => void reloadRemote(), 1200);
        return;
      }
      if (s?.state === 'failed' || Date.now() > until) {
        this.timer = null;
        showToast(s?.state === 'failed' ? (s.message ?? 'The update failed') : 'The host did not come back', {
          error: true,
        });
      } else {
        this.timer = window.setTimeout(() => void tick(), UPDATE_POLL_MS);
      }
      this.paint?.(s);
    };
    this.timer = window.setTimeout(() => void tick(), UPDATE_POLL_MS);
  }
}

const updateWatch = new UpdateWatch();

/** The Software Update cells: the update in progress, or what there is to install. */
function updateHtml(s: UpdateStatus, restarting: boolean): string {
  const running = UPDATE_RUNNING.includes(s.state);
  if (restarting || updateWatch.active || running) {
    const target = (s.target ?? s.tag ?? '').replace(/^v/, '');
    // Installed, or the old host about to stop: what comes next is the restart.
    const step = restarting || !running ? 'Restarting Harbor…' : (s.message ?? 'Starting…');
    return `
      <div class="cell">
        <div class="row-text">
          <div class="row-title">Updating to ${escapeHtml(target)}</div>
          <div class="row-sub">${escapeHtml(step)}</div>
        </div>
      </div>`;
  }
  const check = `<button type="button" class="cell cell-action" data-update-check>Check for Updates</button>`;
  if (!s.available || !s.latest) {
    const status = s.latest ? 'Up to date' : 'Not checked';
    return `<div class="cell"><span>Status</span><span class="value">${status}</span></div>${check}`;
  }
  return `
    <div class="cell"><span>Version ${escapeHtml(s.latest)}</span><span class="value">Available</span></div>
    ${s.canInstall ? `<button type="button" class="cell cell-action" data-update-install>Install ${escapeHtml(s.latest)}</button>` : ''}
    ${s.releaseUrl ? `<a class="cell cell-action" href="${escapeHtml(s.releaseUrl)}" target="_blank" rel="noopener">Release Notes</a>` : ''}`;
}

/** One line under the update: why it failed, why not from here, or when it was checked. */
function updateNote(s: UpdateStatus): string {
  const target = s.target?.replace(/^v/, '');
  if (s.state === 'failed' && target && target !== s.current && !updateWatch.active) {
    return `The update to ${target} failed: ${s.message ?? 'no reason given'}`;
  }
  if (s.checkError) return s.checkError;
  if (s.note) return s.note;
  if (!s.checkedAt) return '';
  return `Checked ${new Date(s.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} on GitHub.`;
}

/** Restart, Shut Down, and the power button row where the host is a Raspberry Pi. */
function powerHtml(s: PowerStatus): string {
  if (!s.canPowerOff) return '';
  const b = s.button;
  let button = '';
  if (b?.state === 'on' || b?.state === 'off') {
    button = `
      <label class="cell">
        <span>Power Button on GPIO3</span>
        <input type="checkbox" role="switch" class="switch" data-power-button ${b.state === 'on' ? 'checked' : ''} />
      </label>`;
  } else if (b?.state === 'builtin' || b?.state === 'external') {
    button = `<div class="cell"><span>Power Button</span><span class="value">${b.state === 'builtin' ? 'Built In' : 'On'}</span></div>`;
  } else if (b?.state === 'blocked') {
    button = `<div class="cell"><span>Power Button on GPIO3</span><span class="value">Not Available</span></div>`;
  }
  return `
    ${button}
    <button type="button" class="cell cell-action" data-power-reboot>Restart Host</button>
    <button type="button" class="cell cell-action danger" data-power-off>Shut Down Host</button>`;
}

/** What the power button does, or why there is none; why Power is not offered here. */
function powerNote(s: PowerStatus): string {
  if (!s.canPowerOff) return s.note ?? '';
  const b = s.button;
  const pending = b?.restartPending ? ' Takes effect after the next restart.' : '';
  switch (b?.state) {
    case 'on':
    case 'off':
      return (
        'A push button between GPIO3 (pin 5) and GND (pin 6): pressed while the Pi runs, it shuts down cleanly; ' +
        'pressed when it is off, it starts again.' +
        pending
      );
    case 'builtin':
      return "The Pi's own power button shuts it down cleanly, and starts it again when pressed once more.";
    case 'external':
      return `Set up in config.txt by hand (dtoverlay=gpio-shutdown).${pending}`;
    case 'blocked':
      return `The power button would need GPIO3, but ${b.note ?? 'it is in use'}.${pending}`;
    default:
      return '';
  }
}

/** The switch for keeping the system log, or that the system keeps it by itself. */
function hostLogHtml(s: HostLogStatus): string {
  if (s.state === 'external') {
    return `<div class="cell"><span>Keep Log After Restart</span><span class="value">On</span></div>`;
  }
  return `
    <label class="cell">
      <span>Keep Log After Restart</span>
      <input type="checkbox" role="switch" class="switch" data-log-on ${s.state === 'on' ? 'checked' : ''} />
    </label>`;
}

function hostLogNote(s: HostLogStatus): string {
  return s.state === 'external'
    ? "The system's own settings keep the log on disk."
    : 'Saves the system log of the whole host on its disk or SD card, 200 MB at most, to find out later what went wrong. Off, a restart erases it.';
}

/** The start signal's switch and GPIO picker. */
function startSignalHtml(s: StartSignalStatus): string {
  const options = s.choices
    .map(
      (c) =>
        `<option value="${c.gpio}" ${c.gpio === s.gpio ? 'selected' : ''}>GPIO${c.gpio} · Pin ${c.pin}</option>`
    )
    .join('');
  return `
    <label class="cell">
      <span>Start Signal</span>
      <input type="checkbox" role="switch" class="switch" data-signal-on ${s.enabled ? 'checked' : ''} />
    </label>
    <div class="cell">
      <label for="signal-gpio">Output</label>
      <select id="signal-gpio" data-signal-gpio>${options}</select>
    </div>
    ${s.enabled ? `<div class="cell"><span>Status</span><span class="value">${s.active ? 'High' : 'Low'}</span></div>` : ''}`;
}

function startSignalNote(s: StartSignalStatus): string {
  const what =
    `GPIO${s.gpio} (pin ${s.pin}) goes high (3.3 V) as soon as Harbor has started, and low when it stops — ` +
    'for an amplifier, a relay or an LED. Ground is pin 6, 9 or 14.';
  return s.error && s.enabled ? `${s.error}. ${what}` : what;
}

/** What the host says about itself: app, version, updates, tagline, license — and the PIN for another device. */
export class AboutPane implements Pane {
  private timer: number | null = null;

  constructor(
    private readonly store: Store<AppState>,
    private readonly settings: HostSettings,
    private readonly api: SettingsApi
  ) {}

  async render(root: HTMLElement): Promise<void> {
    // The host pushes its settings over the live channel: those show at once; only without them
    // (not connected yet) the pane asks first.
    if (this.store.get().settings?.about) void this.settings.refresh().catch(() => undefined);
    else await this.settings.refresh().catch(() => undefined);
    const about = this.store.get().settings?.about;
    if (!about) {
      root.innerHTML = `<div class="empty compact"><strong>Not Available</strong>The host did not answer.</div>`;
      return;
    }
    root.innerHTML = `
      <p class="group-label">Host</p>
      <div class="group" data-system><div class="cell"><span class="row-sub">Loading…</span></div></div>
      <p class="footer-note" data-system-note></p>
      <p class="group-label">Connecting</p>
      <div class="group">
        <label class="cell">
          <span>Require Pairing Code</span>
          <input type="checkbox" role="switch" class="switch" data-require-code />
        </label>
      </div>
      <p class="footer-note" data-code-note data-explain></p>
      <div data-pin-section hidden>
        <p class="group-label">Pair Another Device</p>
        <div class="group">
          <div class="cell"><span>PIN</span><span class="value pin-value" data-pin>…</span></div>
          <button type="button" class="cell cell-action" data-new-pin>New PIN</button>
        </div>
        <p class="footer-note">Open this remote on the other phone or tablet and enter the PIN. It changes after each pairing; New PIN makes the current one stop working.</p>
      </div>
      <p class="group-label">About</p>
      <div class="group">
        <div class="cell"><span>App</span><span class="value">${escapeHtml(about.appName)}</span></div>
        <div class="cell"><span>Version</span><span class="value">${escapeHtml(about.versionLabel)}</span></div>
      </div>
      <p class="footer-note">${escapeHtml(about.tagline)}</p>
      <p class="group-label">Software Update</p>
      <div class="group" data-update><div class="cell"><span class="row-sub">Checking…</span></div></div>
      <p class="footer-note" data-update-note hidden></p>
      <div data-power-section hidden>
        <p class="group-label">Power</p>
        <div class="group" data-power></div>
        <p class="footer-note" data-power-note hidden></p>
      </div>
      <div data-log-section hidden>
        <p class="group-label">System Log</p>
        <div class="group" data-log></div>
        <p class="footer-note" data-log-note></p>
      </div>
      <div data-signal-section hidden>
        <p class="group-label">GPIO</p>
        <div class="group" data-signal></div>
        <p class="footer-note" data-signal-note></p>
      </div>
      <p class="group-label">License</p>
      <div class="group">
        <div class="cell"><span>${escapeHtml(about.licenseHeadline)}</span></div>
      </div>
      <p class="footer-note">${escapeHtml(about.licenseDetail)}</p>
    `;
    const system = required(root, '[data-system]');
    const note = required(root, '[data-system-note]');
    const paint = async () => {
      try {
        const s = await this.api.system();
        system.innerHTML = systemHtml(s);
        note.textContent = `${s.hostname} · ${s.platform} · up ${duration(s.uptimeSecs)}, Harbor ${duration(s.harborUptimeSecs)}`;
      } catch {
        system.innerHTML = `<div class="cell"><span class="row-sub">The host did not answer.</span></div>`;
      }
    };
    this.dispose();
    void paint();
    this.timer = window.setInterval(() => void paint(), SYSTEM_REFRESH_MS);

    this.renderUpdate(root);
    this.renderPower(root);
    this.renderHostLog(root);
    this.renderStartSignal(root);

    const pinValue = required(root, '[data-pin]');
    const show = (pin: string) => {
      pinValue.textContent = pin.replace(/(\d{3})(\d{3})/, '$1 $2');
    };
    const loadPin = () =>
      this.api
        .pairingPin()
        .then(show)
        .catch(() => {
          pinValue.textContent = '—';
        });
    this.renderAccess(root, loadPin);
    required(root, '[data-new-pin]').addEventListener('click', async () => {
      try {
        show(await this.api.newPairingPin());
      } catch (err) {
        showToast(errorMessage(err, 'Could not make a new PIN'), { error: true });
      }
    });
  }

  /** Code on or off; the PIN only matters with it on. */
  private renderAccess(root: HTMLElement, loadPin: () => Promise<void>): void {
    const toggle = required<HTMLInputElement>(root, '[data-require-code]');
    const note = required(root, '[data-code-note]');
    const pinSection = required(root, '[data-pin-section]');
    const paint = (on: boolean) => {
      toggle.checked = on;
      pinSection.hidden = !on;
      note.textContent = on
        ? 'A new phone, tablet or the iOS app pairs once with the PIN below.'
        : 'Anyone on this network can open the remote — no code to type. Turn this on to let in only devices that paired with the PIN.';
      if (on) void loadPin();
    };
    const apply = async (on: boolean) => {
      try {
        paint(await this.api.setPairingRequired(on));
      } catch (err) {
        showToast(errorMessage(err, 'Could not change it'), { error: true });
        paint(!on);
      }
    };
    void this.api
      .pairingRequired()
      .then(paint)
      .catch(() => paint(false));
    toggle.addEventListener('change', () => {
      if (!toggle.checked) {
        void apply(false);
        return;
      }
      // Undone until confirmed: turning it on signs the other devices out.
      toggle.checked = false;
      openConfirmDialog({
        title: 'Require a pairing code?',
        message: 'This device stays connected. Every other phone, tablet and the iOS app will need the PIN to connect again.',
        confirmLabel: 'Require Code',
        onConfirm: () => apply(true),
      });
    });
  }

  /** Shut Down and Restart, and on a Raspberry Pi 3/4 the power button on GPIO3. */
  private renderPower(root: HTMLElement): void {
    const section = required(root, '[data-power-section]');
    const group = required(root, '[data-power]');
    const note = required(root, '[data-power-note]');
    const paint = (s: PowerStatus) => {
      section.hidden = !s.canPowerOff && !s.note;
      group.innerHTML = powerHtml(s);
      note.textContent = powerNote(s);
      note.hidden = !note.textContent;
      group.querySelector('[data-power-reboot]')?.addEventListener('click', () =>
        openConfirmDialog({
          title: 'Restart the host?',
          message: 'Playback stops. The remote connects again when the host is back, after about a minute.',
          confirmLabel: 'Restart',
          onConfirm: async () => {
            await this.api.powerAction('reboot');
            showToast('Restarting…');
          },
        })
      );
      group.querySelector('[data-power-off]')?.addEventListener('click', () =>
        openConfirmDialog({
          title: 'Shut down the host?',
          message:
            'Playback stops and the remote loses the host. Unplug the power only once the green LED has stopped blinking. To start it again, plug it back in' +
            (s.button?.state === 'on' || s.button?.state === 'builtin' || s.button?.state === 'external'
              ? ' or press the power button.'
              : '.'),
          confirmLabel: 'Shut Down',
          onConfirm: async () => {
            await this.api.powerAction('poweroff');
            showToast('Shutting down…');
          },
        })
      );
      const toggle = group.querySelector<HTMLInputElement>('[data-power-button]');
      toggle?.addEventListener('change', async () => {
        toggle.disabled = true;
        try {
          paint(await this.api.setPowerButton(toggle.checked));
        } catch (err) {
          showToast(errorMessage(err, 'Could not change it'), { error: true });
          toggle.checked = !toggle.checked;
          toggle.disabled = false;
        }
      });
    };
    void this.api
      .power()
      .then(paint)
      .catch(() => undefined);
  }

  /** Linux package: the system log kept across restarts, off by default. */
  private renderHostLog(root: HTMLElement): void {
    const section = required(root, '[data-log-section]');
    const group = required(root, '[data-log]');
    const note = required(root, '[data-log-note]');
    const paint = (s: HostLogStatus) => {
      section.hidden = s.state === 'unsupported';
      if (section.hidden) return;
      group.innerHTML = hostLogHtml(s);
      note.textContent = hostLogNote(s);
      const toggle = group.querySelector<HTMLInputElement>('[data-log-on]');
      toggle?.addEventListener('change', async () => {
        toggle.disabled = true;
        try {
          paint(await this.api.setHostLog(toggle.checked));
        } catch (err) {
          showToast(errorMessage(err, 'Could not change it'), { error: true });
          paint(s);
        }
      });
    };
    void this.api
      .hostLog()
      .then(paint)
      .catch(() => undefined);
  }

  /** Raspberry Pi: the GPIO that is high while Harbor runs. */
  private renderStartSignal(root: HTMLElement): void {
    const section = required(root, '[data-signal-section]');
    const group = required(root, '[data-signal]');
    const note = required(root, '[data-signal-note]');
    const paint = (s: StartSignalStatus) => {
      section.hidden = !s.supported;
      if (!s.supported) return;
      group.innerHTML = startSignalHtml(s);
      note.textContent = startSignalNote(s);
      const toggle = required<HTMLInputElement>(group, '[data-signal-on]');
      const picker = required<HTMLSelectElement>(group, '[data-signal-gpio]');
      const apply = async (change: { enabled?: boolean; gpio?: number }) => {
        toggle.disabled = picker.disabled = true;
        try {
          const next = await this.api.setStartSignal(change);
          paint(next);
          if (next.enabled && next.error) showToast(next.error, { error: true });
        } catch (err) {
          showToast(errorMessage(err, 'Could not change it'), { error: true });
          paint(s);
        }
      };
      toggle.addEventListener('change', () => void apply({ enabled: toggle.checked }));
      picker.addEventListener('change', () => void apply({ gpio: Number(picker.value) }));
    };
    void this.api
      .startSignal()
      .then(paint)
      .catch(() => undefined);
  }

  private renderUpdate(root: HTMLElement): void {
    const group = required(root, '[data-update]');
    const note = required(root, '[data-update-note]');
    let last: UpdateStatus | null = null;
    const paint = (s: UpdateStatus | null) => {
      const shown = s ?? last;
      if (!shown) return;
      last = shown;
      group.innerHTML = updateHtml(shown, s === null);
      note.textContent = s === null ? '' : updateNote(shown);
      note.hidden = !note.textContent;
      group.querySelector<HTMLButtonElement>('[data-update-check]')?.addEventListener('click', (event) => {
        const button = event.currentTarget as HTMLButtonElement;
        button.disabled = true;
        button.textContent = 'Checking…';
        void load(true);
      });
      group.querySelector('[data-update-install]')?.addEventListener('click', () => install(shown));
    };
    const load = async (check: boolean) => {
      try {
        const s = await this.api.update(check);
        paint(s);
        if (UPDATE_RUNNING.includes(s.state)) updateWatch.start(this.api, s.current);
      } catch (err) {
        group.innerHTML = `<div class="cell"><span class="row-sub">${escapeHtml(errorMessage(err, 'The host did not answer.'))}</span></div>`;
      }
    };
    const install = (s: UpdateStatus) =>
      openConfirmDialog({
        title: `Install ${s.latest}?`,
        message:
          'Harbor downloads it from GitHub, installs it and restarts. Playback stops; the remote reloads when the host is back, after a minute or two.',
        confirmLabel: 'Install and Restart',
        onConfirm: async () => {
          const started = await this.api.installUpdate(s.tag ?? '');
          updateWatch.start(this.api, s.current);
          paint(started);
        },
      });
    updateWatch.paint = paint;
    void load(false);
  }

  dispose(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    updateWatch.paint = null;
  }
}
