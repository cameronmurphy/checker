import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseYaml } from '@std/yaml';
import scaffoldConfig from '../../../src/cli/scaffold.ts';
import { buildSecondPassSchema, toContexts } from '../../../src/config/schema.ts';
import configure from '../../../src/plugins/configure.ts';
import builtInDestinations from '../../../src/plugins/destination/built-ins.ts';
import builtInSources from '../../../src/plugins/source/built-ins.ts';

const EXAMPLE_CONFIG = new URL('../../../config.example.yml', import.meta.url);

async function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'checker-test-'));

  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

test('a first run writes the example config where the config was meant to be', async () => {
  await withTempDir(async (dir) => {
    const configFile = join(dir, 'checker', 'config.yml');

    expect(await scaffoldConfig(configFile)).toEqual(configFile);
    expect(await readFile(configFile, 'utf-8')).toEqual(await readFile(EXAMPLE_CONFIG, 'utf-8'));
  });
});

test('a config that already exists is left exactly as it is', async () => {
  await withTempDir(async (dir) => {
    const configFile = join(dir, 'config.yml');
    await writeFile(configFile, "config:\n  sources:\n    github:\n      items: ['a/b']\n");

    expect(await scaffoldConfig(configFile)).toEqual(null);
    expect(await readFile(configFile, 'utf-8')).toContain("items: ['a/b']");
  });
});

test('the example that ships runs as it stands, needing no credentials', async () => {
  const sources = builtInSources.map((SourceClass) => new SourceClass());
  const destinations = builtInDestinations.map((DestinationClass) => new DestinationClass());

  const { config } = buildSecondPassSchema(sources, destinations).parse(
    parseYaml(await readFile(EXAMPLE_CONFIG, 'utf-8')) as object,
  );

  const [context] = configure(toContexts(config), builtInSources, builtInDestinations);

  // Everything else in the example is commented out, so a first run watches the ISS and logs it.
  expect(context.name).toEqual('default');
  expect(context.sources.map((source) => source.getAlias())).toEqual(['json']);
  expect(context.destinations.map((destination) => destination.getAlias())).toEqual(['log_file']);
  expect(context.sources[0].getConfig().items).toEqual(['http://api.open-notify.org/iss-now.json#/iss_position']);
});
