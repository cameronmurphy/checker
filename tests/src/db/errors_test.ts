import { expect, spyOn, test } from 'bun:test';
import {
  captureErrors,
  listErrors,
  listUnownedErrors,
  recordError,
  resetErrors,
  runWithErrorContext,
  setOwnedErrorContexts,
  suppressErrorRecording,
} from '../../../src/db/errors.ts';

test('recorded errors carry the context of the check that logged them', async () => {
  resetErrors();

  await runWithErrorContext('wrx', () => {
    recordError('wrx blew up');
    return Promise.resolve();
  });
  recordError('unattributed');

  expect(listErrors('wrx').map((entry) => entry.text)).toEqual(['wrx blew up']);
  expect(listErrors().length).toEqual(2);
});

test('attribution holds when checks overlap', async () => {
  resetErrors();

  await Promise.all([
    runWithErrorContext('slow', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      recordError('failure in slow');
    }),
    runWithErrorContext('fast', () => {
      recordError('failure in fast');
      return Promise.resolve();
    }),
  ]);

  expect(listErrors('slow').map((entry) => entry.text)).toEqual(['failure in slow']);
  expect(listErrors('fast').map((entry) => entry.text)).toEqual(['failure in fast']);
});

test('unowned listing excludes contexts that report their own errors', async () => {
  resetErrors();
  setOwnedErrorContexts(['wrx']);

  await runWithErrorContext('wrx', () => {
    recordError('claimed failure');
    return Promise.resolve();
  });
  await runWithErrorContext('theme', () => {
    recordError('spare failure');
    return Promise.resolve();
  });
  recordError('unattributed failure');

  const texts = listUnownedErrors().map((entry) => entry.text);
  expect(texts.includes('claimed failure')).toEqual(false);
  expect(texts.includes('spare failure')).toEqual(true);
  expect(texts.includes('unattributed failure')).toEqual(true);
});

test('multi-line output is recorded as a single line', () => {
  resetErrors();

  recordError('Config reload failed: [\n  {\n    "code": "invalid_type"\n  }\n]');

  const [entry] = listErrors();
  expect(entry.text.includes('\n')).toEqual(false);
  expect(entry.text).toContain('invalid_type');
});

test('oversized output is truncated', () => {
  resetErrors();

  recordError('x'.repeat(2000));

  expect(listErrors()[0].text.length).toEqual(500);
});

test('the buffer keeps only the most recent entries', () => {
  resetErrors();

  for (let i = 0; i < 60; i++) recordError(`failure ${i}`);

  const entries = listErrors();
  expect(entries.length).toEqual(50);
  expect(entries[0].text).toEqual('failure 10');
  expect(entries[49].text).toEqual('failure 59');
});

test('suppressed recording keeps delivery failures out of the buffer', async () => {
  resetErrors();

  await suppressErrorRecording(() => {
    recordError('Destination log_file failed: permission denied');
    return Promise.resolve();
  });

  expect(listErrors().length).toEqual(0);
});

test('captureErrors records what plugins log without changing their behaviour', () => {
  resetErrors();
  const logged: unknown[][] = [];
  const stub = spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args));

  try {
    captureErrors();
    console.error('Failed to fetch the Node.js release index: Service Unavailable');
  } finally {
    stub.mockRestore();
  }

  expect(logged.length).toEqual(1);
  expect(listErrors()[0].text).toContain('Node.js release index');
});
