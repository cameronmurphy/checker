import { expect, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { decodeKey, decodeValue } from '../../../src/db/deno-kv.ts';
import { StateStore } from '../../../src/db/state.ts';

const hex = (text: string) => Uint8Array.from(text.match(/../g)!.map((byte) => Number.parseInt(byte, 16)));

// Written by Deno 2.9.9's KV and read back out of its SQLite file.
const ROWS: [string, string][] = [
  ['0267697468756200027475732f7475736400', 'ff10220676322e382e30'],
  ['0277727800026e706d000240686f7477697265642f7374696d756c757300', 'ff102205332e322e32'],
  ['02777278000270616765000268747470733a2f2f6578616d706c652e636f6d2f613f623d6300', 'ff102204636166e9'],
  ['02636865636b657200027465787400026e756c00ff696e7369646500', 'ff1063147400690063006b007300200013272000e5652c67'],
  ['02726f7474656e5f746f6d61746f657300026d6f7669657300', `ff1022ac02${'78'.repeat(300)}`],
  ['025f5f7365656e000267697468756200027475732f7475736400', 'ff104e000000c585317a42'],
  ['025f5f7365656e00027772780002696e7400', 'ff104954'],
];

const EXPECTED = [
  [['github', 'tus/tusd'], 'v2.8.0'],
  [['wrx', 'npm', '@hotwired/stimulus'], '3.2.2'],
  [['wrx', 'page', 'https://example.com/a?b=c'], 'café'],
  [['checker', 'text', 'nul\0inside'], 'ticks ✓ 日本'],
  [['rotten_tomatoes', 'movies'], 'x'.repeat(300)],
  [['__seen', 'github', 'tus/tusd'], 1_800_000_000_000],
  [['__seen', 'wrx', 'int'], 42],
];

function denoKvDatabase(rows: [string, string][] = ROWS): Database {
  const db = new Database(':memory:');
  db.run(`CREATE TABLE kv (
    k blob primary key, v blob not null, v_encoding integer not null, version integer not null,
    seq integer not null default 0, expiration_ms integer not null default -1
  ) without rowid`);

  const insert = db.query('INSERT INTO kv (k, v, v_encoding, version) VALUES (?, ?, 1, 1)');
  for (const [key, value] of rows) insert.run(hex(key), hex(value));

  return db;
}

test('Deno KV keys and values decode to what Deno wrote', () => {
  expect(ROWS.map(([key, value]) => [decodeKey(hex(key)), decodeValue(hex(value), 1)])).toEqual(EXPECTED);
});

test('a Deno KV key that is not all strings is refused', () => {
  expect(() => decodeKey(hex('02610021'))).toThrow('not a string');
});

test('a Deno KV value that is not a string or a number is refused', () => {
  expect(() => decodeValue(hex('ff1054'), 1)).toThrow('not a string or a number');
  expect(() => decodeValue(hex('0000000000000001'), 2)).toThrow('not V8 serialization');
});

test('state a Deno build left behind is imported once, and its table left alone', () => {
  const db = denoKvDatabase();
  const store = new StateStore(db);

  expect(store.importDenoKv()).toEqual(ROWS.length);
  expect(store.get(['github', 'tus/tusd']).value).toEqual('v2.8.0');
  expect(store.get(['__seen', 'github', 'tus/tusd']).value).toEqual(1_800_000_000_000);
  expect(store.list().length).toEqual(ROWS.length);

  store.delete(['github', 'tus/tusd']);

  expect(new StateStore(db).importDenoKv()).toEqual(null);
  expect(store.get(['github', 'tus/tusd']).value).toEqual(null);
  expect(db.query('SELECT count(*) AS count FROM kv').get()).toEqual({ count: ROWS.length });
});

test('a Deno KV row that cannot be read is skipped rather than stopping the import', () => {
  const errors = spyOn(console, 'error').mockImplementation(() => {});

  try {
    const store = new StateStore(denoKvDatabase([...ROWS.slice(0, 2), ['02610021', 'ff10220178']]));

    expect(store.importDenoKv()).toEqual(2);
    expect(errors.mock.calls.length).toEqual(1);
    expect(String(errors.mock.calls[0][0])).toContain('Skipped a Deno KV entry');
  } finally {
    errors.mockRestore();
  }
});

test('a state file with no Deno KV table has nothing to import', () => {
  expect(new StateStore(new Database(':memory:')).importDenoKv()).toEqual(null);
});
