import { expect, test } from 'bun:test';
import { JsonSource } from '../../../../src/plugins/source/json.ts';
import { stubFetch } from '../../../fetch.ts';

const ISS = 'http://api.open-notify.org/iss-now.json';
const POSITION = `${ISS}#/iss_position`;
const BODY =
  '{"message": "success", "iss_position": {"longitude": "14.7064", "latitude": "-29.4234"}, ' +
  '"timestamp": 1786582877}';

type Comparator = 'case_insensitive' | 'int' | 'semver';

function source(items: string[] = [POSITION], comparator: Comparator = 'case_insensitive'): JsonSource {
  const plugin = new JsonSource();
  plugin.setConfig({ interval: 3600, items, comparator });
  return plugin;
}

async function read(item: string, body = BODY, status = 200): Promise<string> {
  const plugin = source([item]);
  const fetchStub = stubFetch(() => Promise.resolve(new Response(body, { status })));

  try {
    return await plugin.read(item);
  } finally {
    fetchStub.mockRestore();
  }
}

test('json source stores the value the pointer addresses', async () => {
  expect(await read(`${ISS}#/timestamp`)).toEqual('1786582877');
  expect(await read(`${ISS}#/message`)).toEqual('success');
  expect(await read(`${ISS}#/iss_position/latitude`)).toEqual('-29.4234');
});

test('json source keeps a subtree as one value, in a stable order', async () => {
  const expected = '{"latitude":"-29.4234","longitude":"14.7064"}';

  expect(await read(POSITION)).toEqual(expected);

  // The document says longitude first; a server reordering its keys is not a change worth reporting.
  const reordered = '{"iss_position": {"latitude": "-29.4234", "longitude": "14.7064"}}';
  expect(await read(POSITION, reordered)).toEqual(expected);
});

test('json source takes the leading slash as optional, and indexes arrays', async () => {
  expect(await read(`${ISS}#iss_position/latitude`)).toEqual('-29.4234');
  expect(await read(`${ISS}#/people/1/name`, '{"people": [{"name": "Oleg"}, {"name": "Sunita"}]}')).toEqual('Sunita');
});

test('json source unescapes a key that contains a slash or a tilde', async () => {
  expect(await read(`${ISS}#/a~1b`, '{"a/b": "slash"}')).toEqual('slash');
  expect(await read(`${ISS}#/a~0b`, '{"a~b": "tilde"}')).toEqual('tilde');
  expect(await read(`${ISS}#/first name`, '{"first name": "Oleg"}')).toEqual('Oleg');
});

test('json source stores the whole document when no pointer narrows it', async () => {
  expect(await read(ISS, '{"b": 2, "a": 1}')).toEqual('{"a":1,"b":2}');
});

test('json source returns nothing rather than a value when the read cannot be trusted', async () => {
  expect(await read(POSITION, BODY, 503)).toEqual('');
  expect(await read(POSITION, '<html>down for maintenance</html>')).toEqual('');
  expect(await read(`${ISS}#/iss_speed`)).toEqual('');
  expect(await read(`${ISS}#/message/nested`)).toEqual('');
});

test('json source refuses a value too big to belong in state', async () => {
  const wide = JSON.stringify({ items: Array.from({ length: 200 }, (_, index) => `item-${index}`) });

  expect(await read(`${ISS}#/items`, wide)).toEqual('');
  expect(await read(`${ISS}#/items/0`, wide)).toEqual('item-0');
});

test('json source notifies on any change by default', () => {
  const plugin = source();

  expect(plugin.updated('', '{"latitude":"1"}')).toEqual(true);
  expect(plugin.updated('{"latitude":"1"}', '{"latitude":"2"}')).toEqual(true);
  expect(plugin.updated('{"latitude":"1"}', '{"latitude":"1"}')).toEqual(false);
});

test('json source can hold out for a climbing value instead', () => {
  expect(source([POSITION], 'semver').updated('1.2.3', '1.2.4')).toEqual(true);
  expect(source([POSITION], 'semver').updated('1.2.4', '1.2.3')).toEqual(false);
  expect(source([POSITION], 'int').updated('41', '42')).toEqual(true);
  expect(source([POSITION], 'int').updated('42', '41')).toEqual(false);
});

test('json source names the document and the path it watched in messages', () => {
  const plugin = source();

  expect(plugin.message('', '{"latitude":"-29.4234"}', POSITION)).toEqual(
    'iss-now.json#/iss_position: first seen value is {"latitude":"-29.4234"}',
  );
  expect(plugin.message('12.0', '13.0', `${ISS}#/iss_position/latitude`)).toEqual(
    'iss-now.json#/iss_position/latitude: 13.0 (was 12.0)',
  );
});

test('json source rejects items that are not URLs', () => {
  const schema = source().getSchema();

  expect(schema.safeParse({ interval: 3600, items: [POSITION] }).success).toEqual(true);
  expect(schema.safeParse({ interval: 3600, items: ['iss-now.json#/iss_position'] }).success).toEqual(false);
  expect(schema.safeParse({ interval: 3600, items: [] }).success).toEqual(false);
});

test('json source defaults the comparator when the config omits it', () => {
  const parsed = new JsonSource().getSchema().parse({ interval: 3600, items: [POSITION] });

  expect(parsed.comparator).toEqual('case_insensitive');
});
