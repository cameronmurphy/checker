const KEY_STRING = 0x02;
const V8_ENCODING = 1;

const V8_ONE_BYTE_STRING = 0x22;
const V8_TWO_BYTE_STRING = 0x63;
const V8_UTF8_STRING = 0x53;
const V8_DOUBLE = 0x4e;
const V8_INT32 = 0x49;
const V8_PADDING = 0x00;

export function decodeKey(bytes: Uint8Array): string[] {
  const parts: string[] = [];
  let offset = 0;

  while (offset < bytes.length) {
    const tag = bytes[offset++];

    if (tag !== KEY_STRING) {
      throw new Error(`key part of type 0x${tag.toString(16)} is not a string`);
    }

    const part: number[] = [];

    while (true) {
      if (offset >= bytes.length) throw new Error('key part is not terminated');

      const byte = bytes[offset++];

      if (byte === 0x00) {
        if (bytes[offset] === 0xff) {
          part.push(0x00);
          offset++;
          continue;
        }

        break;
      }

      part.push(byte);
    }

    parts.push(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(part)));
  }

  return parts;
}

export function decodeValue(bytes: Uint8Array, encoding: number): string | number {
  if (encoding !== V8_ENCODING) {
    throw new Error(`value encoding ${encoding} is not V8 serialization`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  const varint = (): number => {
    let result = 0;
    let shift = 0;

    while (true) {
      if (offset >= bytes.length) throw new Error('value ends inside a varint');

      const byte = bytes[offset++];
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
    }
  };

  const take = (length: number): Uint8Array => {
    if (offset + length > bytes.length) throw new Error('value is shorter than its length says');

    const slice = bytes.subarray(offset, offset + length);
    offset += length;
    return slice;
  };

  if (bytes[offset++] !== 0xff) throw new Error('value has no V8 serialization header');
  varint();

  while (bytes[offset] === V8_PADDING) offset++;

  const tag = bytes[offset++];

  switch (tag) {
    case V8_ONE_BYTE_STRING:
      return String.fromCharCode(...take(varint()));
    case V8_TWO_BYTE_STRING:
      return new TextDecoder('utf-16le').decode(take(varint()));
    case V8_UTF8_STRING:
      return new TextDecoder('utf-8', { fatal: true }).decode(take(varint()));
    case V8_DOUBLE: {
      const value = view.getFloat64(offset, true);
      take(8);
      return value;
    }
    case V8_INT32: {
      const zigzag = varint();
      return zigzag % 2 === 0 ? zigzag / 2 : -(zigzag + 1) / 2;
    }
    default:
      throw new Error(`value of V8 type 0x${tag?.toString(16)} is not a string or a number`);
  }
}
