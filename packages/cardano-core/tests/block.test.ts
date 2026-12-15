import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { blake2b } from '@laceio/cardano/crypto';
import { HexBlob } from '@laceio/cardano/util';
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

// { 1: "abc" }
const METADATA = bytes('a10163616263');
const CBOR_NULL = bytes('f6');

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

/** { 0: [[vkey, signature]] }, with both filled with `seed` so each transaction's witness set differs. */
function witnessSet(seed: number): Uint8Array {
  const writer = new CborWriter();
  writer.writeStartMap(1).writeInt(0).writeStartArray(1).writeStartArray(2);
  writer.writeByteString(new Uint8Array(32).fill(seed)).writeByteString(new Uint8Array(64).fill(seed));
  return writer.encode();
}

function tx(seed: number, overrides: Partial<TxParts> = {}): TxParts {
  return { body: txBody(seed), witnessSet: witnessSet(seed), isValid: true, ...overrides };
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
  /** Writes every collection inside the block with an indefinite length. */
  indefinite?: boolean;
}

function wrap(block: Uint8Array, era?: number): Uint8Array {
  if (era === undefined) {
    return block;
  }
  return new CborWriter().writeStartArray(2).writeInt(era).writeEncodedValue(block).encode();
}

/** An array of `items`, each already encoded. */
function array(items: Uint8Array[], indefinite?: boolean): Uint8Array {
  const writer = new CborWriter();
  writer.writeStartArray(indefinite ? undefined : items.length);
  items.forEach((item) => writer.writeEncodedValue(item));
  if (indefinite) {
    writer.writeEndArray();
  }
  return writer.encode();
}

const uint = (value: number) => new CborWriter().writeInt(value).encode();
const bool = (value: boolean) => new CborWriter().writeBoolean(value).encode();

interface DijkstraOptions extends BlockOptions {
  header?: Uint8Array;
  /** The encoded Leios and Peras certificates. */
  certificates?: [Uint8Array, Uint8Array];
}

/** [header, [[* [body, witness_set, auxiliary_data / nil, is_valid]], leios_cert / nil, peras_cert / nil]] */
function dijkstraBlock(txs: TxParts[], options: DijkstraOptions = {}): Uint8Array {
  const { era, indefinite, header = HEADER, certificates = [CBOR_NULL, CBOR_NULL] } = options;
  const encodedTxs = txs.map(({ body, witnessSet, auxiliaryData, isValid }) =>
    array([body, witnessSet, auxiliaryData ?? CBOR_NULL, bool(isValid)], indefinite)
  );
  const blockBody = array([array(encodedTxs, indefinite), ...certificates], indefinite);
  return wrap(array([header, blockBody]), era);
}

interface PreDijkstraOptions extends BlockOptions {
  /** Pre-Alonzo blocks have no list of invalid transactions. */
  invalidList?: boolean;
}

/** [header, [* body], [* witness_set], { * index => auxiliary_data }, [* invalid index]?] */
function preDijkstraBlock(txs: TxParts[], options: PreDijkstraOptions = {}): Uint8Array {
  const { era, indefinite, invalidList = true } = options;
  const withAuxiliaryData = txs.flatMap(({ auxiliaryData }, i) => (auxiliaryData ? [[i, auxiliaryData] as const] : []));
  const auxiliaryData = new CborWriter();
  auxiliaryData.writeStartMap(indefinite ? undefined : withAuxiliaryData.length);
  withAuxiliaryData.forEach(([i, data]) => auxiliaryData.writeInt(i).writeEncodedValue(data));
  if (indefinite) {
    auxiliaryData.writeEndMap();
  }

  const bodies = txs.map(({ body }) => body);
  const witnessSets = txs.map(({ witnessSet }) => witnessSet);
  const fields = [HEADER, array(bodies, indefinite), array(witnessSets, indefinite), auxiliaryData.encode()];
  if (invalidList) {
    const invalid = txs.flatMap(({ isValid }, i) => (isValid ? [] : [uint(i)]));
    fields.push(array(invalid, indefinite));
  }
  return wrap(array(fields), era);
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

  describe.each<[string, number, (txs: TxParts[], options?: BlockOptions) => Uint8Array]>([
    ['a Dijkstra block', 8, dijkstraBlock],
    ['a pre-Dijkstra block', 7, preDijkstraBlock],
  ])('on %s', (_name, era, encode) => {
    it('reads the transactions', () => {
      expectTransactions(encode(TXS), TXS);
    });

    it('reads a block wrapped with its era', () => {
      expectTransactions(encode(TXS, { era }), TXS);
    });

    it('reads indefinite-length collections inside the block', () => {
      expectTransactions(encode(TXS, { era, indefinite: true }), TXS);
    });

    it('reads a block without transactions', () => {
      expectTransactions(encode([]), []);
    });

    it('rejects trailing data', () => {
      expect(() => parseBlock(Uint8Array.from([...encode(TXS), 0x00]))).toThrow('unexpected trailing data');
    });

    it('rejects a block cut short at any byte', () => {
      const block = encode(TXS, { era });
      for (let length = 0; length < block.length; length++) {
        expect(() => parseBlock(block.subarray(0, length)), `cut to ${length} bytes`).toThrow();
      }
    });

    it('rejects an indefinite-length block', () => {
      const block = encode(TXS);
      // The definite array head swapped for an indefinite one, closed by a break.
      const indefinite = Uint8Array.from([0x9f, ...block.subarray(1), 0xff]);
      expect(() => parseBlock(indefinite)).toThrow('expected a definite-length block');
    });

    // Parts no decoder reads, so only the split can refuse them.
    it.each([
      ['a map key without a value', 'bf00ff', 'map key without a value'],
      ['an integer inside an indefinite-length string', '5f00ff', 'strings of its type'],
    ])('rejects a header body holding %s', (_name, malformed, message) => {
      const block = encode(TXS);
      const headerBody = array([uint(1234), uint(567_890), bytes(malformed)]);
      const header = array([headerBody, new CborWriter().writeByteString(HEADER_SIGNATURE).encode()]);
      // Both layouts start with the block's array head, then the header.
      const withHeader = Uint8Array.from([block[0], ...header, ...block.subarray(1 + HEADER.length)]);
      expect(() => parseBlock(withHeader)).toThrow(message);
    });

    it('rejects an indefinite-length era wrapper', () => {
      const wrapped = Uint8Array.from([0x9f, ...uint(era), ...encode(TXS), 0xff]);
      expect(() => parseBlock(wrapped)).toThrow('expected a definite-length block');
    });
  });

  describe('on a Dijkstra block', () => {
    it('hashes the header as its body followed by the bytes of its signature', () => {
      const [parsedHeader] = parseBlock(dijkstraBlock(TXS));
      const hashed = Buffer.concat([HEADER_BODY, HEADER_SIGNATURE]);
      expect(parsedHeader).toEqual({ blockNo: 1234, slot: 567_890, hash: idOf(hashed) });
    });

    it('reads past Leios and Peras certificates', () => {
      // Certificates are not decoded, so any items stand in for them.
      const certificates: [Uint8Array, Uint8Array] = [bytes('8301820203a10443616263'), bytes('d81842f6f6')];
      expectTransactions(dijkstraBlock(TXS, { certificates }), TXS);
    });

    it.each([
      ['a map key without a value', 'bf00ff', 'map key without a value'],
      ['an integer inside an indefinite-length string', '5f00ff', 'strings of its type'],
    ])('rejects a certificate holding %s', (_name, malformed, message) => {
      const certificates: [Uint8Array, Uint8Array] = [array([uint(1), bytes(malformed)]), CBOR_NULL];
      expect(() => parseBlock(dijkstraBlock(TXS, { certificates }))).toThrow(message);
    });

    it('rejects a block body without both certificates', () => {
      const blockBody = array([array([]), CBOR_NULL]);
      expect(() => parseBlock(array([HEADER, blockBody]))).toThrow('block body has 2 parts');
    });

    it('rejects a transaction without all four fields', () => {
      const { body, witnessSet } = tx(1);
      const blockBody = array([array([array([body, witnessSet, CBOR_NULL])]), CBOR_NULL, CBOR_NULL]);
      expect(() => parseBlock(array([HEADER, blockBody]))).toThrow('transaction has 3 fields, expected 4');
    });

    it.each([
      ['a body alone', array([HEADER_BODY])],
      ['a third field', array([HEADER_BODY, new CborWriter().writeByteString(HEADER_SIGNATURE).encode(), uint(0)])],
    ])('rejects a header holding %s', (_name, header) => {
      expect(() => parseBlock(dijkstraBlock(TXS, { header }))).toThrow('expected a body and a signature');
    });

    it.each([
      ['an integer', uint(7)],
      ['an indefinite-length byte string', bytes('5f41074107ff')],
    ])('rejects a header signed with %s', (_name, signature) => {
      const header = array([HEADER_BODY, signature]);
      expect(() => parseBlock(dijkstraBlock(TXS, { header }))).toThrow('definite-length byte string');
    });
  });

  describe('on a pre-Dijkstra block', () => {
    it('hashes the header as encoded', () => {
      const [parsedHeader] = parseBlock(preDijkstraBlock(TXS));
      expect(parsedHeader).toEqual({ blockNo: 1234, slot: 567_890, hash: idOf(HEADER) });
    });

    it.each([
      ['bare', undefined],
      ['wrapped with its era', 4],
    ])('reads a pre-Alonzo block, which has no list of invalid transactions, %s', (_name, era) => {
      const txs = [tx(1), tx(2, { auxiliaryData: METADATA })];
      expectTransactions(preDijkstraBlock(txs, { era, invalidList: false }), txs);
    });

    it.each([
      ['too few fields', [HEADER, array([]), array([])], 'block has 3 fields, expected 4 or 5'],
      ['too many fields', [HEADER, array([]), array([]), bytes('a0'), array([]), array([])], 'block has 6 fields'],
    ])('rejects a block with %s', (_name, fields, message) => {
      expect(() => parseBlock(array(fields))).toThrow(message);
    });

    it('rejects an era wrapper with a third item, which reads as a block with too few fields', () => {
      const wrapped = array([uint(7), preDijkstraBlock(TXS), uint(0)]);
      expect(() => parseBlock(wrapped)).toThrow('block has 3 fields, expected 4 or 5');
    });

    it('rejects a block with more bodies than witness sets', () => {
      const fields = [HEADER, array([txBody(1), txBody(2)]), array([witnessSet(1)]), bytes('a0'), array([])];
      expect(() => parseBlock(array(fields))).toThrow('block has 2 tx bodies but 1 witness sets');
    });

    it('rejects auxiliary data keyed by an index that has no value', () => {
      // { 0: metadata, 1: <nothing> }, which only an indefinite-length map can spell.
      const auxiliaryData = Uint8Array.from([0xbf, 0x00, ...METADATA, 0x01, 0xff]);
      const fields = [HEADER, array([txBody(1)]), array([witnessSet(1)]), auxiliaryData, array([])];
      expect(() => parseBlock(array(fields))).toThrow('map key without a value');
    });
  });

  it('keeps a body exactly as encoded, so it still hashes to the transaction id', () => {
    // The fee as an 8-byte integer, which no encoder would choose for 170000.
    const body = bytes(hex(txBody(1)).replace(/021a00029810$/, '021b0000000000029810'));
    expect(body.length).toBe(txBody(1).length + 4);
    const [, [parsed]] = parseBlock(dijkstraBlock([tx(1, { body })]));
    expect(parsed.getId()).toBe(idOf(body));
    expect(parsed.body().fee()).toBe(170_000n);
  });

  it('rejects a Byron block', () => {
    expect(() => parseBlock(dijkstraBlock(TXS, { era: 1 }))).toThrow('unsupported Byron block (era 1)');
  });

  // parseBlock runs on the thread that serves requests, so finding the items
  // of a collection must cost time in proportion to the collection. The list
  // of invalid transactions is split like any other and never decoded further,
  // which leaves the split as the only cost here: a tenth of a second when the
  // block is read in place, half a minute when each item copies the unread
  // rest of it.
  it('splits a 2 MB collection in time linear in its size', () => {
    const count = 400_000;
    const invalid = new CborWriter().writeStartArray(count);
    for (let i = 0; i < count; i++) {
      // Above 65535, so each index takes five bytes.
      invalid.writeInt(100_000 + i);
    }
    const block = array([HEADER, array([]), array([]), bytes('a0'), invalid.encode()]);
    expect(block.length).toBeGreaterThan(2_000_000);

    const start = performance.now();
    const [, txs] = parseBlock(block);
    const elapsed = performance.now() - start;

    expect(txs).toHaveLength(0);
    expect(elapsed).toBeLessThan(5000);
  });
});
