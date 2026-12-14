import { expect, test } from 'bun:test';
import SemverComparator from '../../../src/comparator/semver.ts';

const comparator = new SemverComparator();

test('semver comparator reports a newer release as updated', () => {
  expect(comparator.updated('v2.9.4', 'v2.10.0')).toEqual(true);
  expect(comparator.updated('2.9.4', '2.10.0')).toEqual(true);
});

test('semver comparator compares numerically, not lexically', () => {
  // A plain string comparison would rank v2.9.4 above v2.10.0.
  expect(comparator.updated('v2.10.0', 'v2.9.4')).toEqual(false);
});

test('semver comparator ignores an unchanged release', () => {
  expect(comparator.updated('v2.10.0', 'v2.10.0')).toEqual(false);
});

test('semver comparator treats a first sighting as an update', () => {
  expect(comparator.updated('', 'v2.10.0')).toEqual(true);
});

test('semver comparator ignores an empty read', () => {
  expect(comparator.updated('v2.10.0', '')).toEqual(false);
});

test('semver comparator handles prereleases', () => {
  expect(comparator.updated('v2.10.0-rc.1', 'v2.10.0')).toEqual(true);
  expect(comparator.updated('v2.10.0', 'v2.10.0-rc.1')).toEqual(false);
});

test('semver comparator falls back to equality for non-semver tags', () => {
  expect(comparator.updated('2024.05.01', '2024.06.01')).toEqual(true);
  expect(comparator.updated('2024.05.01', '2024.05.01')).toEqual(false);
  expect(comparator.updated('release-1.2.3', 'release-1.2.4')).toEqual(true);
});
