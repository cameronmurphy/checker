import { expect, test } from 'bun:test';
import { formatUuid, stampUuid, uuidFor } from '../../scripts/stamp-uuid.ts';

const machO = (): Uint8Array => {
  const bytes = new Uint8Array(32 + 72 + 24);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0xfeedfacf, true);
  view.setUint32(16, 2, true);
  view.setUint32(32, 0x19, true);
  view.setUint32(36, 72, true);
  view.setUint32(104, 0x1b, true);
  view.setUint32(108, 24, true);
  bytes.fill(0xaa, 112);
  return bytes;
};

test('stampUuid overwrites only the LC_UUID bytes', async () => {
  const bytes = machO();
  const uuid = await uuidFor('@camurphy/checker');
  stampUuid(bytes, uuid);

  expect(bytes.slice(112)).toEqual(uuid);
  expect(bytes.slice(0, 112)).toEqual(machO().slice(0, 112));
});

test('stampUuid refuses what is not a 64-bit Mach-O', () => {
  expect(() => stampUuid(new Uint8Array(64), new Uint8Array(16))).toThrow('not a thin 64-bit Mach-O');
});

test('stampUuid refuses a Mach-O without LC_UUID', () => {
  const bytes = machO();
  new DataView(bytes.buffer).setUint32(16, 1, true);
  expect(() => stampUuid(bytes, new Uint8Array(16))).toThrow('no LC_UUID');
});

test('stampUuid refuses a load command that runs off the end', () => {
  const bytes = machO();
  new DataView(bytes.buffer).setUint32(36, 4096, true);
  expect(() => stampUuid(bytes, new Uint8Array(16))).toThrow('malformed');
});

test('uuidFor is stable per name and distinct between names', async () => {
  const a = await uuidFor('@camurphy/checker');
  expect(a).toEqual(await uuidFor('@camurphy/checker'));
  expect(a).not.toEqual(await uuidFor('@camurphy/weight-loss-bot'));
  expect(a[6] >> 4).toEqual(5);
  expect(a[8] >> 6).toEqual(2);
});

test('formatUuid matches how dwarfdump prints it', () => {
  const uuid = Uint8Array.from([
    0x4c, 0x4c, 0x44, 0x14, 0x55, 0x55, 0x31, 0x44, 0xa1, 0xdd, 0x73, 0xd0, 0x70, 0x04, 0xc5, 0xfb,
  ]);
  expect(formatUuid(uuid)).toEqual('4C4C4414-5555-3144-A1DD-73D07004C5FB');
});
