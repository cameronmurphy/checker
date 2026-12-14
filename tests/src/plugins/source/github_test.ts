import { expect, test } from 'bun:test';
import { GithubSource } from '../../../../src/plugins/source/github.ts';
import { stubFetch } from '../../../fetch.ts';

type Release = { tag_name: string; draft?: boolean; prerelease?: boolean };

function stubReleases(releases: Release[] | null, status = 200) {
  return stubFetch(() => Promise.resolve(new Response(JSON.stringify(releases ?? []), { status })));
}

function source(items: string[], track: 'highest' | 'latest' | 'tags' = 'latest'): GithubSource {
  const plugin = new GithubSource();
  plugin.setConfig({ interval: 3600, items, track });
  return plugin;
}

async function read(releases: Release[] | null, status = 200): Promise<string> {
  const plugin = source(['owner/repo'], 'highest');

  const fetchStub = stubReleases(releases, status);

  try {
    return await plugin.read('owner/repo');
  } finally {
    fetchStub.mockRestore();
  }
}

test('github source picks the highest version, not the most recently published', async () => {
  // pestphp/pest published a 4.x backport after 5.0.0, so /releases/latest reports v4.7.7 and the
  // whole 5.x line would otherwise be invisible.
  expect(
    await read([
      { tag_name: 'v4.7.7' },
      { tag_name: 'v5.0.2' },
      { tag_name: 'v5.0.1' },
      { tag_name: 'v5.0.0' },
      { tag_name: 'v4.7.5' },
      { tag_name: 'v3.8.7' },
    ]),
  ).toEqual('v5.0.2');
});

test('github source returns the tag exactly as published', async () => {
  // Stored state holds raw tags, so a normalised '8.34.0' would read as a change against 'v8.34.0'.
  expect(await read([{ tag_name: 'v8.34.0' }, { tag_name: 'v8.33.0' }])).toEqual('v8.34.0');
  expect(await read([{ tag_name: '2.10.0' }, { tag_name: '2.9.4' }])).toEqual('2.10.0');
});

test('github source ignores drafts and prereleases', async () => {
  expect(
    await read([{ tag_name: 'v6.0.0', draft: true }, { tag_name: 'v5.1.0', prerelease: true }, { tag_name: 'v5.0.2' }]),
  ).toEqual('v5.0.2');
});

test('github source skips tags that are not semver', async () => {
  expect(
    await read([
      { tag_name: 'nightly' },
      { tag_name: 'release-2026-08-01' },
      { tag_name: 'v1.4.0' },
      { tag_name: 'v1.3.0' },
    ]),
  ).toEqual('v1.4.0');
});

test('github source falls back to the newest release when nothing parses', async () => {
  // Degrades to roughly what /releases/latest did rather than reporting nothing at all.
  expect(await read([{ tag_name: 'nightly' }, { tag_name: 'rolling' }])).toEqual('nightly');
});

test('github source handles a repository with no releases', async () => {
  expect(await read([])).toEqual('');
});

test('github source returns nothing when the request fails', async () => {
  // app.ts treats a falsy read as "skip this item", which leaves stored state untouched.
  expect(await read(null, 404)).toEqual('');
});

test("github source follows GitHub's designated latest under the '@latest' suffix", async () => {
  // pnpm published v12.0.0 as a full release but left v11.24.0 designated, so this waits for the
  // promotion even under a source whose track is 'highest'.
  const plugin = source(['pnpm/pnpm@latest'], 'highest');

  const fetchStub = stubFetch((input: string | URL | Request) => {
    expect(String(input)).toEqual('https://api.github.com/repos/pnpm/pnpm/releases/latest');
    return Promise.resolve(new Response(JSON.stringify({ tag_name: 'v11.24.0' })));
  });

  try {
    expect(await plugin.read('pnpm/pnpm@latest')).toEqual('v11.24.0');
  } finally {
    fetchStub.mockRestore();
  }
});

test('github source names the track only when an item leaves the designated latest', () => {
  const plugin = source(['pestphp/pest@highest', 'pnpm/pnpm']);

  expect(plugin.message('v5.0.1', 'v5.0.2', 'pestphp/pest@highest')).toEqual(
    'pestphp/pest (highest): new release v5.0.2 (was v5.0.1)',
  );
  expect(plugin.message('', 'v11.24.0', 'pnpm/pnpm')).toEqual('pnpm/pnpm: first seen release is v11.24.0');
});

test('github source follows the designated latest by default', async () => {
  const plugin = source(['pnpm/pnpm']);
  const fetchStub = stubFetch((input: string | URL | Request) => {
    expect(String(input)).toEqual('https://api.github.com/repos/pnpm/pnpm/releases/latest');
    return Promise.resolve(new Response(JSON.stringify({ tag_name: 'v11.24.0' })));
  });

  try {
    expect(await plugin.read('pnpm/pnpm')).toEqual('v11.24.0');
  } finally {
    fetchStub.mockRestore();
  }
});

test('github source lets an item opt out of the source-level track', async () => {
  // The default still needs a way to say "this one project backports", per-item.
  const plugin = source(['pestphp/pest@highest']);
  const fetchStub = stubReleases([{ tag_name: 'v4.7.7' }, { tag_name: 'v5.0.2' }]);

  try {
    expect(await plugin.read('pestphp/pest@highest')).toEqual('v5.0.2');
  } finally {
    fetchStub.mockRestore();
  }
});

function stubTags(names: string[], status = 200) {
  return stubFetch((input: string | URL | Request) => {
    expect(String(input)).toEqual('https://api.github.com/repos/ghostty-org/ghostty/tags?per_page=100');
    return Promise.resolve(new Response(JSON.stringify(names.map((name) => ({ name }))), { status }));
  });
}

async function readTags(names: string[], status = 200): Promise<string> {
  const plugin = source(['ghostty-org/ghostty@tags']);
  const fetchStub = stubTags(names, status);

  try {
    return await plugin.read('ghostty-org/ghostty@tags');
  } finally {
    fetchStub.mockRestore();
  }
}

test("github source reads git tags under the '@tags' suffix", async () => {
  // ghostty publishes one rolling 'tip' prerelease and no designated release at all, so both
  // release tracks report nothing while the tags carry every version it has shipped.
  expect(await readTags(['v1.3.1', 'v1.3.0', 'v1.2.3', 'tip'])).toEqual('v1.3.1');
});

test('github source takes the highest tag, not the first one listed', async () => {
  expect(await readTags(['v1.10.0', 'v1.9.0', 'v1.2.0'])).toEqual('v1.10.0');
  expect(await readTags(['v1.2.0', 'v1.10.0'])).toEqual('v1.10.0');
});

test('github source skips prerelease tags', async () => {
  // A tag carries no prerelease flag, so the version itself has to say so.
  expect(await readTags(['v1.4.0-rc1', 'v1.3.1'])).toEqual('v1.3.1');
});

test('github source falls back to the newest tag when nothing parses', async () => {
  expect(await readTags(['tip', 'nightly'])).toEqual('tip');
});

test('github source handles a repository with no tags', async () => {
  expect(await readTags([])).toEqual('');
});

test('github source returns nothing when the tags request fails', async () => {
  expect(await readTags(['v1.3.1'], 404)).toEqual('');
});

test('github source words a tag update as a tag, not a release', () => {
  const plugin = source(['ghostty-org/ghostty@tags']);

  expect(plugin.message('v1.3.0', 'v1.3.1', 'ghostty-org/ghostty@tags')).toEqual(
    'ghostty-org/ghostty (tags): new tag v1.3.1 (was v1.3.0)',
  );
  expect(plugin.message('', 'v1.3.1', 'ghostty-org/ghostty@tags')).toEqual(
    'ghostty-org/ghostty (tags): first seen tag is v1.3.1',
  );
});

test("github source reads tags for every item under a source whose track is 'tags'", async () => {
  const plugin = source(['ghostty-org/ghostty'], 'tags');
  const fetchStub = stubTags(['v1.3.1']);

  try {
    expect(await plugin.read('ghostty-org/ghostty')).toEqual('v1.3.1');
  } finally {
    fetchStub.mockRestore();
  }
});

test('github source rejects an item that is not owner/repo', () => {
  const schema = new GithubSource().getSchema();

  expect(schema.safeParse({ items: ['owner/repo', 'owner/repo@latest', 'a/b@highest', 'a/b@tags'] }).success).toEqual(
    true,
  );
  expect(schema.safeParse({ items: ['owner/repo@next'] }).success).toEqual(false);
  expect(schema.safeParse({ items: ['not-a-repo'] }).success).toEqual(false);
});

test('github source defaults the track to latest and rejects an unknown one', () => {
  const schema = new GithubSource().getSchema();

  expect(schema.parse({ items: ['owner/repo'] }).track).toEqual('latest');
  expect(schema.safeParse({ items: ['owner/repo'], track: 'newest' }).success).toEqual(false);
});
