import { expect, test } from 'bun:test';
import SemverMajorComparator from '../../../src/comparator/semver-major.ts';

const comparator = new SemverMajorComparator();

test('semver major comparator reports a new major as updated', () => {
  expect(comparator.updated('57.0.26', '58.0.0')).toEqual(true);
  expect(comparator.updated('v2.9.4', 'v3.0.0')).toEqual(true);
});

test('semver major comparator ignores minors and patches', () => {
  expect(comparator.updated('57.0.26', '57.0.27')).toEqual(false);
  expect(comparator.updated('57.0.26', '57.1.0')).toEqual(false);
  expect(comparator.updated('57.0.26', '57.0.26')).toEqual(false);
});

test('semver major comparator ignores a major going backwards', () => {
  // An unpublish moving a dist-tag back a major isn't a release to notify about.
  expect(comparator.updated('58.0.0', '57.0.26')).toEqual(false);
});

test('semver major comparator counts a prerelease of the next major', () => {
  expect(comparator.updated('57.0.26', '58.0.0-rc.1')).toEqual(true);
  expect(comparator.updated('57.0.26', '57.1.0-rc.1')).toEqual(false);
});

test('semver major comparator treats a first sighting as an update', () => {
  expect(comparator.updated('', '57.0.26')).toEqual(true);
});

test('semver major comparator ignores an empty read', () => {
  expect(comparator.updated('57.0.26', '')).toEqual(false);
});

test('semver major comparator falls back to equality for non-semver tags', () => {
  expect(comparator.updated('2024.05.01', '2024.06.01')).toEqual(true);
  expect(comparator.updated('2024.05.01', '2024.05.01')).toEqual(false);
  expect(comparator.updated('nightly', 'nightly-2')).toEqual(true);
});
