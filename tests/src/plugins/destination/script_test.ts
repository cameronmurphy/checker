import { expect, test } from 'bun:test';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ScriptDestination from '../../../../src/plugins/destination/script.ts';

type Overrides = Partial<{
  args: string[];
  cwd: string;
  env: Record<string, string>;
  timeout: number;
}>;

function destination(command: string, overrides: Overrides = {}): ScriptDestination {
  const plugin = new ScriptDestination();
  plugin.setConfig({ command, args: [], env: {}, timeout: 900, ...overrides });
  return plugin;
}

// A script that records what it was handed, so the assertions can read it back.
async function recorder(body: string): Promise<{ dir: string; path: string; output: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));
  const path = `${dir}/script.sh`;
  const output = `${dir}/output.txt`;

  await writeFile(path, `#!/bin/sh\n${body.replaceAll('{{output}}', output)}\n`);
  await chmod(path, 0o755);

  return { dir, path, output };
}

test('script destination passes the message on stdin', async () => {
  const { dir, path, output } = await recorder('cat > {{output}}');

  try {
    expect(await destination(path).notify('VirtualBox 7.2.4, was 7.2.2\nsecond line')).toEqual(true);
    expect(await readFile(output, 'utf-8')).toEqual('VirtualBox 7.2.4, was 7.2.2\nsecond line\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination exposes the message and the destination name in the environment', async () => {
  const { dir, path, output } = await recorder('printf "%s|%s" "$CHECKER_MESSAGE" "$CHECKER_DESTINATION" > {{output}}');

  try {
    const plugin = destination(path).setAlias('vbox_upgrade');

    expect(await plugin.notify('an update')).toEqual(true);
    expect(await readFile(output, 'utf-8')).toEqual('an update|vbox_upgrade');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination substitutes {{message}} into the arguments', async () => {
  const { dir, path, output } = await recorder('printf "%s" "$1" > {{output}}');

  try {
    const plugin = destination(path, { args: ['--note={{message}}'] });

    expect(await plugin.notify('an update')).toEqual(true);
    expect(await readFile(output, 'utf-8')).toEqual('--note=an update');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination delivers when the script exits without draining stdin', async () => {
  const { dir, path, output } = await recorder('printf "%s" "$CHECKER_DESTINATION" > {{output}}');

  try {
    // A script reading $CHECKER_MESSAGE never touches the pipe, so a message too big to sit in the
    // buffer leaves the write unfinished when the script exits. That is BrokenPipe, not a failure.
    // The size has a ceiling as well as a floor: over the 64KB pipe buffer, but under the 128KB
    // Linux allows one environment string, since the message is handed over that way too.
    const plugin = destination(path).setAlias('vbox_upgrade');

    expect(await plugin.notify('an update\n'.repeat(9_000))).toEqual(true);
    expect(await readFile(output, 'utf-8')).toEqual('vbox_upgrade');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination passes configured environment variables through', async () => {
  const { dir, path, output } = await recorder('printf "%s" "$UPGRADE_MODE" > {{output}}');

  try {
    const plugin = destination(path, { env: { UPGRADE_MODE: 'headless' } });

    expect(await plugin.notify('an update')).toEqual(true);
    expect(await readFile(output, 'utf-8')).toEqual('headless');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination rejects the update when the script exits non-zero', async () => {
  const { dir, path } = await recorder('echo "could not reach download.virtualbox.org" >&2; exit 3');

  try {
    // False leaves the source's stored value alone, so the next check hands the script the same
    // update again rather than losing the upgrade.
    expect(await destination(path).notify('an update')).toEqual(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination reports a missing command rather than throwing', async () => {
  expect(await destination('/definitely/not/a/command').notify('an update')).toEqual(false);
});

test('script destination kills a script that outruns its timeout', async () => {
  const { dir, path, output } = await recorder('sleep 30; echo finished > {{output}}');

  try {
    expect(await destination(path, { timeout: 1 }).notify('an update')).toEqual(false);

    // Killed, not merely abandoned: the daemon would otherwise accumulate a stuck child per check.
    await stat(output).then(
      () => {
        throw new Error('the script ran to completion');
      },
      () => {},
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('script destination runs the script in the configured directory', async () => {
  const { dir, path, output } = await recorder('pwd > {{output}}');
  const cwd = await mkdtemp(join(tmpdir(), 'checker-test-'));

  try {
    expect(await destination(path, { cwd }).notify('an update')).toEqual(true);
    expect(await readFile(output, 'utf-8')).toContain(await realpath(cwd));
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(cwd, { recursive: true, force: true });
  }
});
