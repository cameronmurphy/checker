import { expect, test } from 'bun:test';
import selfUpdate, { exercise } from '../../../src/cli/self-update.ts';

test('self-update refuses to touch anything when checker is running from source', async () => {
  // process.execPath is the bun binary here, and the tests run exactly that way, so this is the
  // guard doing its job rather than a mock of it.
  await expect(selfUpdate()).rejects.toThrow('running from source');
});

test('self-update says so when the downloaded binary will not run', async () => {
  await expect(exercise('/nonexistent/checker')).rejects.toThrow('The downloaded binary would not run');
});

test('self-update accepts a binary that runs', async () => {
  // Whatever is running these tests answers --version, which is all the check asks of a download.
  await exercise(process.execPath);
});
