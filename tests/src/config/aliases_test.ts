import { expect, test } from 'bun:test';
import { parse as parseYaml } from '@std/yaml';
import ConfigSchema, { buildSecondPassSchema, toContexts } from '../../../src/config/schema.ts';
import configure from '../../../src/plugins/configure.ts';
import builtInDestinations from '../../../src/plugins/destination/built-ins.ts';
import builtInSources from '../../../src/plugins/source/built-ins.ts';
import { thrownBy } from '../../errors.ts';

function parse(yaml: string) {
  const schema = buildSecondPassSchema(
    builtInSources.map((SourceClass) => new SourceClass()),
    builtInDestinations.map((DestinationClass) => new DestinationClass()),
  );

  return schema.parse(parseYaml(yaml) as object).config;
}

function contextsFrom(yaml: string) {
  return configure(toContexts(parse(yaml)), builtInSources, builtInDestinations);
}

test('a key without a plugin field names the plugin itself', () => {
  const [context] = contextsFrom(`
config:
  sources:
    github:
      items: ['a/b']
  destinations:
    log_file:
      path: '~/checker.log'
`);

  expect(context.sources.map((source) => source.getAlias())).toEqual(['github']);
  expect(context.destinations.map((destination) => destination.getAlias())).toEqual(['log_file']);
});

test('one plugin backs several destinations, each with its own config', () => {
  const [context] = contextsFrom(`
config:
  sources:
    github:
      items: ['a/b']
      destinations: [updates]
  errors:
    destinations: [failures]
  destinations:
    updates:
      plugin: log_file
      path: '~/updates.log'
    failures:
      plugin: log_file
      path: '~/failures.log'
`);

  expect(context.destinations.map((destination) => destination.getAlias())).toEqual(['updates', 'failures']);
  expect(context.destinations.map((destination) => destination.getName())).toEqual(['log_file', 'log_file']);
  expect(context.destinations.map((destination) => (destination.getConfig() as { path: string }).path)).toEqual([
    '~/updates.log',
    '~/failures.log',
  ]);
});

test('one plugin backs several sources, each keeping its own state', () => {
  const [context] = contextsFrom(`
config:
  sources:
    fast:
      plugin: github
      interval: 60
      items: ['a/b']
    slow:
      plugin: github
      interval: 86400
      items: ['c/d']
`);

  expect(context.sources.map((source) => source.getAlias())).toEqual(['fast', 'slow']);
  expect(context.sources.map((source) => source.getConfig().items)).toEqual([['a/b'], ['c/d']]);
});

test('the plugin key is not passed on to the plugin', () => {
  const [context] = contextsFrom(`
config:
  destinations:
    updates:
      plugin: log_file
      path: '~/updates.log'
`);

  expect(context.destinations[0].getConfig()).toEqual({ path: '~/updates.log' });
});

test('an unknown plugin is reported against the key that named it', () => {
  const error = thrownBy(() =>
    parse(`
config:
  destinations:
    updates:
      plugin: carrier_pigeon
`),
  );

  expect(String(error)).toContain('Unknown destination plugin');
  expect(String(error)).toContain('carrier_pigeon');
  expect(String(error)).toContain('updates');
});

test('a destination that no key matches is rejected rather than silently skipped', () => {
  expect(() =>
    contextsFrom(`
config:
  contexts:
    myapp:
      sources:
        github:
          items: ['a/b']
          destinations: [log_file]
      destinations:
        updates:
          plugin: log_file
          path: '~/updates.log'
`),
  ).toThrow('Unknown destination "log_file" in context "myapp"');
});

test('an errors block naming a destination that does not exist is rejected too', () => {
  expect(() =>
    contextsFrom(`
config:
  errors:
    destinations: [failures]
  destinations:
    log_file:
      path: '~/checker.log'
`),
  ).toThrow('Unknown destination "failures" in context "default"');
});

test('a key checker does not know is rejected rather than dropped', () => {
  const error = thrownBy(() =>
    parse(`
config:
  contexts:
    pie:
      source:
        github:
          items: ['php/pie']
      destinations:
        log_file:
          path: '~/pie.log'
`),
  );

  expect(String(error)).toContain('Unrecognized key');
  expect(String(error)).toContain('source');
});

test('the plugin directories survive the second pass', () => {
  const config = parse(`
config:
  source_plugin_dir: '~/plugins/source'
  destination_plugin_dir: '~/plugins/destination'
  sources:
    github:
      items: ['a/b']
  destinations:
    log_file:
      path: '~/x.log'
`);

  expect(config.source_plugin_dir).toEqual('~/plugins/source');
  expect(config.destination_plugin_dir).toEqual('~/plugins/destination');
});

test('a bare plugin key takes the plugin defaults', () => {
  const yaml = `
config:
  sources:
    android_sdk:
  destinations:
    log_file:
      path: '~/x.log'
`;
  const [context] = contextsFrom(yaml);

  expect(ConfigSchema.safeParse(parseYaml(yaml)).success).toEqual(true);
  expect(context.sources.map((source) => source.getAlias())).toEqual(['android_sdk']);
  expect(context.sources[0].getConfig().items).toEqual(['latest']);
});

test('an empty sources or destinations section is no plugins', () => {
  const yaml = `
config:
  contexts:
    android:
      sources:
      destinations:
    pie:
      sources:
        github:
          items: ['php/pie']
      destinations:
        log_file:
          path: '~/pie.log'
`;
  const contexts = contextsFrom(yaml);

  expect(ConfigSchema.safeParse(parseYaml(yaml)).success).toEqual(true);
  expect(contexts.map((context) => [context.name, context.sources.length, context.destinations.length])).toEqual([
    ['android', 0, 0],
    ['pie', 1, 1],
  ]);
});

test('empty top-level sections do not count as set alongside contexts', () => {
  const yaml = `
config:
  sources:
  destinations:
  contexts:
    pie:
      sources:
        github:
          items: ['php/pie']
`;
  const [context] = contextsFrom(yaml);

  expect(ConfigSchema.safeParse(parseYaml(yaml)).success).toEqual(true);
  expect(context.name).toEqual('pie');
});
