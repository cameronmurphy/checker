import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import LogFileDestination from '../../../../src/plugins/destination/log-file.ts';

function destination(path: string): LogFileDestination {
  const plugin = new LogFileDestination();
  plugin.setConfig({ path });
  return plugin;
}

test('log file destination appends rather than overwriting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));
  const path = `${dir}/checker.log`;

  try {
    const plugin = destination(path);

    expect(await plugin.notify('first update')).toEqual(true);
    expect(await plugin.notify('second update')).toEqual(true);

    const lines = (await readFile(path, 'utf-8')).trim().split('\n');
    expect(lines.length).toEqual(2);
    expect(lines[0]).toContain('first update');
    expect(lines[1]).toContain('second update');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('log file destination writes one greppable line per notification', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));
  const path = `${dir}/checker.log`;

  try {
    // Several sources report over multiple lines.
    await destination(path).notify('Elastic Beanstalk PHP platform updated\nLanguage: PHP 8.5.8\nProxy: nginx');

    const contents = (await readFile(path, 'utf-8')).trim();
    expect(contents.split('\n').length).toEqual(1);
    expect(contents).toContain('Elastic Beanstalk PHP platform updated Language: PHP 8.5.8 Proxy: nginx');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('log file destination creates missing parent directories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));
  const path = `${dir}/nested/deeper/checker.log`;

  try {
    expect(await destination(path).notify('made the directory')).toEqual(true);
    expect(await readFile(path, 'utf-8')).toContain('made the directory');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('log file destination reports failure rather than throwing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));

  try {
    // The path is a directory, so the write cannot succeed. Returning false leaves the source's
    // stored value alone so the next check retries.
    expect(await destination(dir).notify('nope')).toEqual(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
