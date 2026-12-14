import { expect, test } from 'bun:test';
import CaseInsensitiveComparator from '../../../src/comparator/case-insensitive.ts';

const comparator = new CaseInsensitiveComparator();

test('case-insensitive comparator reports differing content as updated', () => {
  expect(comparator.updated('20 Aug 2026', '21 Aug 2026')).toEqual(true);
});

test('case-insensitive comparator ignores a case-only change', () => {
  expect(comparator.updated('Wembley Stadium', 'WEMBLEY STADIUM')).toEqual(false);
  expect(comparator.updated('wembley stadium', 'Wembley Stadium')).toEqual(false);
});

test('case-insensitive comparator ignores unchanged content', () => {
  expect(comparator.updated('20 Aug 2026', '20 Aug 2026')).toEqual(false);
});

test('case-insensitive comparator treats a first sighting as an update', () => {
  expect(comparator.updated('', '20 Aug 2026')).toEqual(true);
});

test('case-insensitive comparator ignores an empty read', () => {
  // A failed scrape must not be reported as a change, nor overwrite good state.
  expect(comparator.updated('20 Aug 2026', '')).toEqual(false);
  expect(comparator.updated('', '')).toEqual(false);
});

test('case-insensitive comparator catches a reschedule that does not change length', () => {
  // The whole reason this exists: a length comparison misses same-length edits.
  const before = '20 Aug 2026, 21 Aug 2026, 22 Aug 2026';
  const after = '20 Aug 2026, 21 Aug 2026, 23 Aug 2026';
  expect(before.length).toEqual(after.length);
  expect(comparator.updated(before, after)).toEqual(true);
});

test('case-insensitive comparator catches a removal', () => {
  // A cancelled show shortens the string; a "grew longer" check would stay silent.
  expect(comparator.updated('20 Aug 2026, 21 Aug 2026', '20 Aug 2026')).toEqual(true);
});

test('case-insensitive comparator is case-insensitive across accented characters', () => {
  expect(comparator.updated('São Paulo', 'SÃO PAULO')).toEqual(false);
  // Accents still count as a real difference, unlike case.
  expect(comparator.updated('São Paulo', 'Sao Paulo')).toEqual(true);
});
