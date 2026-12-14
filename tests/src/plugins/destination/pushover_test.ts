import { expect, test } from 'bun:test';
import PushoverDestination from '../../../../src/plugins/destination/pushover.ts';
import { stubFetch } from '../../../fetch.ts';

async function sent(config: Record<string, unknown>): Promise<Record<string, unknown>> {
  const plugin = new PushoverDestination();
  plugin.setConfig(plugin.getSchema().parse({ token: 'app-token', user_key: 'user-key', ...config }));

  const fetchStub = stubFetch(() => Promise.resolve(new Response('{"status":1}')));

  try {
    expect(await plugin.notify('Tickets available')).toEqual(true);
    return JSON.parse(fetchStub.mock.calls[0][1]?.body as string);
  } finally {
    fetchStub.mockRestore();
  }
}

test('pushover destination sends the configured priority', async () => {
  expect((await sent({ priority: 1 })).priority).toEqual(1);
  expect((await sent({ priority: -2 })).priority).toEqual(-2);
});

test('pushover destination leaves priority to Pushover when unset', async () => {
  expect('priority' in (await sent({}))).toEqual(false);
});

test('pushover destination rejects priorities it cannot send', () => {
  const schema = new PushoverDestination().getSchema();

  for (const priority of [2, -3, 1.5]) {
    expect(schema.safeParse({ token: 'app-token', user_key: 'user-key', priority }).success).toEqual(false);
  }
});
