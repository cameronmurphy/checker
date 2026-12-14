import { Database } from 'bun:sqlite';
import { spyOn } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { database } from '../src/db/state.ts';

let stubs: { mockRestore(): void }[] = [];

const mockConfig = `
config:
  sources:
    github:
      items:
        - 'vercel/next.js'
  destinations:
    pushover:
      token: 'abcd1234'
      user_key: 'efgh5678'
`;

export const MOCK_CONFIG_PATH = '/usr/test/.config/checker/config.yml';

let currentConfig = mockConfig;
let emitEvent: ((filename: string) => void) | null = null;
let home: string | undefined;

export function setConfig(yaml: string) {
  currentConfig = yaml;
}

export function emitConfigEvent(path = MOCK_CONFIG_PATH) {
  emitEvent?.(path.split('/').pop()!);
}

function stubWatcher(
  _path: unknown,
  _options: unknown,
  listener: (event: string, filename: string | null) => void,
): fs.FSWatcher {
  const watcher = new EventEmitter() as EventEmitter & { close(): void };
  let closed = false;

  watcher.close = () => {
    closed = true;
  };

  emitEvent = (filename) => {
    if (!closed) listener('change', filename);
  };

  return watcher as unknown as fs.FSWatcher;
}

export function setup() {
  home = process.env.HOME;
  process.env.HOME = '/usr/test';

  const encoder = new TextEncoder();
  stubs.push(
    spyOn(fsPromises, 'readFile').mockImplementation((() =>
      Promise.resolve(Buffer.from(encoder.encode(currentConfig)))) as unknown as typeof fsPromises.readFile),
  );

  // The config is the one path that exists under the mocked HOME, so a first run doesn't scaffold over it.
  stubs.push(
    spyOn(fsPromises, 'stat').mockImplementation(((path: string) =>
      String(path) === MOCK_CONFIG_PATH
        ? Promise.resolve({} as fs.Stats)
        : Promise.reject(Object.assign(new Error('not found'), { code: 'ENOENT' }))) as typeof fsPromises.stat),
  );

  // The config directory doesn't exist under the mocked HOME, so a real watch can't be opened.
  stubs.push(spyOn(fs, 'watch').mockImplementation(stubWatcher as unknown as typeof fs.watch));

  stubs.push(spyOn(database, 'open').mockImplementation(() => Promise.resolve(new Database(':memory:'))));
}

export function tearDown() {
  stubs.map((stub) => stub.mockRestore());
  stubs = [];
  currentConfig = mockConfig;
  emitEvent = null;
  process.env.HOME = home;
}
