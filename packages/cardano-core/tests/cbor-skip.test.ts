import { describe, it, expect } from 'vitest';
import { CborMajorType, itemEnd, readHead } from '../src/cbor-skip';

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replace(/\s/g, ''), 'hex'));

// Each case is one whole data item.
const ITEMS: [string, string][] = [
  ['unsigned integer in the initial byte', '17'],
  ['unsigned integer, 1-byte argument', '1818'],
  ['unsigned integer, 2-byte argument', '190100'],
  ['unsigned integer, 4-byte argument', '1a00010000'],
  ['unsigned integer, 8-byte argument', '1bffffffffffffffff'],
  ['negative integer', '3903e7'],
  ['empty byte string', '40'],
  ['byte string', '4401020304'],
  ['byte string, 1-byte length', '5818' + '00'.repeat(24)],
  ['byte string, 2-byte length', '590100' + 'ab'.repeat(256)],
  ['text string', '6449455446'],
  ['indefinite-length byte string', '5f42010243030405ff'],
  ['indefinite-length text string', '7f657374726561646d696e67ff'],
  ['empty array', '80'],
  ['array', '83010203'],
  ['nested arrays', '8301820203820405'],
  ['array, 1-byte length', '9818' + '00'.repeat(24)],
  ['indefinite-length array', '9f018202039f0405ffff'],
  ['empty indefinite-length array', '9fff'],
  ['empty map', 'a0'],
  ['map', 'a201020304'],
  ['map with collections as keys and values', 'a2820102a10304' + '6161' + '9f05ff'],
  ['indefinite-length map', 'bf6161019f02ffa0ff'],
  ['empty indefinite-length map', 'bfff'],
  ['indefinite-length maps as key and value of another', 'bf' + 'bf0102ff' + 'bfff' + 'ff'],
  ['indefinite-length string without chunks', '5fff'],
  ['indefinite-length string with an empty chunk', '7f60ff'],
  ['tag', 'c11a514b67b0'],
  ['tag with a 2-byte number', 'd9010283010203'],
  ['nested tags', 'd818d81843010203'],
  ['false', 'f4'],
  ['null', 'f6'],
  ['simple value, 1-byte argument', 'f8ff'],
  ['half-precision float', 'f93c00'],
  ['single-precision float', 'fa47c35000'],
  ['double-precision float', 'fb3ff199999999999a'],
  ['byte string whose content looks like a break', '41ff'],
  ['indefinite-length array holding a break-like byte string', '9f41ffff'],
];

describe('itemEnd', () => {
  it.each(ITEMS)('finds the end of a %s', (_name, hex) => {
    const item = bytes(hex);
    expect(itemEnd(item, 0)).toBe(item.length);
  });

  it.each(ITEMS)('stops at the end of a %s when more data follows', (_name, hex) => {
    const item = bytes(hex);
    const data = Uint8Array.from([0x01, 0x02, ...item, 0xff, 0x00, 0x83]);
    expect(itemEnd(data, 2)).toBe(2 + item.length);
  });

  it('reads a view at its own offsets', () => {
    const data = bytes('0102 83010203 0405');
    expect(itemEnd(data.subarray(2), 0)).toBe(4);
  });

  it('skips nesting deeper than the call stack allows', () => {
    const depth = 200_000;
    const data = new Uint8Array(depth + 1).fill(0x81);
    data[depth] = 0x00;
    expect(itemEnd(data, 0)).toBe(depth + 1);
  });

  it('skips tags nested deeper than the call stack allows', () => {
    const depth = 200_000;
    const data = new Uint8Array(depth + 1).fill(0xc1);
    data[depth] = 0x00;
    expect(itemEnd(data, 0)).toBe(depth + 1);
  });

  it.each([
    ['a byte string cut short', '5820' + '00'.repeat(10)],
    ['an array missing an item', '830102'],
    ['a map missing a value', 'a101'],
    ['an indefinite-length array without its break', '9f0102'],
    ['an indefinite-length string without its break', '5f420102'],
    ['a head cut short', '1901'],
    ['a tag without content', 'c1'],
    ['a length far beyond the data', '5b0020000000000000' + '00'.repeat(4)],
  ])('throws on %s', (_name, hex) => {
    expect(() => itemEnd(bytes(hex), 0)).toThrow();
  });

  it.each([
    ['at the start', 'ff'],
    ['inside a definite-length array', '82ff00'],
    ['after a tag', 'c1ff'],
    ['inside a definite-length array nested in an indefinite-length one', '9f8201ffff'],
    ['as a map value', 'a101ff'],
  ])('throws on a break %s', (_name, hex) => {
    expect(() => itemEnd(bytes(hex), 0)).toThrow('break');
  });

  it.each([
    ['alone', 'bf00ff'],
    ['after a whole pair', 'bf010200ff'],
    ['in a nested map', '81bf01bf00ffff'],
  ])('throws on an indefinite-length map with a key that has no value, %s', (_name, hex) => {
    expect(() => itemEnd(bytes(hex), 0)).toThrow('map key without a value');
  });

  it.each([
    ['an integer', '5f00ff'],
    ['an indefinite-length string', '5f5fffff'],
    ['a byte string in a text string', '7f4101ff'],
    ['a text string in a byte string', '5f6161ff'],
    ['an array', '5f80ff'],
  ])('throws on an indefinite-length string holding %s', (_name, hex) => {
    expect(() => itemEnd(bytes(hex), 0)).toThrow('strings of its type');
  });

  it('throws on a chunk that runs past the end of the data', () => {
    expect(() => itemEnd(bytes('5f4401'), 0)).toThrow('past the end');
  });

  it('throws when asked to start past the end', () => {
    expect(() => itemEnd(bytes('00'), 1)).toThrow();
  });

  // Followed by enough bytes to be the argument a reserved value would announce.
  it.each(['1c', '1d', '1e'])('throws on the reserved additional-information value in %s', (initial) => {
    expect(() => itemEnd(bytes(initial + '00'.repeat(64)), 0)).toThrow('reserved');
  });
});

describe('readHead', () => {
  it.each(['1c', '5d', '9e'])('throws on the reserved additional-information value in %s', (initial) => {
    expect(() => readHead(bytes(initial + '00'.repeat(64)), 0)).toThrow('reserved');
  });

  it.each<[string, string, CborMajorType, number | null, number]>([
    ['an integer in the initial byte', '17', CborMajorType.UnsignedInteger, 23, 1],
    ['a 1-byte argument', '1818', CborMajorType.UnsignedInteger, 24, 2],
    ['a 2-byte argument', '19ffff', CborMajorType.UnsignedInteger, 0xffff, 3],
    ['a 4-byte argument', '1affffffff', CborMajorType.UnsignedInteger, 0xffffffff, 5],
    ['an 8-byte argument', '1b001fffffffffffff', CborMajorType.UnsignedInteger, Number.MAX_SAFE_INTEGER, 9],
    ['a negative integer', '3903e7', CborMajorType.NegativeInteger, 999, 3],
    ['a byte string', '5820', CborMajorType.ByteString, 32, 2],
    ['a text string', '64', CborMajorType.Utf8String, 4, 1],
    ['an array', '9818', CborMajorType.Array, 24, 2],
    ['a map', 'a2', CborMajorType.Map, 2, 1],
    ['a tag', 'd90102', CborMajorType.Tag, 258, 3],
    ['true', 'f5', CborMajorType.Simple, 21, 1],
    ['an indefinite-length byte string', '5f', CborMajorType.ByteString, null, 1],
    ['an indefinite-length text string', '7f', CborMajorType.Utf8String, null, 1],
    ['an indefinite-length array', '9f', CborMajorType.Array, null, 1],
    ['an indefinite-length map', 'bf', CborMajorType.Map, null, 1],
    ['a break', 'ff', CborMajorType.Simple, null, 1],
  ])('reads %s', (_name, hex, major, argument, end) => {
    // Content after the head must not be needed.
    expect(readHead(bytes(hex), 0)).toEqual({ major, argument, end });
  });

  it('reads at an offset', () => {
    expect(readHead(bytes('0000 190100'), 2)).toEqual({ major: CborMajorType.UnsignedInteger, argument: 256, end: 5 });
  });

  it.each([
    ['a head cut short', '1a0000'],
    ['an offset past the end', ''],
    ['an indefinite-length unsigned integer', '1f'],
    ['an indefinite-length negative integer', '3f'],
    ['an indefinite-length tag', 'df'],
  ])('throws on %s', (_name, hex) => {
    expect(() => readHead(bytes(hex), 0)).toThrow();
  });
});
