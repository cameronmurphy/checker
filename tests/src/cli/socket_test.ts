import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listen, NoDaemonError, type Reply, send, socketPath } from '../../../src/cli/socket.ts';

async function withDaemon(
  handle: (command: string) => Promise<Reply>,
  body: (configFile: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));
  const configFile = join(dir, 'config.yml');
  const listener = await listen(configFile, handle);

  try {
    await body(configFile);
  } finally {
    listener?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

test('the socket sits beside the config file, so two configs get two sockets', () => {
  expect(socketPath('/etc/checker/config.yml')).toEqual('/etc/checker/checker.sock');
  expect(socketPath('~/.config/checker/config.yml')).toContain('/.config/checker/checker.sock');
});

test('a config too deeply nested to hold a socket still gets its own', () => {
  const deep = `/${'nested/'.repeat(20)}config.yml`;
  const path = socketPath(deep);

  // Binding fails outright above SUN_LEN, so the fallback has to be short and still per-config.
  expect(path.startsWith('/tmp/checker-')).toEqual(true);
  expect(path.length < 90).toEqual(true);
  expect(path === socketPath(deep)).toEqual(true);
  expect(path === socketPath(`/${'other/'.repeat(20)}config.yml`)).toEqual(false);
});

test('a command reaches the daemon and its reply reaches the caller', async () => {
  await withDaemon(
    (command) => Promise.resolve({ ok: true, message: `handled ${command}` }),
    async (configFile) => {
      expect(await send(configFile, 'self-update')).toEqual({ ok: true, message: 'handled self-update' });
    },
  );
});

test('a handler that throws answers with the failure rather than closing the connection', async () => {
  await withDaemon(
    () => Promise.reject(new Error('the release could not be reached')),
    async (configFile) => {
      const reply = await send(configFile, 'self-update');

      expect(reply.ok).toEqual(false);
      expect(reply.message).toEqual('the release could not be reached');
    },
  );
});

test('talking to a config with no daemon behind it says so, in a way the CLI can act on', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));

  try {
    // Its own type, so `self-update` can tell "nothing to ask" apart from "the daemon said no".
    const sent = send(join(dir, 'config.yml'), 'self-update');
    await expect(sent).rejects.toBeInstanceOf(NoDaemonError);
    await expect(sent).rejects.toThrow('No checker is running');
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

test('a socket left behind by an unclean shutdown is taken over, not refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));
  const configFile = join(dir, 'config.yml');

  // A file at the socket path that nothing is listening on is what a killed daemon leaves.
  await writeFile(join(dir, 'checker.sock'), '');

  const listener = await listen(configFile, () => Promise.resolve({ ok: true, message: 'alive' }));

  try {
    expect(listener === null).toEqual(false);
    expect((await send(configFile, 'anything')).message).toEqual('alive');
  } finally {
    listener?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

test('a second daemon leaves the first one holding the socket', async () => {
  await withDaemon(
    () => Promise.resolve({ ok: true, message: 'first' }),
    async (configFile) => {
      const second = await listen(configFile, () => Promise.resolve({ ok: true, message: 'second' }));

      expect(second).toEqual(null);
      expect((await send(configFile, 'anything')).message).toEqual('first');
    },
  );
});
