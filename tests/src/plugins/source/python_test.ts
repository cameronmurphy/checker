import { PythonSource } from '../../../../src/plugins/source/python.ts';
import * as mock from '@std/testing/mock';
import { assertEquals } from '@std/assert';

type Release = { name: string; pre_release?: boolean };

const FEED: Release[] = [
  { name: 'Python 3.14.9' },
  { name: 'Python 3.15.2' },
  { name: 'Python 3.16.0a2', pre_release: true },
  { name: 'Python 3.14.10' },
  { name: 'Python 3.15.0rc3', pre_release: true },
  { name: 'Python 3.15.1' },
  { name: 'Python install manager 26.5 beta 1', pre_release: true },
  { name: 'Python install manager 26.4' },
  { name: 'Python 2.7.18' },
];

function source(items: string[] = ['latest']): PythonSource {
  const plugin = new PythonSource();
  plugin.setConfig({ interval: 3600, items });
  return plugin;
}

async function read(item: string, feed: Release[] = FEED, status = 200): Promise<string> {
  const fetchStub = mock.stub(
    globalThis,
    'fetch',
    () => Promise.resolve(new Response(JSON.stringify(feed), { status })),
  );

  try {
    return await source([item]).read(item);
  } finally {
    fetchStub.restore();
  }
}

Deno.test('python source picks the newest stable release', async () => {
  assertEquals(await read('latest'), '3.15.2');
});

Deno.test('python source follows a single minor line', async () => {
  assertEquals(await read('3.14'), '3.14.10');
  assertEquals(await read('2.7'), '2.7.18');
});

Deno.test('python source ignores prereleases and the install manager', async () => {
  assertEquals(
    await read('latest', [{ name: 'Python 3.16.0', pre_release: true }, { name: 'Python install manager 26.4' }, {
      name: 'Python 3.15.2',
    }]),
    '3.15.2',
  );
  assertEquals(await read('3.16'), '');
});

Deno.test('python source does not confuse a minor with a longer one', async () => {
  assertEquals(await read('3.1', [{ name: 'Python 3.1.5' }, { name: 'Python 3.14.10' }]), '3.1.5');
});

Deno.test('python source waits quietly for a minor that has not been released', async () => {
  const errors = mock.stub(console, 'error');

  try {
    assertEquals(await read('3.16'), '');
    assertEquals(errors.calls.length, 0);
    assertEquals(await read('latest', [{ name: 'Python install manager 26.4' }]), '');
    assertEquals(errors.calls.length, 1);
  } finally {
    errors.restore();
  }
});

Deno.test('python source returns nothing when the request fails', async () => {
  assertEquals(await read('latest', [], 503), '');
});

Deno.test('python source notifies only on a higher version', () => {
  const plugin = source();

  assertEquals(plugin.updated('', '3.15.2'), true);
  assertEquals(plugin.updated('3.15.1', '3.15.2'), true);
  assertEquals(plugin.updated('3.14.10', '3.15.0'), true);
  assertEquals(plugin.updated('3.15.9', '3.15.10'), true);
  assertEquals(plugin.updated('3.15.2', '3.15.2'), false);
  assertEquals(plugin.updated('3.15.2', '3.14.10'), false);
  assertEquals(plugin.updated('3.15.2', ''), false);
});

Deno.test('python source reports upgrades in the house style', () => {
  const plugin = source();

  assertEquals(plugin.message('', '3.15.2', 'latest'), 'Python: first seen version is 3.15.2');
  assertEquals(plugin.message('3.15.1', '3.15.2', 'latest'), 'Python: new version 3.15.2 (was 3.15.1)');
  assertEquals(plugin.message('3.14.9', '3.14.10', '3.14'), 'Python 3.14: new version 3.14.10 (was 3.14.9)');
});

Deno.test('python source defaults to latest and rejects other items', () => {
  const schema = source().getSchema();

  assertEquals(schema.parse({}).items, ['latest']);

  for (const items of [['latest'], ['3.14']]) {
    assertEquals(schema.safeParse({ items }).success, true);
  }

  for (const items of [['lts'], ['3'], ['3.14.1'], ['v3.14'], [''], []]) {
    assertEquals(schema.safeParse({ items }).success, false);
  }
});
