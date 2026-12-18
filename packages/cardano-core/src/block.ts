import { BlockId, BlockNo, PartialBlockHeader, Slot, Transaction } from './types.js';
import { BREAK, CborMajorType, itemEnd, readHead } from './cbor-skip.js';
import { Serialization } from '@laceio/cardano/core';
import { blake2b } from '@laceio/cardano/crypto';
import { HexBlob } from '@laceio/cardano/util';
const { CborReader } = Serialization;

// Eras 0 and 1 are Byron, whose blocks have a different layout.
const FIRST_SHELLEY_ERA = 2;
// From Dijkstra a block is [header, block_body] rather than a flat array.
const DIJKSTRA_BLOCK_LENGTH = 2;

/** A transaction's parts as encoded in the block: views into the block's bytes. */
interface BlockTransaction {
  body: Uint8Array;
  witnessSet: Uint8Array;
  auxiliaryData?: Uint8Array;
  isValid: boolean;
}

/**
 * Splits a Shelley-or-later block into its header and transactions. Takes the
 * block bare or wrapped with its era as `[era, block]`.
 */
export function parseBlock(cbor: Uint8Array): [PartialBlockHeader, Transaction[]] {
  if (itemEnd(cbor, 0) !== cbor.length) {
    throw new Error('unexpected trailing data');
  }
  let block = cbor;
  const outer = definiteArrayItems(cbor);
  if (outer.length === 2 && readHead(outer[0], 0).major === CborMajorType.UnsignedInteger) {
    const era = readUInt(outer[0]);
    if (era < FIRST_SHELLEY_ERA) {
      throw new Error(`unsupported Byron block (era ${era})`);
    }
    block = outer[1];
  }

  const parts = definiteArrayItems(block);
  const [headerBytes, ...rest] = parts;
  const isDijkstra = parts.length === DIJKSTRA_BLOCK_LENGTH;
  const txs = isDijkstra ? readDijkstraBody(rest[0]) : readPreDijkstraBody(rest);

  const header = {
    ...readHeader(headerBytes),
    hash: BlockId(blake2b.hash(HexBlob.fromBytes(hashedHeaderBytes(headerBytes, isDijkstra)), 32)),
  };
  return [header, txs.map(toTransaction)];
}

// What the block hash covers. Before Dijkstra, the header as encoded. From
// Dijkstra, the header body as encoded followed by the signature's bytes,
// without the array around the two or the signature's length prefix.
function hashedHeaderBytes(headerBytes: Uint8Array, isDijkstra: boolean): Uint8Array {
  if (!isDijkstra) {
    return headerBytes;
  }
  const fields = arrayItems(headerBytes);
  if (fields.length !== 2) {
    throw new Error(`header has ${fields.length} fields, expected a body and a signature`);
  }
  const [headerBody, signature] = fields;
  const signatureHead = readHead(signature, 0);
  if (signatureHead.major !== CborMajorType.ByteString || signatureHead.argument === null) {
    throw new Error('expected the header signature as a definite-length byte string');
  }
  return Buffer.concat([headerBody, signature.subarray(signatureHead.end)]);
}

// header = [header_body, body_signature]; every era's header_body starts with
// the block number and slot.
function readHeader(headerBytes: Uint8Array): Omit<PartialBlockHeader, 'hash'> {
  const reader = new CborReader(HexBlob.fromBytes(headerBytes));
  reader.readStartArray();
  reader.readStartArray();
  return {
    blockNo: BlockNo(Number(reader.readUInt())),
    slot: Slot(Number(reader.readUInt())),
  };
}

// block_body = [[* [body, witness_set, auxiliary_data / nil, is_valid]], leios_cert / nil, peras_cert / nil]
function readDijkstraBody(blockBody: Uint8Array): BlockTransaction[] {
  const parts = arrayItems(blockBody);
  if (parts.length !== 3) {
    throw new Error(`block body has ${parts.length} parts, expected transactions and two certificates`);
  }
  return arrayItems(parts[0]).map((tx) => {
    const fields = arrayItems(tx);
    if (fields.length !== 4) {
      throw new Error(`transaction has ${fields.length} fields, expected 4`);
    }
    const [body, witnessSet, auxiliaryData, isValid] = fields;
    return {
      body,
      witnessSet,
      auxiliaryData: isNull(auxiliaryData) ? undefined : auxiliaryData,
      isValid: readBoolean(isValid),
    };
  });
}

// The rest of [header, bodies, witness_sets, auxiliary_data, invalid_txs?].
function readPreDijkstraBody(parts: Uint8Array[]): BlockTransaction[] {
  if (parts.length !== 3 && parts.length !== 4) {
    throw new Error(`block has ${parts.length + 1} fields, expected 4 or 5`);
  }
  const bodies = arrayItems(parts[0]);
  const witnessSets = arrayItems(parts[1]);
  if (bodies.length !== witnessSets.length) {
    throw new Error(`block has ${bodies.length} tx bodies but ${witnessSets.length} witness sets`);
  }

  const auxiliaryData = new Map<number, Uint8Array>();
  for (const [index, data] of mapEntries(parts[2])) {
    auxiliaryData.set(readUInt(index), data);
  }

  // Pre-Alonzo blocks have no invalid list; every transaction in them is valid.
  const invalid = new Set(parts.length > 3 ? arrayItems(parts[3]).map(readUInt) : []);

  return bodies.map((body, i) => ({
    body,
    witnessSet: witnessSets[i],
    auxiliaryData: auxiliaryData.get(i),
    isValid: !invalid.has(i),
  }));
}

const TX_ARRAY_HEADER = Uint8Array.of(0x84);
const CBOR_FALSE = Uint8Array.of(0xf4);
const CBOR_TRUE = Uint8Array.of(0xf5);
const CBOR_NULL = Uint8Array.of(0xf6);

// Reassembled as [body, witness_set, is_valid, auxiliary_data / nil], the order
// Transaction.fromCbor reads. The parts keep the block's bytes, so the body
// still hashes to the transaction id.
function toTransaction(tx: BlockTransaction): Transaction {
  const cbor = Buffer.concat([
    TX_ARRAY_HEADER,
    tx.body,
    tx.witnessSet,
    tx.isValid ? CBOR_TRUE : CBOR_FALSE,
    tx.auxiliaryData ?? CBOR_NULL,
  ]);
  return Transaction.fromCbor(Serialization.TxCBOR(HexBlob.fromBytes(cbor)));
}

// The encoded items of the array `encoded` holds, as views into it. Handles
// both definite and indefinite-length arrays.
function arrayItems(encoded: Uint8Array): Uint8Array[] {
  return collectionItems(encoded, CborMajorType.Array, 1);
}

// The block and its era wrapper are definite-length arrays in every era.
function definiteArrayItems(encoded: Uint8Array): Uint8Array[] {
  if (readHead(encoded, 0).argument === null) {
    throw new Error('expected a definite-length block');
  }
  return arrayItems(encoded);
}

// The encoded [key, value] pairs of the map `encoded` holds, as views into it.
function mapEntries(encoded: Uint8Array): [Uint8Array, Uint8Array][] {
  const items = collectionItems(encoded, CborMajorType.Map, 2);
  return Array.from({ length: items.length / 2 }, (_, i) => [items[2 * i], items[2 * i + 1]]);
}

function collectionItems(encoded: Uint8Array, major: CborMajorType, itemsPerEntry: number): Uint8Array[] {
  const head = readHead(encoded, 0);
  if (head.major !== major) {
    throw new Error(`expected ${CborMajorType[major]}, found ${CborMajorType[head.major]}`);
  }
  const items: Uint8Array[] = [];
  let at = head.end;
  const readItem = () => {
    const end = itemEnd(encoded, at);
    items.push(encoded.subarray(at, end));
    at = end;
  };
  if (head.argument === null) {
    while (encoded[at] !== BREAK) {
      readItem();
    }
    return items;
  }
  for (let i = 0; i < head.argument * itemsPerEntry; i++) {
    readItem();
  }
  return items;
}

function readUInt(encoded: Uint8Array): number {
  const head = readHead(encoded, 0);
  if (head.major !== CborMajorType.UnsignedInteger || head.argument === null) {
    throw new Error('expected an unsigned integer');
  }
  return head.argument;
}

function readBoolean(encoded: Uint8Array): boolean {
  if (encoded[0] !== CBOR_TRUE[0] && encoded[0] !== CBOR_FALSE[0]) {
    throw new Error('expected a boolean');
  }
  return encoded[0] === CBOR_TRUE[0];
}

function isNull(encoded: Uint8Array): boolean {
  return encoded[0] === CBOR_NULL[0];
}
