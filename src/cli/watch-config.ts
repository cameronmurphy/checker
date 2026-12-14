import fs, { type FSWatcher } from 'node:fs';
import { basename, dirname } from 'node:path';
import { describeError } from '../utils/format.ts';
import { expand } from '../utils/path.ts';

const RELOAD_DEBOUNCE_MS = 500;

// Watching the directory rather than the config file itself survives the write-to-temp-then-rename
// that editors save with, which swaps out the inode a file watch was holding.
export default function watchConfigFile(configFile: string, reload: () => void): FSWatcher | null {
  const path = expand(configFile);
  let pending: ReturnType<typeof setTimeout> | undefined;
  let watcher: FSWatcher;

  try {
    watcher = fs.watch(dirname(path), { recursive: false }, (_event, filename) => {
      if (filename !== basename(path)) return;

      clearTimeout(pending);
      pending = setTimeout(reload, RELOAD_DEBOUNCE_MS);
    });
  } catch (error) {
    console.error(`Not watching ${path} for changes: ${describeError(error)}`);
    return null;
  }

  watcher.on('error', (error) => console.error(`Stopped watching ${path}: ${describeError(error)}`));

  return watcher;
}
