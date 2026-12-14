import { expect, test } from 'bun:test';
import { TextSource } from '../../../../src/plugins/source/text.ts';
import { stubFetch } from '../../../fetch.ts';

const URL_A = 'https://dl.deno.land/release-lts-latest.txt';
const URL_B = 'https://example.com/';

function source(items: string[] = [URL_A], comparator: 'case_insensitive' | 'semver' = 'case_insensitive'): TextSource {
  const plugin = new TextSource();
  plugin.setConfig({ interval: 3600, items, comparator });
  return plugin;
}

async function read(item: string, body: string, status = 200): Promise<string> {
  const plugin = source([item]);
  const fetchStub = stubFetch(() => Promise.resolve(new Response(body, { status })));

  try {
    return await plugin.read(item);
  } finally {
    fetchStub.mockRestore();
  }
}

test('text source stores the body itself, trimmed', async () => {
  expect(await read(URL_A, 'v2.9.3\n')).toEqual('v2.9.3');
  expect(await read(URL_A, '  1.4.2  ')).toEqual('1.4.2');
});

test('text source notifies on any change by default', () => {
  const plugin = source();

  // Nothing about a text file says its value is ordered, so the default treats a revert as a change.
  expect(plugin.updated('v2.9.3', 'v2.9.4')).toEqual(true);
  expect(plugin.updated('v2.9.4', 'v2.9.3')).toEqual(true);
  expect(plugin.updated('v2.9.3', 'v2.9.3')).toEqual(false);
  expect(plugin.updated('Stable', 'stable')).toEqual(false);
});

test('text source only notifies when the version climbs under the semver comparator', () => {
  const plugin = source([URL_A], 'semver');

  expect(plugin.updated('v2.9.3', 'v2.9.4')).toEqual(true);
  expect(plugin.updated('v2.9.4', 'v2.9.3')).toEqual(false);
  expect(plugin.updated('v2.9.3', 'v2.9.3')).toEqual(false);

  // Build numbers and channel markers still notify, in either direction, rather than going silent.
  expect(plugin.updated('stable', 'beta')).toEqual(true);
  expect(plugin.updated('beta', 'stable')).toEqual(true);
});

test('text source defaults the comparator when the config omits it', () => {
  const parsed = new TextSource().getSchema().parse({ interval: 3600, items: [URL_A] });

  expect(parsed.comparator).toEqual('case_insensitive');
});

test('text source rejects a comparator it does not have', () => {
  const schema = new TextSource().getSchema();

  expect(schema.safeParse({ interval: 3600, items: [URL_A], comparator: 'semver' }).success).toEqual(true);
  expect(schema.safeParse({ interval: 3600, items: [URL_A], comparator: 'strlen' }).success).toEqual(false);
});

test('text source returns nothing when the request fails', async () => {
  expect(await read(URL_A, '', 503)).toEqual('');
});

test('text source refuses a body that is not one short line', async () => {
  // The body is the stored value, so a whole page would land in state. That is what page is for.
  expect(await read(URL_A, 'v2.9.3\nv2.9.2')).toEqual('');
  expect(await read(URL_A, 'x'.repeat(257))).toEqual('');
  expect(await read(URL_A, 'x'.repeat(256))).toEqual('x'.repeat(256));
});

test('text source names the file and carries the value in its messages', async () => {
  const plugin = source();
  const version = await read(URL_A, 'v2.9.3');

  expect(plugin.message('', version, URL_A)).toEqual('release-lts-latest.txt: first seen value is v2.9.3');
  expect(plugin.message('v2.9.2', version, URL_A)).toEqual('release-lts-latest.txt: v2.9.3 (was v2.9.2)');

  // A URL with no path segment falls back to the host rather than an empty label.
  expect(plugin.message('', version, URL_B)).toEqual('example.com: first seen value is v2.9.3');
});

test('text source rejects items that are not URLs', () => {
  const schema = source().getSchema();

  expect(schema.safeParse({ interval: 3600, items: [URL_A] }).success).toEqual(true);
  expect(schema.safeParse({ interval: 3600, items: ['release-lts-latest.txt'] }).success).toEqual(false);
  expect(schema.safeParse({ interval: 3600, items: [] }).success).toEqual(false);
});
