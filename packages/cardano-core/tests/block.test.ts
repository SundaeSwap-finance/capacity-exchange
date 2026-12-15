import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { blake2b } from '@cardano-sdk/crypto';
import { HexBlob } from '@cardano-sdk/util';
import { CborWriter, parseBlock } from '../src';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex');

interface TxParts {
  body: Uint8Array;
  witnessSet: Uint8Array;
  auxiliaryData?: Uint8Array;
  isValid: boolean;
}

const EMPTY_WITNESS_SET = bytes('a0');
// { 1: "abc" }
const METADATA = bytes('a10163616263');

/** A body spending output 0 of the transaction whose id is `seed` repeated, paying 1 ADA to a key address. */
function txBody(seed: number): Uint8Array {
  const writer = new CborWriter();
  writer.writeStartMap(3);
  writer.writeInt(0).writeStartArray(1).writeStartArray(2);
  writer.writeByteString(new Uint8Array(32).fill(seed)).writeInt(0);
  writer.writeInt(1).writeStartArray(1).writeStartArray(2);
  writer.writeByteString(Uint8Array.from([0x61, ...new Uint8Array(28).fill(seed)])).writeInt(1_000_000);
  writer.writeInt(2).writeInt(170_000);
  return writer.encode();
}

function tx(seed: number, overrides: Partial<TxParts> = {}): TxParts {
  return { body: txBody(seed), witnessSet: EMPTY_WITNESS_SET, isValid: true, ...overrides };
}

// A header body starts with the block number and slot.
const HEADER_BODY = new CborWriter()
  .writeStartArray(3)
  .writeInt(1234)
  .writeInt(567_890)
  .writeByteString(new Uint8Array(32))
  .encode();
const HEADER_SIGNATURE = new Uint8Array(64).fill(7);
// header = [header_body, body_signature]
const HEADER = new CborWriter()
  .writeStartArray(2)
  .writeEncodedValue(HEADER_BODY)
  .writeByteString(HEADER_SIGNATURE)
  .encode();

interface BlockOptions {
  /** Wraps the block as `[era, block]`. */
  era?: number;
  /** Writes the transaction arrays with an indefinite length. */
  indefinite?: boolean;
}

function wrap(block: Uint8Array, era?: number): Uint8Array {
  if (era === undefined) {
    return block;
  }
  return new CborWriter().writeStartArray(2).writeInt(era).writeEncodedValue(block).encode();
}

function startArray(writer: CborWriter, length: number, indefinite?: boolean) {
  writer.writeStartArray(indefinite ? undefined : length);
}

function endArray(writer: CborWriter, indefinite?: boolean) {
  if (indefinite) {
    writer.writeEndArray();
  }
}

/** [header, [[* [body, witness_set, auxiliary_data / nil, is_valid]], nil, nil]] */
function dijkstraBlock(headerBytes: Uint8Array, txs: TxParts[], { era, indefinite }: BlockOptions = {}): Uint8Array {
  const writer = new CborWriter();
  writer.writeStartArray(2).writeEncodedValue(headerBytes);
  writer.writeStartArray(3);
  startArray(writer, txs.length, indefinite);
  for (const { body, witnessSet, auxiliaryData, isValid } of txs) {
    writer.writeStartArray(4).writeEncodedValue(body).writeEncodedValue(witnessSet);
    if (auxiliaryData) {
      writer.writeEncodedValue(auxiliaryData);
    } else {
      writer.writeNull();
    }
    writer.writeBoolean(isValid);
  }
  endArray(writer, indefinite);
  writer.writeNull().writeNull();
  return wrap(writer.encode(), era);
}

/** [header, [* body], [* witness_set], { * index => auxiliary_data }, [* invalid index]?] */
function preDijkstraBlock(
  headerBytes: Uint8Array,
  txs: TxParts[],
  { era, indefinite, invalidList = true }: BlockOptions & { invalidList?: boolean } = {}
): Uint8Array {
  const writer = new CborWriter();
  writer.writeStartArray(invalidList ? 5 : 4).writeEncodedValue(headerBytes);
  startArray(writer, txs.length, indefinite);
  txs.forEach(({ body }) => writer.writeEncodedValue(body));
  endArray(writer, indefinite);
  startArray(writer, txs.length, indefinite);
  txs.forEach(({ witnessSet }) => writer.writeEncodedValue(witnessSet));
  endArray(writer, indefinite);
  const withAuxiliaryData = txs.flatMap(({ auxiliaryData }, i) => (auxiliaryData ? [[i, auxiliaryData] as const] : []));
  writer.writeStartMap(withAuxiliaryData.length);
  withAuxiliaryData.forEach(([i, auxiliaryData]) => writer.writeInt(i).writeEncodedValue(auxiliaryData));
  if (invalidList) {
    const invalid = txs.flatMap(({ isValid }, i) => (isValid ? [] : [i]));
    startArray(writer, invalid.length, indefinite);
    invalid.forEach((i) => writer.writeInt(i));
    endArray(writer, indefinite);
  }
  return wrap(writer.encode(), era);
}

const idOf = (body: Uint8Array) => blake2b.hash(HexBlob.fromBytes(body), 32);

function expectTransactions(block: Uint8Array, expected: TxParts[]) {
  const [, txs] = parseBlock(block);
  expect(txs.map((t) => t.getId())).toEqual(expected.map(({ body }) => idOf(body)));
  expect(txs.map((t) => t.isValid())).toEqual(expected.map(({ isValid }) => isValid));
  expect(txs.map((t) => t.witnessSet().toCbor())).toEqual(expected.map(({ witnessSet }) => hex(witnessSet)));
  expect(txs.map((t) => t.auxiliaryData()?.toCbor())).toEqual(
    expected.map(({ auxiliaryData }) => (auxiliaryData ? hex(auxiliaryData) : undefined))
  );
}

const TXS = [tx(1), tx(2, { auxiliaryData: METADATA }), tx(3, { isValid: false }), tx(4)];

describe('parseBlock', () => {
  describe('on a block from the Musashi testnet', () => {
    const block = new Uint8Array(readFileSync(fixture('musashi-block-48388.cbor')));
    const expected = JSON.parse(readFileSync(fixture('musashi-block-48388.json'), 'utf8'));

    it('reads the header', () => {
      const [parsedHeader] = parseBlock(block);
      expect(parsedHeader).toEqual({ blockNo: expected.blockNo, slot: expected.slot, hash: expected.hash });
    });

    it('reads every transaction, in block order', () => {
      const [, txs] = parseBlock(block);
      expect(txs.map((t) => t.getId())).toEqual(expected.transactionIds);
    });
  });

  it('hashes a pre-Dijkstra header as encoded', () => {
    const [parsedHeader] = parseBlock(preDijkstraBlock(HEADER, TXS));
    expect(parsedHeader).toEqual({ blockNo: 1234, slot: 567_890, hash: idOf(HEADER) });
  });

  it('hashes a Dijkstra header as its body followed by the bytes of its signature', () => {
    const [parsedHeader] = parseBlock(dijkstraBlock(HEADER, TXS));
    const hashed = Buffer.concat([HEADER_BODY, HEADER_SIGNATURE]);
    expect(parsedHeader).toEqual({ blockNo: 1234, slot: 567_890, hash: idOf(hashed) });
  });

  describe.each<[string, (txs: TxParts[], options?: BlockOptions) => Uint8Array]>([
    ['a Dijkstra block', (txs, options) => dijkstraBlock(HEADER, txs, options)],
    ['a pre-Dijkstra block', (txs, options) => preDijkstraBlock(HEADER, txs, options)],
  ])('on %s', (_name, encode) => {
    it('reads the transactions', () => {
      expectTransactions(encode(TXS), TXS);
    });

    it('reads a block wrapped with its era', () => {
      expectTransactions(encode(TXS, { era: 7 }), TXS);
    });

    it('reads indefinite-length transaction arrays', () => {
      expectTransactions(encode(TXS, { indefinite: true }), TXS);
    });

    it('reads a block without transactions', () => {
      expectTransactions(encode([]), []);
    });

    it('rejects trailing data', () => {
      expect(() => parseBlock(Uint8Array.from([...encode(TXS), 0x00]))).toThrow('unexpected trailing data');
    });

    it('rejects trailing data inside the era wrapper', () => {
      const wrapped = new CborWriter().writeStartArray(3).writeInt(7).writeEncodedValue(encode(TXS)).writeInt(0);
      expect(() => parseBlock(wrapped.encode())).toThrow();
    });

    it('rejects a block cut short', () => {
      const block = encode(TXS);
      expect(() => parseBlock(block.subarray(0, block.length - 1))).toThrow();
    });
  });

  it('reads a pre-Alonzo block, which has no list of invalid transactions', () => {
    const txs = [tx(1), tx(2, { auxiliaryData: METADATA })];
    expectTransactions(preDijkstraBlock(HEADER, txs, { invalidList: false }), txs);
  });

  it('keeps a body exactly as encoded, so it still hashes to the transaction id', () => {
    // The fee as an 8-byte integer, which no encoder would choose for 170000.
    const body = bytes(hex(txBody(1)).replace(/021a00029810$/, '021b0000000000029810'));
    expect(body.length).toBe(txBody(1).length + 4);
    const [, [parsed]] = parseBlock(dijkstraBlock(HEADER, [tx(1, { body })]));
    expect(parsed.getId()).toBe(idOf(body));
    expect(parsed.body().fee()).toBe(170_000n);
  });

  it('rejects a Byron block', () => {
    expect(() => parseBlock(dijkstraBlock(HEADER, TXS, { era: 1 }))).toThrow('unsupported Byron block (era 1)');
  });

  it('rejects an indefinite-length block', () => {
    const writer = new CborWriter();
    writer.writeStartArray().writeEncodedValue(HEADER);
    writer.writeStartArray(3).writeStartArray(0).writeNull().writeNull();
    writer.writeEndArray();
    expect(() => parseBlock(writer.encode())).toThrow('expected a definite-length block');
  });

  it('rejects a block with more bodies than witness sets', () => {
    const writer = new CborWriter();
    writer.writeStartArray(5).writeEncodedValue(HEADER);
    writer.writeStartArray(2).writeEncodedValue(txBody(1)).writeEncodedValue(txBody(2));
    writer.writeStartArray(1).writeEncodedValue(EMPTY_WITNESS_SET);
    writer.writeStartMap(0).writeStartArray(0);
    expect(() => parseBlock(writer.encode())).toThrow('block has 2 tx bodies but 1 witness sets');
  });

  // parseBlock runs on the thread that serves requests. Reading each item must
  // cost time in proportion to the item: a reader that copies the unread rest
  // of the block per item takes over ten seconds here.
  it('splits a 2 MB block in time linear in its size', () => {
    // 18 byte strings of 64 bytes under { 0: { 0: [...] } }, tagged as post-Alonzo auxiliary data.
    const filler = new CborWriter().writeTag(259).writeStartMap(1).writeInt(0).writeStartMap(1).writeInt(0);
    filler.writeStartArray(18);
    for (let i = 0; i < 18; i++) {
      filler.writeByteString(new Uint8Array(64).fill(i));
    }
    const auxiliaryData = filler.encode();
    const txs = Array.from({ length: 1500 }, (_, i) => tx(i % 256, { auxiliaryData }));
    const block = dijkstraBlock(HEADER, txs, { era: 8 });
    expect(block.length).toBeGreaterThan(1_800_000);

    const start = performance.now();
    const [, parsed] = parseBlock(block);
    const elapsed = performance.now() - start;

    expect(parsed).toHaveLength(1500);
    expect(elapsed).toBeLessThan(5000);
  });
});
