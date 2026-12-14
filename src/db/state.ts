import { Database } from 'bun:sqlite';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DEFAULT_CONTEXT, ORPHAN_RETENTION_MS } from '../constants.ts';
import { describeError } from '../utils/format.ts';
import { expand } from '../utils/path.ts';
import { decodeKey, decodeValue } from './deno-kv.ts';

const STATE_DB_PATH = '~/.config/checker/state.db';

// When each key was last part of the config, kept beside the state rather than in it so the stored
// values stay plain strings. The prefix is not a legal plugin name, which is what keeps it out of
// the key space real items occupy.
const SEEN_PREFIX = '__seen';

const DENO_KV_IMPORT = 'deno_kv';

export type StateKey = string[];
type StateValue = string | number;
type StateEntry<T> = { key: StateKey; value: T | null };

export const database = {
  async open(path: string): Promise<Database> {
    await mkdir(dirname(path), { recursive: true });
    return new Database(path, { create: true });
  },
};

export class StateStore {
  constructor(private readonly db: Database) {
    db.run('PRAGMA journal_mode = WAL');
    db.run('PRAGMA busy_timeout = 5000');
    db.run('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }

  public get<T extends StateValue>(key: StateKey): StateEntry<T> {
    const row = this.db
      .query<{ value: string }, [string]>('SELECT value FROM state WHERE key = ?')
      .get(JSON.stringify(key));

    return { key, value: row ? (JSON.parse(row.value) as T) : null };
  }

  public set(key: StateKey, value: StateValue): void {
    this.db
      .query('INSERT OR REPLACE INTO state (key, value) VALUES (?, ?)')
      .run(JSON.stringify(key), JSON.stringify(value));
  }

  public delete(key: StateKey): void {
    this.db.query('DELETE FROM state WHERE key = ?').run(JSON.stringify(key));
  }

  public list(): StateEntry<StateValue>[] {
    return this.db
      .query<{ key: string; value: string }, []>('SELECT key, value FROM state ORDER BY key')
      .all()
      .map((row) => ({ key: JSON.parse(row.key), value: JSON.parse(row.value) }));
  }

  public importDenoKv(): number | null {
    const kv = this.db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kv'").get();
    if (!kv) return null;

    this.db.run('CREATE TABLE IF NOT EXISTS imports (source TEXT PRIMARY KEY, at INTEGER NOT NULL)');

    if (this.db.query('SELECT 1 FROM imports WHERE source = ?').get(DENO_KV_IMPORT)) return null;

    const rows = this.db
      .query<{ k: Uint8Array; v: Uint8Array; v_encoding: number }, []>('SELECT k, v, v_encoding FROM kv')
      .all();
    const insert = this.db.query('INSERT OR IGNORE INTO state (key, value) VALUES (?, ?)');
    let imported = 0;

    this.db.transaction(() => {
      for (const { k, v, v_encoding } of rows) {
        try {
          insert.run(JSON.stringify(decodeKey(k)), JSON.stringify(decodeValue(v, v_encoding)));
          imported++;
        } catch (error) {
          console.error(`Skipped a Deno KV entry that could not be read: ${describeError(error)}`);
        }
      }

      this.db.query('INSERT INTO imports (source, at) VALUES (?, ?)').run(DENO_KV_IMPORT, Date.now());
    })();

    return imported;
  }

  public close(): void {
    this.db.close();
  }
}

let store: StateStore | undefined;

export async function openState(): Promise<StateStore> {
  if (!store) {
    store = new StateStore(await database.open(expand(STATE_DB_PATH)));

    const imported = store.importDenoKv();

    if (imported !== null) {
      console.log(`Imported ${imported} entries from the Deno KV state`);
    }
  }
  return store;
}

function itemKey(context: string, pluginName: string, item: string): StateKey {
  return context === DEFAULT_CONTEXT ? [pluginName, item] : [context, pluginName, item];
}

export async function getItemState(context: string, pluginName: string, item: string): Promise<string | null> {
  const db = await openState();
  return db.get<string>(itemKey(context, pluginName, item)).value;
}

export async function setItemState(context: string, pluginName: string, item: string, value: string): Promise<void> {
  const db = await openState();
  db.set(itemKey(context, pluginName, item), value);
}

/** One item a context watches, as the config currently describes it. */
export type WatchedItem = { context: string; plugin: string; item: string };

/**
 * Forgets state for items the config no longer watches, once they have been gone for
 * {@linkcode ORPHAN_RETENTION_MS}. Renaming a source or dropping an item otherwise leaves its last
 * value behind forever. State that was already orphaned before the first sweep goes immediately.
 * Returns the keys collected.
 *
 * Only call this after the config has loaded: a parse failure that left every source unknown would
 * otherwise read as every item being orphaned at once.
 */
export async function collectOrphans(watched: WatchedItem[], now: number = Date.now()): Promise<StateKey[]> {
  const db = await openState();
  const live = new Set(watched.map(({ context, plugin, item }) => JSON.stringify(itemKey(context, plugin, item))));
  const collected: StateKey[] = [];

  for (const entry of db.list()) {
    if (entry.key[0] === SEEN_PREFIX) continue;

    const seenKey = [SEEN_PREFIX, ...entry.key];

    if (live.has(JSON.stringify(entry.key))) {
      db.set(seenKey, now);
      continue;
    }

    const seen = db.get<number>(seenKey);

    // The window is for state that was watched recently enough to be worth keeping through a source
    // being renamed or commented out. A key with no timestamp has never been watched while sweeping
    // was happening, so there is nothing to wait for — it predates this bookkeeping.
    if (typeof seen.value === 'number' && now - seen.value < ORPHAN_RETENTION_MS) continue;

    db.delete(entry.key);
    db.delete(seenKey);
    collected.push(entry.key);
  }

  return collected;
}

export function closeState(): void {
  store?.close();
  store = undefined;
}
