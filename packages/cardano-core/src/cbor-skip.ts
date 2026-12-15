import { Serialization } from '@laceio/cardano/core';

export const { CborMajorType } = Serialization;
export type CborMajorType = Serialization.CborMajorType;

/** The first byte of the item that ends an indefinite-length string, array or map. */
export const BREAK = 0xff;

/** The head of a CBOR data item: its initial byte and the argument bytes that follow it. */
export interface ItemHead {
  major: CborMajorType;
  /**
   * The value the head carries: an integer's value, a string's byte length, an
   * array's item count, a map's pair count, a tag's number, or a simple value's
   * code. `null` when the head announces an indefinite length, and for a break.
   * Exact below 2^53 only, so not the way to read a 64-bit integer or a float.
   */
  argument: number | null;
  /** The offset just past the head, where the item's content starts if it has any. */
  end: number;
}

/**
 * Reads the head of the data item starting at `at`, without looking at the
 * item's content.
 *
 * Throws when the head runs past the end of `bytes`, uses a reserved
 * additional-information value (28 to 30), or announces an indefinite length
 * on an integer or a tag.
 */
export function readHead(bytes: Uint8Array, at: number): ItemHead {
  if (at >= bytes.length) {
    throw new Error('CBOR item starts past the end of the data');
  }
  const major = (bytes[at] >> 5) as CborMajorType;
  const info = bytes[at] & 0x1f;
  if (info < 24) {
    return { major, argument: info, end: at + 1 };
  }
  if (info === 31) {
    if (
      major === CborMajorType.UnsignedInteger ||
      major === CborMajorType.NegativeInteger ||
      major === CborMajorType.Tag
    ) {
      throw new Error('CBOR integer or tag with an indefinite length');
    }
    return { major, argument: null, end: at + 1 };
  }
  if (info > 27) {
    throw new Error(`reserved CBOR additional information ${info}`);
  }
  const width = 1 << (info - 24);
  const end = at + 1 + width;
  if (end > bytes.length) {
    throw new Error('CBOR item head runs past the end of the data');
  }
  let argument = 0;
  for (let i = at + 1; i < end; i++) {
    argument = argument * 256 + bytes[i];
  }
  return { major, argument, end };
}

// What an indefinite-length collection expects next. A definite-length one
// holds the number of items it still expects instead.
const ARRAY_ITEM = -1;
const MAP_KEY = -2;
const MAP_VALUE = -3;

/**
 * The offset just past the data item starting at `at`, nested items included.
 *
 * Reads `bytes` in place: the upstream `CborReader` copies everything it has
 * not read yet each time it decodes a 16- or 32-bit argument, which makes
 * walking one large document quadratic in its size.
 *
 * Nesting depth is bounded by the length of `bytes` only, not by the call
 * stack: Plutus data in a block can nest arbitrarily deep.
 *
 * Checks structure only. Text is not checked to be UTF-8, and a simple value
 * below 32 written with a 1-byte argument passes.
 *
 * Throws when the item or anything nested in it runs past the end of `bytes`,
 * on a head `readHead` refuses, on a break anywhere but in place of an item of
 * an indefinite-length array or a key of an indefinite-length map, and on an
 * indefinite-length string holding anything but definite-length strings of
 * its own type.
 */
export function itemEnd(bytes: Uint8Array, at: number): number {
  // What each collection entered still expects, innermost last.
  const open: number[] = [];
  let next = at;
  do {
    const expected = open[open.length - 1];
    if (bytes[next] === BREAK && (expected === ARRAY_ITEM || expected === MAP_KEY)) {
      next++;
      open.pop();
    } else {
      if (bytes[next] === BREAK && expected === MAP_VALUE) {
        throw new Error('CBOR map key without a value');
      }
      const head = readHead(bytes, next);
      next = head.end;
      let opened: number | undefined;
      switch (head.major) {
        case CborMajorType.ByteString:
        case CborMajorType.Utf8String:
          next = head.argument === null ? chunksEnd(bytes, next, head.major) : next + head.argument;
          if (next > bytes.length) {
            throw new Error('CBOR string runs past the end of the data');
          }
          break;
        case CborMajorType.Array:
          opened = head.argument ?? ARRAY_ITEM;
          break;
        case CborMajorType.Map:
          opened = head.argument === null ? MAP_KEY : head.argument * 2;
          break;
        case CborMajorType.Tag:
          opened = 1;
          break;
        case CborMajorType.Simple:
          if (head.argument === null) {
            throw new Error('CBOR break where an item was expected');
          }
          break;
      }
      if (opened !== undefined && opened !== 0) {
        open.push(opened);
        continue;
      }
    }
    // The item just read may be the last of the collection it is in, which
    // then is itself an item just read.
    while (open.length > 0) {
      const last = open.length - 1;
      if (open[last] === MAP_KEY) {
        open[last] = MAP_VALUE;
      } else if (open[last] === MAP_VALUE) {
        open[last] = MAP_KEY;
      } else if (open[last] !== ARRAY_ITEM && --open[last] === 0) {
        open.pop();
        continue;
      }
      break;
    }
  } while (open.length > 0);
  return next;
}

// The offset just past the break that ends an indefinite-length string of type
// `major`, whose chunks start at `at`.
function chunksEnd(bytes: Uint8Array, at: number, major: CborMajorType): number {
  let next = at;
  while (bytes[next] !== BREAK) {
    const chunk = readHead(bytes, next);
    if (chunk.major !== major || chunk.argument === null) {
      throw new Error('CBOR indefinite-length string holds something other than strings of its type');
    }
    next = chunk.end + chunk.argument;
    if (next > bytes.length) {
      throw new Error('CBOR string runs past the end of the data');
    }
  }
  return next + 1;
}
