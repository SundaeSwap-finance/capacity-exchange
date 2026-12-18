import { Cardano, Serialization } from '@laceio/cardano/core';
export { type Point, coalesceValueQuantities, subtractValueQuantities } from '@laceio/cardano/core';
// Ed25519PublicKey.hash() runs on libsodium, which is usable once cryptoReady() resolves.
export {
  Ed25519PublicKeyHex,
  Ed25519PublicKey,
  Ed25519SignatureHex,
  ready as cryptoReady,
} from '@laceio/cardano/crypto';
export { HexBlob } from '@laceio/cardano/util';

export type Address = Cardano.Address;
export const Address = Cardano.Address;
export type AssetId = Cardano.AssetId;
export const AssetId = Cardano.AssetId;
export type BlockId = Cardano.BlockId;
export const BlockId = Cardano.BlockId;
export type BlockNo = Cardano.BlockNo;
export const BlockNo = Cardano.BlockNo;
export const CertificateType = Cardano.CertificateType;
export type CoreSubTransaction = Cardano.SubTransaction;
export type Credential = Cardano.Credential;
export type PartialBlockHeader = Cardano.PartialBlockHeader;
export type PaymentAddress = Cardano.PaymentAddress;
export const PaymentAddress = Cardano.PaymentAddress;
export type ProtocolParameters = Cardano.ProtocolParameters;
export type RewardAccount = Cardano.RewardAccount;
export const RewardAccount = Cardano.RewardAccount;
export type Slot = Cardano.Slot;
export const Slot = Cardano.Slot;
export type TransactionId = Cardano.TransactionId;
export const TransactionId = Cardano.TransactionId;
export type Tx = Cardano.Tx;
export type TxIn = Cardano.TxIn;
export type TxOut = Cardano.TxOut;
export type Utxo = Cardano.Utxo;
export type Value = Cardano.Value;
export const isCertType = Cardano.isCertType;
export const isRewardAccount = (address: string): address is RewardAccount => {
  return Cardano.isRewardAccount(address);
};

export type CborReader = Serialization.CborReader;
export const CborReader = Serialization.CborReader;
export type CborReaderState = Serialization.CborReaderState;
export const CborReaderState = Serialization.CborReaderState;
export const CborSet = Serialization.CborSet;
export type CborTag = Serialization.CborTag;
export const CborTag = Serialization.CborTag;
export { CborWriter } from './cbor-writer.js';
export type SubTransaction = Serialization.SubTransaction;
export const SubTransaction = Serialization.SubTransaction;
export type SubTransactionBody = Serialization.SubTransactionBody;
export const SubTransactionBody = Serialization.SubTransactionBody;
export type Transaction = Serialization.Transaction;
export const Transaction = Serialization.Transaction;
export type TransactionBody = Serialization.TransactionBody;
export const TransactionBody = Serialization.TransactionBody;
export type TransactionInput = Serialization.TransactionInput;
export const TransactionInput = Serialization.TransactionInput;
export type TransactionOutput = Serialization.TransactionOutput;
export const TransactionOutput = Serialization.TransactionOutput;
export type TransactionUnspentOutput = Serialization.TransactionUnspentOutput;
export const TransactionUnspentOutput = Serialization.TransactionUnspentOutput;
export type TransactionWitnessSet = Serialization.TransactionWitnessSet;
export const TransactionWitnessSet = Serialization.TransactionWitnessSet;
export type VKeyWitness = Serialization.VkeyWitness;
export const VKeyWitness = Serialization.VkeyWitness;
