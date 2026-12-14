import fs from 'node:fs/promises';
import packageJson from '../../package.json' with { type: 'json' };
import SemverComparator from '../comparator/semver.ts';
import { RELEASES_API, SHA256SUMS_ASSET } from '../constants.ts';
import { describeError } from '../utils/format.ts';

/** What an update attempt did, so the socket can report it and the daemon can decide to restart. */
export type UpdateResult = { updated: boolean; message: string };

const TARGETS: Record<string, string> = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
  'linux-x64': 'x86_64-unknown-linux-gnu',
};

type Release = { tag_name: string; assets: { name: string; browser_download_url: string }[] };

async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// SHA256SUMS is `<hash>  <name>` per line, as sha256sum writes it.
function expectedDigest(sums: string, asset: string): string | null {
  for (const line of sums.split('\n')) {
    const [hash, name] = line.trim().split(/\s+/);
    if (name === asset) return hash;
  }

  return null;
}

/**
 * Asks launchd to start this service again once this process is gone.
 *
 * KeepAlive is supposed to cover the restart, and mostly does, but macOS kills launchd's first
 * launch of a code signature it has not seen with OS_REASON_CODESIGNING and then drops the service
 * rather than retrying it, leaving the machine with no checker running and nothing that will start
 * one. A kickstart from outside the job brings it back whichever way the launch went, and does
 * nothing when launchd managed the restart itself.
 */
export function scheduleRestart(): void {
  // Set by launchd to the job's label, and only by launchd, so this is also what says the process
  // is a service at all rather than someone running checker in a terminal.
  const label = process.env.XPC_SERVICE_NAME;

  if (process.platform !== 'darwin' || !label || label === '0') return;

  try {
    Bun.spawn(['/bin/sh', '-c', `sleep 5; exec /bin/launchctl kickstart gui/$(/usr/bin/id -u)/${label}`], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    }).unref();
  } catch (error) {
    console.error(`Could not arrange a restart, so checker may need starting by hand: ${describeError(error)}`);
  }
}

/**
 * Runs the new binary once, which has to happen before the daemon exits for its restart.
 *
 * macOS kills launchd's first launch of a code signature it has not seen with OS_REASON_CODESIGNING
 * and drops the service rather than retrying it, so a daemon that exits to be restarted never comes
 * back. An ordinary run takes that first launch somewhere it costs nothing and leaves launchd the
 * second one. It doubles as the only check that what was downloaded runs at all: the checksum says
 * the bytes arrived intact, not that they are a binary this machine can execute.
 */
export async function exercise(path: string): Promise<void> {
  let code: number;
  let stderr: string;

  try {
    const ran = Bun.spawn([path, '--version'], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' });
    [code, stderr] = await Promise.all([ran.exited, new Response(ran.stderr).text()]);
  } catch (error) {
    throw new Error(`The downloaded binary would not run: ${error instanceof Error ? error.message : error}`);
  }

  if (code !== 0) {
    throw new Error(`The downloaded binary would not run: ${stderr.trim()}`);
  }
}

async function fetchAsset(release: Release, name: string): Promise<Uint8Array<ArrayBuffer>> {
  const asset = release.assets.find((candidate) => candidate.name === name);

  if (!asset) {
    throw new Error(`Release ${release.tag_name} has no asset called ${name}`);
  }

  const response = await fetch(asset.browser_download_url);

  if (!response.ok) {
    throw new Error(`Failed to download ${name}: ${response.statusText}`);
  }

  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Replaces the running binary with the newest release for this platform, leaving the previous one
 * beside it. Returns without touching anything when the release is not newer.
 *
 * The swap is a rename rather than a write, so the running process keeps the binary it started
 * from and stays intact until it exits.
 */
export default async function selfUpdate(): Promise<UpdateResult> {
  // Run from source, process.execPath is the bun binary, and replacing that is not the ask.
  if (!Bun.main.startsWith('/$bunfs/')) {
    throw new Error('This checker is running from source, so there is no released binary of its own to replace');
  }

  const response = await fetch(RELEASES_API, { headers: { accept: 'application/vnd.github+json' } });

  if (!response.ok) {
    throw new Error(`Failed to check for a release: ${response.statusText}`);
  }

  const release: Release = await response.json();
  const latest = release.tag_name.replace(/^v/, '');
  const current = packageJson.version;

  if (!new SemverComparator().updated(current, latest)) {
    return { updated: false, message: `Already on the newest release (v${current})` };
  }

  const target = TARGETS[`${process.platform}-${process.arch}`];

  if (!target) {
    throw new Error(`There is no release built for ${process.platform}-${process.arch}`);
  }

  const asset = `checker-${target}`;
  const sums = new TextDecoder().decode(await fetchAsset(release, SHA256SUMS_ASSET));
  const expected = expectedDigest(sums, asset);

  if (!expected) {
    throw new Error(`${SHA256SUMS_ASSET} does not cover ${asset}`);
  }

  const binary = await fetchAsset(release, asset);
  const actual = await digest(binary);

  if (actual !== expected) {
    throw new Error(`${asset} does not match its checksum, refusing to install it`);
  }

  // Staged beside the binary so the rename stays on one filesystem, which is what makes it atomic.
  const path = process.execPath;
  const staged = `${path}.staged`;

  await fs.writeFile(staged, binary, { mode: 0o755 });

  try {
    await fs.copyFile(path, `${path}.previous`);
    await fs.rename(staged, path);
  } catch (error) {
    await fs.rm(staged, { force: true }).catch(() => {});
    throw error;
  }

  // A binary that will not start is worse than no update, since the daemon exits expecting one.
  // Putting the old one back leaves something that runs, and the next check tries the update again.
  try {
    await exercise(path);
  } catch (error) {
    await fs.rename(`${path}.previous`, path).catch(() => {});
    throw error;
  }

  return { updated: true, message: `Updated v${current} to v${latest}` };
}
