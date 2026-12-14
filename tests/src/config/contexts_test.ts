import { expect, test } from 'bun:test';
import { toContexts } from '../../../src/config/schema.ts';

const plugin = (name: string, config: object = {}) => ({ [name]: { plugin: name, config } });

test('a config without contexts becomes a single default context', () => {
  const contexts = toContexts({
    sources: plugin('github', { items: ['vercel/next.js'] }),
    destinations: plugin('pushover', { token: 'abcd' }),
  });

  expect(Object.keys(contexts)).toEqual(['default']);
  expect(contexts.default.sources).toEqual(plugin('github', { items: ['vercel/next.js'] }));
  expect(contexts.default.destinations).toEqual(plugin('pushover', { token: 'abcd' }));
});

test('a config with only sources still yields a usable default context', () => {
  const contexts = toContexts({ sources: plugin('github') });

  expect(contexts.default.sources).toEqual(plugin('github'));
  expect(contexts.default.destinations).toEqual({});
});

test('naming the default context explicitly is equivalent to omitting contexts', () => {
  const implicit = toContexts({
    sources: plugin('github', { items: ['a/b'] }),
    destinations: plugin('pushover', { token: 'x' }),
  });
  const explicit = toContexts({
    contexts: {
      default: {
        sources: plugin('github', { items: ['a/b'] }),
        destinations: plugin('pushover', { token: 'x' }),
      },
    },
  });

  expect(explicit).toEqual(implicit);
});

test('contexts are passed through untouched', () => {
  const contexts = toContexts({
    contexts: {
      myapp: { sources: plugin('docker'), destinations: plugin('claude_code', { routine_id: 'trig_x' }) },
      default: { sources: plugin('theme_wagon'), destinations: plugin('pushover') },
    },
  });

  expect(Object.keys(contexts).sort()).toEqual(['default', 'myapp']);
  expect(contexts.myapp.sources).toEqual(plugin('docker'));
});

test('mixing contexts with top-level sources or destinations is rejected', () => {
  expect(() =>
    toContexts({ contexts: { myapp: { sources: {}, destinations: {} } }, sources: plugin('github') }),
  ).toThrow('both `contexts` and top-level');

  expect(() =>
    toContexts({ contexts: { myapp: { sources: {}, destinations: {} } }, destinations: plugin('pushover') }),
  ).toThrow('both `contexts` and top-level');
});

test('top-level errors config lands in the default context', () => {
  const contexts = toContexts({
    sources: plugin('github'),
    destinations: plugin('pushover'),
    errors: { destinations: ['log_file'] },
  });

  expect(contexts.default.errors).toEqual({ destinations: ['log_file'] });
});
