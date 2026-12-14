import { expect, spyOn, test } from 'bun:test';
import { PackagistSource } from '../../../../src/plugins/source/packagist.ts';
import { stubFetch } from '../../../fetch.ts';

// Deliberately out of order, and shaped like craftcms/cms during the 6.0 alphas: a maintained 5.x
// line alongside prereleases of the next major.
const VERSIONS = ['5.11.3', '6.0.0-alpha.18', '4.15.4', '5.11.0', '6.0.0-alpha.17', '5.10.14'];

function source(items: string[], constraint = '*'): PackagistSource {
  const plugin = new PackagistSource();
  plugin.setConfig({ interval: 3600, items, constraint });
  return plugin;
}

function metadata(name: string, versions = VERSIONS): Response {
  const releases = versions.map((version) => ({ version, version_normalized: version }));
  return new Response(JSON.stringify({ packages: { [name]: releases } }), { status: 200 });
}

async function read(item: string, response: () => Response, constraint = '*'): Promise<string> {
  const plugin = source([item], constraint);
  const fetchStub = stubFetch(() => Promise.resolve(response()));

  try {
    return await plugin.read(item);
  } finally {
    fetchStub.mockRestore();
  }
}

test('packagist source reads the p2 metadata file for the package', async () => {
  const plugin = source(['craftcms/cms']);
  const fetchStub = stubFetch((input: string | URL | Request) => {
    expect(String(input)).toEqual('https://repo.packagist.org/p2/craftcms/cms.json');
    return Promise.resolve(metadata('craftcms/cms'));
  });

  try {
    expect(await plugin.read('craftcms/cms')).toEqual('5.11.3');
  } finally {
    fetchStub.mockRestore();
  }
});

test('packagist source takes the newest stable release by default', async () => {
  // The alphas are the highest versions published, and '*' must still mean 5.11.3.
  expect(await read('craftcms/cms', () => metadata('craftcms/cms'))).toEqual('5.11.3');
});

test('packagist source follows a single line when the item is a range', async () => {
  expect(await read('craftcms/cms@^5', () => metadata('craftcms/cms'))).toEqual('5.11.3');
  expect(await read('craftcms/cms@~5.10.0', () => metadata('craftcms/cms'))).toEqual('5.10.14');
  expect(await read('craftcms/cms@^4', () => metadata('craftcms/cms'))).toEqual('4.15.4');
});

test('packagist source selects prereleases only when the range asks for them', async () => {
  expect(await read('craftcms/cms@^6', () => metadata('craftcms/cms'))).toEqual('');
  expect(await read('craftcms/cms@^6.0.0-0', () => metadata('craftcms/cms'))).toEqual('6.0.0-alpha.18');
});

test('packagist source takes a range from the source-level constraint', async () => {
  expect(await read('craftcms/cms', () => metadata('craftcms/cms'), '^5')).toEqual('5.11.3');
});

test('packagist source normalises a v-prefixed version', async () => {
  // Plenty of Composer packages tag 'v5.7.0'; state holds one shape either way.
  expect(await read('craftcms/ckeditor@^5', () => metadata('craftcms/ckeditor', ['v5.7.0', 'v5.6.0']))).toEqual(
    '5.7.0',
  );
});

test('packagist source ignores versions that are not semver', async () => {
  const versions = ['dev-main', '5.11.3'];
  expect(await read('craftcms/cms@^5', () => metadata('craftcms/cms', versions))).toEqual('5.11.3');
});

test('packagist source waits quietly for a range nothing satisfies yet', async () => {
  // A watch on the next major sits here indefinitely by design, and console.error reaches
  // destinations, so logging the miss would notify about every check of a range doing its job.
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('craftcms/cms@^9', () => metadata('craftcms/cms'))).toEqual('');
    expect(errors).toEqual([]);
  } finally {
    errorStub.mockRestore();
  }
});

test('packagist source says when a suffix is not a range', async () => {
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('craftcms/cms@^6x', () => metadata('craftcms/cms'))).toEqual('');
    expect(errors).toEqual(['craftcms/cms: "^6x" is not a valid version range']);
  } finally {
    errorStub.mockRestore();
  }
});

test('packagist source names a package that does not exist', async () => {
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('craftcms/nope@^1', () => new Response('', { status: 404 }))).toEqual('');
    expect(errors).toEqual(['craftcms/nope is not a package on Packagist']);
  } finally {
    errorStub.mockRestore();
  }
});

test('packagist source returns nothing when the metadata request fails', async () => {
  const errors: string[] = [];
  const errorStub = spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void errors.push(String(args[0])),
  );

  try {
    expect(await read('craftcms/cms@^5', () => new Response('', { status: 503, statusText: 'Unavailable' }))).toEqual(
      '',
    );
    expect(errors).toEqual(['Failed to fetch versions for craftcms/cms: Unavailable']);
  } finally {
    errorStub.mockRestore();
  }
});

test('packagist source names the tracked range in its messages', () => {
  const plugin = source(['craftcms/cms@^6.0.0-0']);

  expect(plugin.message('6.0.0-alpha.18', '6.0.0-alpha.19', 'craftcms/cms@^6.0.0-0')).toEqual(
    'craftcms/cms (^6.0.0-0): new version 6.0.0-alpha.19 (was 6.0.0-alpha.18)',
  );
  expect(plugin.message('', '6.0.0-alpha.18', 'craftcms/cms@^6.0.0-0')).toEqual(
    'craftcms/cms (^6.0.0-0): first seen version is 6.0.0-alpha.18',
  );
  expect(plugin.message('5.11.2', '5.11.3', 'craftcms/cms')).toEqual('craftcms/cms: new version 5.11.3 (was 5.11.2)');
});

test('packagist source rejects an item that is not a vendor/package name', () => {
  const schema = new PackagistSource().getSchema();
  const result = schema.safeParse({ items: ['cms'] });

  expect(result.success).toEqual(false);
  expect(result.error?.issues[0].message).toEqual(
    "Packagist plugin items are written 'vendor/package', optionally suffixed '@<range>'",
  );
});
