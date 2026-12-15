import { Serialization } from '@cardano-sdk/core';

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

/**
 * The offset just past the data item starting at `at`, nested items included.
 *
 * Reads `bytes` in place: the upstream `CborReader` copies everything it has
 * not read yet on each read, which makes walking one large document quadratic
 * in its size.
 *
 * Nesting depth is bounded by the length of `bytes` only, not by the call
 * stack: Plutus data in a block can nest arbitrarily deep.
 *
 * Throws when the item runs past the end of `bytes`, and when `at` holds a
 * break rather than an item.
 */
const INDEFINITE = -1;

export function itemEnd(bytes: Uint8Array, at: number): number {
  // Items still to read in each collection entered, innermost last.
  const open: number[] = [];
  let next = at;
  do {
    if (open.length > 0 && open[open.length - 1] === INDEFINITE && bytes[next] === BREAK) {
      next++;
      open.pop();
    } else {
      const head = readHead(bytes, next);
      next = head.end;
      let opened: number | undefined;
      switch (head.major) {
        case CborMajorType.ByteString:
        case CborMajorType.Utf8String:
          if (head.argument === null) {
            opened = INDEFINITE;
          } else {
            next += head.argument;
            if (next > bytes.length) {
              throw new Error('CBOR string runs past the end of the data');
            }
          }
          break;
        case CborMajorType.Array:
          opened = head.argument ?? INDEFINITE;
          break;
        case CborMajorType.Map:
          opened = head.argument === null ? INDEFINITE : head.argument * 2;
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
    while (open.length > 0 && open[open.length - 1] !== INDEFINITE && --open[open.length - 1] === 0) {
      open.pop();
    }
  } while (open.length > 0);
  return next;
}
