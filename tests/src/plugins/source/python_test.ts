import { expect, spyOn, test } from 'bun:test';
import { PythonSource } from '../../../../src/plugins/source/python.ts';
import { stubFetch } from '../../../fetch.ts';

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
  const fetchStub = stubFetch(() => Promise.resolve(new Response(JSON.stringify(feed), { status })));

  try {
    return await source([item]).read(item);
  } finally {
    fetchStub.mockRestore();
  }
}

test('python source picks the newest stable release', async () => {
  expect(await read('latest')).toEqual('3.15.2');
});

test('python source follows a single minor line', async () => {
  expect(await read('3.14')).toEqual('3.14.10');
  expect(await read('2.7')).toEqual('2.7.18');
});

test('python source ignores prereleases and the install manager', async () => {
  expect(
    await read('latest', [
      { name: 'Python 3.16.0', pre_release: true },
      { name: 'Python install manager 26.4' },
      {
        name: 'Python 3.15.2',
      },
    ]),
  ).toEqual('3.15.2');
  expect(await read('3.16')).toEqual('');
});

test('python source does not confuse a minor with a longer one', async () => {
  expect(await read('3.1', [{ name: 'Python 3.1.5' }, { name: 'Python 3.14.10' }])).toEqual('3.1.5');
});

test('python source waits quietly for a minor that has not been released', async () => {
  const errors = spyOn(console, 'error').mockImplementation(() => {});

  try {
    expect(await read('3.16')).toEqual('');
    expect(errors.mock.calls.length).toEqual(0);
    expect(await read('latest', [{ name: 'Python install manager 26.4' }])).toEqual('');
    expect(errors.mock.calls.length).toEqual(1);
  } finally {
    errors.mockRestore();
  }
});

test('python source returns nothing when the request fails', async () => {
  expect(await read('latest', [], 503)).toEqual('');
});

test('python source notifies only on a higher version', () => {
  const plugin = source();

  expect(plugin.updated('', '3.15.2')).toEqual(true);
  expect(plugin.updated('3.15.1', '3.15.2')).toEqual(true);
  expect(plugin.updated('3.14.10', '3.15.0')).toEqual(true);
  expect(plugin.updated('3.15.9', '3.15.10')).toEqual(true);
  expect(plugin.updated('3.15.2', '3.15.2')).toEqual(false);
  expect(plugin.updated('3.15.2', '3.14.10')).toEqual(false);
  expect(plugin.updated('3.15.2', '')).toEqual(false);
});

test('python source reports upgrades in the house style', () => {
  const plugin = source();

  expect(plugin.message('', '3.15.2', 'latest')).toEqual('Python: first seen version is 3.15.2');
  expect(plugin.message('3.15.1', '3.15.2', 'latest')).toEqual('Python: new version 3.15.2 (was 3.15.1)');
  expect(plugin.message('3.14.9', '3.14.10', '3.14')).toEqual('Python 3.14: new version 3.14.10 (was 3.14.9)');
});

test('python source defaults to latest and rejects other items', () => {
  const schema = source().getSchema();

  expect(schema.parse({}).items).toEqual(['latest']);

  for (const items of [['latest'], ['3.14']]) {
    expect(schema.safeParse({ items }).success).toEqual(true);
  }

  for (const items of [['lts'], ['3'], ['3.14.1'], ['v3.14'], [''], []]) {
    expect(schema.safeParse({ items }).success).toEqual(false);
  }
});
