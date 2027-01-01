import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { HarborError } from './errors.js';

const run = promisify(execFile);

/** Root helper from the Linux package; the service may run it through sudo (group harbor-drives). */
const HELPER = '/usr/libexec/audio-harbor-headless/harbor-log';

/** on — kept by us; external — kept by the system's own settings; off — gone after a restart. */
export type HostLogState = 'off' | 'on' | 'external' | 'unsupported';

export interface HostLogStatus {
  state: HostLogState;
}

export class HostLogError extends HarborError {}

/** Whether the system log survives a restart of the host — through the root helper. */
export class HostLog {
  async status(): Promise<HostLogStatus> {
    if (process.platform !== 'linux' || !fs.existsSync(HELPER)) return { state: 'unsupported' };
    try {
      const { stdout } = await run('sudo', ['-n', HELPER], { timeout: 5000 });
      const state = /^state=(off|on|external)$/m.exec(stdout)?.[1] as HostLogState | undefined;
      return { state: state ?? 'unsupported' };
    } catch {
      // Started by hand: no right to run the helper.
      return { state: 'unsupported' };
    }
  }

  async set(on: boolean): Promise<HostLogStatus> {
    if ((await this.status()).state === 'unsupported') {
      throw new HostLogError('Not from here: Harbor does not run as the service');
    }
    try {
      await run('sudo', ['-n', HELPER, on ? 'on' : 'off'], { timeout: 30_000 });
    } catch (err) {
      const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
      throw new HostLogError(stderr.split('\n').pop() || 'Could not change the system log');
    }
    return this.status();
  }
}
