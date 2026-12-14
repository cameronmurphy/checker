import { expect, test } from 'bun:test';
import { collectOrphans, getItemState, openState, setItemState } from '../../../src/db/state.ts';
import { setup, tearDown } from '../../mocks.ts';

test('the default context reads and writes the pre-context key shape', async () => {
  setup();

  try {
    // Written the way checker did before contexts existed.
    const db = await openState();
    await db.set(['legacy_source', 'item-a'], 'v1');

    // The default context must find it, or upgrading re-reports everything as first seen.
    expect(await getItemState('default', 'legacy_source', 'item-a')).toEqual('v1');

    await setItemState('default', 'legacy_source', 'item-b', 'v2');
    expect((await db.get<string>(['legacy_source', 'item-b'])).value).toEqual('v2');
  } finally {
    tearDown();
  }
});

test('two contexts watching the same plugin and item keep separate state', async () => {
  setup();

  try {
    await setItemState('default', 'shared_source', 'nginx', 'from-default');
    await setItemState('myapp', 'shared_source', 'nginx', 'from-myapp');

    expect(await getItemState('default', 'shared_source', 'nginx')).toEqual('from-default');
    expect(await getItemState('myapp', 'shared_source', 'nginx')).toEqual('from-myapp');

    // A context that has never seen the item reads null, so it notifies on its own schedule
    // rather than inheriting another context's history.
    expect(await getItemState('other', 'shared_source', 'nginx')).toEqual(null);
  } finally {
    tearDown();
  }
});

test('a named context does not collide with the default context key space', async () => {
  setup();

  try {
    const db = await openState();
    await setItemState('myapp', 'keyspace_source', 'x', 'named');

    expect((await db.get<string>(['keyspace_source', 'x'])).value).toEqual(null);
    expect((await db.get<string>(['myapp', 'keyspace_source', 'x'])).value).toEqual('named');
  } finally {
    tearDown();
  }
});

const HOUR = 60 * 60 * 1000;
const START = 1_800_000_000_000;

test('orphaned state is forgotten only after it has been gone for the retention window', async () => {
  setup();

  try {
    await setItemState('wrx', 'npm', 'kept', 'v1');
    await setItemState('wrx', 'npm', 'dropped', 'v1');

    const watched = [
      { context: 'wrx', plugin: 'npm', item: 'kept' },
      { context: 'wrx', plugin: 'npm', item: 'dropped' },
    ];

    // Both watched, so both are recorded and the window starts from here.
    await collectOrphans(watched, START);

    const live = [watched[0]];
    const early = await collectOrphans(live, START + 47 * HOUR).then((keys) => keys.map((key) => key.join('/')));

    expect(early.includes('wrx/npm/dropped')).toEqual(false);
    expect(await getItemState('wrx', 'npm', 'dropped')).toEqual('v1');

    // Other tests in this file share the one state database, so assert on what happened to these
    // two items rather than on the whole collected list.
    const collected = await collectOrphans(live, START + 49 * HOUR).then((keys) => keys.map((key) => key.join('/')));

    expect(collected.includes('wrx/npm/dropped')).toEqual(true);
    expect(collected.includes('wrx/npm/kept')).toEqual(false);
    expect(await getItemState('wrx', 'npm', 'dropped')).toEqual(null);
    expect(await getItemState('wrx', 'npm', 'kept')).toEqual('v1');
  } finally {
    tearDown();
  }
});

test('an item that comes back before the window closes keeps its history', async () => {
  setup();

  try {
    await setItemState('wrx', 'npm', 'flaky', 'v1');
    const watched = [{ context: 'wrx', plugin: 'npm', item: 'flaky' }];

    // Commented out of the config, then restored: the clock resets, so it never notifies again
    // as first seen.
    await collectOrphans(watched, START);
    await collectOrphans([], START + 20 * HOUR);
    await collectOrphans(watched, START + 40 * HOUR);
    await collectOrphans([], START + 41 * HOUR);

    const collected = await collectOrphans([], START + 80 * HOUR).then((keys) => keys.map((key) => key.join('/')));

    // 80 hours after it first appeared, but only 39 since it was last watched.
    expect(collected.includes('wrx/npm/flaky')).toEqual(false);
    expect(await getItemState('wrx', 'npm', 'flaky')).toEqual('v1');
  } finally {
    tearDown();
  }
});

test('collecting handles the default context key shape and leaves its bookkeeping behind', async () => {
  setup();

  try {
    await setItemState('default', 'github', 'tus/tusd', 'v1');

    // Never recorded as watched, so it predates the bookkeeping and goes on the first sweep
    // rather than waiting out a window it was never inside.
    const collected = await collectOrphans([], START).then((keys) => keys.map((key) => key.join('/')));

    // The two-element key the default context uses, not 'default/github/tus/tusd'.
    expect(collected.includes('github/tus/tusd')).toEqual(true);
    expect(await getItemState('default', 'github', 'tus/tusd')).toEqual(null);

    // Nothing of the collected item is left, including the timestamp that tracked it.
    const db = await openState();
    const remaining = [];
    for (const entry of db.list()) remaining.push(entry.key.join('/'));
    expect(remaining.filter((key) => key.includes('tus/tusd'))).toEqual([]);
  } finally {
    tearDown();
  }
});
