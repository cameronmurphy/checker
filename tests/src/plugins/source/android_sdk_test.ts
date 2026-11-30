import { AndroidSdkSource } from '../../../../src/plugins/source/android_sdk.ts';
import * as mock from '@std/testing/mock';
import { assertEquals } from '@std/assert';

function platform(path: string, apiLevel: string, codename?: string): string {
  const codenameTag = codename === undefined ? '' : `<codename>${codename}</codename>`;

  return `<remotePackage path="platforms;${path}">
    <type-details xsi:type="sdk:platformDetailsType"><api-level>${apiLevel}</api-level>${codenameTag}</type-details>
    <channelRef ref="channel-0"/>
  </remotePackage>`;
}

function repository(...packages: string[]): string {
  return `<?xml version='1.0' encoding='utf-8'?>
<sdk:sdk-repository xmlns:sdk="http://schemas.android.com/sdk/android/repo/repository2/03" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <channel id="channel-0">stable</channel>
  ${packages.join('\n')}
</sdk:sdk-repository>`;
}

const INDEX = repository(
  platform('android-37.1', '37.1', ''),
  platform('android-37.2-beta3', '37.1', 'DEV'),
  platform('android-CANARY', '37.1', 'CANARY'),
  platform('android-canary-20261104', '37.1', 'CinnamonBun'),
  platform('android-37.2', '37.2', ''),
  platform('android-36-ext19', '36x'),
  platform('android-36.1', '36.1', ''),
  platform('android-36', '36'),
  platform('android-UpsideDownCake', '33', 'UpsideDownCake'),
  platform('android-37.0', '37.0', ''),
  platform('android-9', '9'),
  '<remotePackage path="build-tools;37.0.0"><type-details xsi:type="generic:genericDetailsType"/></remotePackage>',
);

function source(items: string[] = ['latest']): AndroidSdkSource {
  const plugin = new AndroidSdkSource();
  plugin.setConfig({ interval: 3600, items });
  return plugin;
}

async function read(item: string, body = INDEX, status = 200): Promise<string> {
  const fetchStub = mock.stub(globalThis, 'fetch', () => Promise.resolve(new Response(body, { status })));

  try {
    return await source([item]).read(item);
  } finally {
    fetchStub.restore();
  }
}

Deno.test('android sdk source picks the newest stable platform', async () => {
  assertEquals(await read('latest'), '37.2');
});

Deno.test('android sdk source follows a single API level', async () => {
  assertEquals(await read('36'), '36.1');
  assertEquals(await read('37'), '37.2');
});

Deno.test('android sdk source reads a whole API level as its .0 release', async () => {
  assertEquals(await read('35', repository(platform('android-35', '35'), platform('android-35-ext15', '35x'))), '35.0');
});

Deno.test('android sdk source ignores previews even when they are the only release', async () => {
  assertEquals(await read('38', repository(platform('android-38.0-beta1', '37.2', 'DEV'))), '');
  assertEquals(await read('latest', repository(platform('android-38', '38', 'Baklava'))), '');
});

Deno.test('android sdk source compares minor levels numerically', async () => {
  const body = repository(platform('android-37.2', '37.2', ''), platform('android-37.10', '37.10', ''));
  assertEquals(await read('latest', body), '37.10');
});

Deno.test('android sdk source returns nothing when the request fails', async () => {
  assertEquals(await read('latest', '', 503), '');
});

Deno.test('android sdk source notifies only on a higher version', () => {
  const plugin = source();

  assertEquals(plugin.updated('', '37.2'), true);
  assertEquals(plugin.updated('37.1', '37.2'), true);
  assertEquals(plugin.updated('37.2', '38.0'), true);
  assertEquals(plugin.updated('37.9', '37.10'), true);
  assertEquals(plugin.updated('37.2', '37.2'), false);
  assertEquals(plugin.updated('37.2', '37.1'), false);
  assertEquals(plugin.updated('37.2', ''), false);
});

Deno.test('android sdk source names the new and previous versions', () => {
  const plugin = source();

  assertEquals(plugin.message('', '37.2', 'latest'), 'Android SDK platform: first seen stable version is 37.2');
  assertEquals(plugin.message('37.1', '37.2', 'latest'), 'Android SDK platform: new stable version 37.2 (was 37.1)');
  assertEquals(
    plugin.message('37.2', '38.0', 'latest'),
    'Android SDK platform: new stable version 38.0, a new API level (was 37.2)',
  );
  assertEquals(plugin.message('37.1', '37.2', '37'), 'Android SDK platform 37: new stable version 37.2 (was 37.1)');
});

Deno.test('android sdk source defaults to the latest platform and rejects other items', () => {
  const schema = source().getSchema();

  assertEquals(schema.parse({}).items, ['latest']);

  for (const items of [['latest'], ['37']]) {
    assertEquals(schema.safeParse({ items }).success, true);
  }

  for (const items of [['37.1'], ['android-37'], ['stable'], [''], []]) {
    assertEquals(schema.safeParse({ items }).success, false);
  }
});
