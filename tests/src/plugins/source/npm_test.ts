import { expect, spyOn, test } from 'bun:test';
import { NpmSource } from '../../../../src/plugins/source/npm.ts';
import { stubFetch } from '../../../fetch.ts';

// Deliberately out of order, so selection can't be passing by taking the first or last entry.
const VERSIONS = ['4.30.4', '5.0.1', '3.9.9', '4.31.0-beta.1', '4.30.6', '5.0.0', '4.9.0'];

function source(items: string[], tag = 'latest', majorsOnly = false): NpmSource {
  const plugin = new NpmSource();
  plugin.setConfig({ interval: 3600, items, tag, majors_only: majorsOnly });
  return plugin;
}

function packument(versions = VERSIONS): Response {
  const entries = Object.fromEntries(versions.map((version) => [version, { version }]));
  return new Response(JSON.stringify({ versions: entries }), { status: 200 });
}

async function read(item: string, response: () => Response, tag = 'latest'): Promise<string> {
  const plugin = source([item], tag);
  const fetchStub = stubFetch(() => Promise.resolve(response()));

  try {
    return await plugin.read(item);
  } finally {
    fetchStub.mockRestore();
  }
}

test('npm source follows a single major line when the item is a range', async () => {
  // A dist-tag read would give 5.0.1; the pin is on 4.
  expect(await read('filepond@^4', () => packument())).toEqual('4.30.6');
  expect(await read('filepond@4.x', () => packument())).toEqual('4.30.6');
  expect(await read('filepond@~4.9', () => packument())).toEqual('4.9.0');
});

test('npm source ignores prereleases outside the range', async () => {
  // '^4' must not select 4.31.0-beta.1, the way npm itself wouldn't.
  expect(await read('filepond@^4', () => packument())).toEqual('4.30.6');
  expect(await read('filepond@^4.31.0-0', () => packument())).toEqual('4.31.0-beta.1');
});

test('npm source takes a range from the source-level tag', async () => {
  expect(await read('filepond', () => packument(), '^4')).toEqual('4.30.6');
});

test('npm source keeps reading dist-tags through the tag endpoint', async () => {
  const plugin = source(['filepond@beta']);
  const fetchStub = stubFetch((input: string | URL | Request) => {
    expect(String(input)).toEqual('https://registry.npmjs.org/filepond/beta');
    return Promise.resolve(new Response(JSON.stringify({ version: '4.31.0-beta.1' }), { status: 200 }));
  });

  try {
    expect(await plugin.read('filepond@beta')).toEqual('4.31.0-beta.1');
  } finally {
    fetchStub.mockRestore();
  }
});

test('npm source keeps scoped names intact when they carry a range', async () => {
  const plugin = source(['@types/node@^20']);
  const fetchStub = stubFetch((input: string | URL | Request) => {
    expect(String(input)).toEqual('https://registry.npmjs.org/@types/node');
    return Promise.resolve(packument(['20.1.0', '22.0.0']));
  });

  try {
    expect(await plugin.read('@types/node@^20')).toEqual('20.1.0');
  } finally {
    fetchStub.mockRestore();
  }
});

test('npm source waits quietly for a range nothing satisfies yet', async () => {
  // A watch on the next major sits here indefinitely by design, and console.error reaches
  // destinations, so logging the miss would notify about every check of a range doing its job.
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('filepond@^9', () => packument())).toEqual('');
    expect(errors).toEqual([]);
  } finally {
    errorStub.mockRestore();
  }
});

test('npm source returns nothing when the packument request fails', async () => {
  expect(await read('filepond@^4', () => new Response('', { status: 503 }))).toEqual('');
});

test('npm source says a mistyped range is neither kind of track', async () => {
  // '^4x' isn't a range, so it falls through to a dist-tag lookup that can't succeed either. Saying
  // only that a tag fetch failed would send you looking for the wrong mistake.
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('filepond@^4x', () => new Response('', { status: 404 }))).toEqual('');
    expect(errors).toEqual(['filepond: "^4x" is neither a valid version range nor a published dist-tag']);
  } finally {
    errorStub.mockRestore();
  }
});

test('npm source still reports why a dist-tag fetch failed for other reasons', async () => {
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('filepond@beta', () => new Response('', { status: 503, statusText: 'Unavailable' }))).toEqual('');
    expect(errors).toEqual(['Failed to fetch beta version for filepond: Unavailable']);
  } finally {
    errorStub.mockRestore();
  }
});

test('npm source names the tracked range in its messages', () => {
  const plugin = source(['filepond@^4']);

  expect(plugin.message('4.30.4', '4.30.6', 'filepond@^4')).toEqual('filepond (^4): new version 4.30.6 (was 4.30.4)');
  expect(plugin.message('', '4.30.6', 'filepond@^4')).toEqual('filepond (^4): first seen version is 4.30.6');
});

test('npm source notifies on every release by default', () => {
  const plugin = source(['expo']);

  expect(plugin.updated('57.0.26', '57.0.27')).toEqual(true);
  expect(plugin.updated('57.0.26', '58.0.0')).toEqual(true);
});

test('npm source holds out for a new major when asked to', () => {
  // Expo publishes 58.x under 'next' long before promoting it, so a range watch would fire on a
  // version 'latest' hasn't reached. Following the tag and skipping its patches is the watch that
  // waits for the promotion itself.
  const plugin = source(['expo'], 'latest', true);

  expect(plugin.updated('57.0.26', '57.0.27')).toEqual(false);
  expect(plugin.updated('57.0.26', '57.1.0')).toEqual(false);
  expect(plugin.updated('57.0.26', '58.0.0')).toEqual(true);
});
