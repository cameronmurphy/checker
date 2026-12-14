import { expect, test } from 'bun:test';
import { PageSource } from '../../../../src/plugins/source/page.ts';
import { stubFetch } from '../../../fetch.ts';

const URL_A = 'https://platform.claude.com/docs/en/api/claude-code/routines-fire.md';
const URL_B = 'https://example.com/';

function source(items: string[] = [URL_A]): PageSource {
  const plugin = new PageSource();
  plugin.setConfig({ interval: 3600, items });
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

test('page source reduces a body to a stable hash', async () => {
  const first = await read(URL_A, 'hello');
  const second = await read(URL_A, 'hello');

  expect(first).toEqual(second);
  expect(first.length).toEqual(64);
  expect(first).not.toEqual(await read(URL_A, 'hello!'));
});

test('page source notifies on any difference, in either direction', () => {
  const plugin = source();

  // Not a version, so there is no ordering to respect — a page that reverts is still a change.
  expect(plugin.updated('a'.repeat(64), 'b'.repeat(64))).toEqual(true);
  expect(plugin.updated('b'.repeat(64), 'a'.repeat(64))).toEqual(true);
  expect(plugin.updated('a'.repeat(64), 'a'.repeat(64))).toEqual(false);
});

test('page source returns nothing when the request fails', async () => {
  // app.ts treats a falsy read as "skip this item", so a blip leaves the stored hash alone rather
  // than reporting itself as a change.
  expect(await read(URL_A, '', 503)).toEqual('');
});

test('page source names the page in its messages', async () => {
  const plugin = source();
  const hash = await read(URL_A, 'hello');

  expect(plugin.message('', hash, URL_A)).toEqual(`routines-fire.md: watching (${hash.slice(0, 12)})`);
  expect(plugin.message('a'.repeat(64), hash, URL_A)).toEqual(
    `routines-fire.md: the page changed (aaaaaaaaaaaa → ${hash.slice(0, 12)})`,
  );

  // A URL with no path segment falls back to the host rather than an empty label.
  expect(plugin.message('', hash, URL_B)).toEqual(`example.com: watching (${hash.slice(0, 12)})`);
});

test('page source rejects items that are not URLs', () => {
  const schema = source().getSchema();

  expect(schema.safeParse({ interval: 3600, items: [URL_A] }).success).toEqual(true);
  expect(schema.safeParse({ interval: 3600, items: ['routines-fire.md'] }).success).toEqual(false);
  expect(schema.safeParse({ interval: 3600, items: [] }).success).toEqual(false);
});
