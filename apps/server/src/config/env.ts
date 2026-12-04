import { Value } from '@sinclair/typebox/value';
import { Type, type Static } from '@sinclair/typebox';
import type { NetworkEndpoints } from '@sundaeswap/capacity-exchange-core';

const AppEnvSchema = Type.Object({
  // Required only if `priceFormulas.DUST` is configured; see loadConfig.ts.
  MIDNIGHT_NETWORK: Type.Optional(Type.String()),
  MIDNIGHT_WALLET_SEED_FILE: Type.Optional(Type.String()),
  MIDNIGHT_WALLET_MNEMONIC_FILE: Type.Optional(Type.String()),
  MIDNIGHT_WALLET_MNEMONIC_ARN: Type.Optional(Type.String()),
  MIDNIGHT_WALLET_MNEMONIC_SECRET_NAME: Type.Optional(Type.String()),
  PRICE_CONFIG_FILE: Type.String(),
  PORT: Type.Number(),
  LOG_LEVEL: Type.String(),
  QUOTE_TTL_SECONDS: Type.Number(),
  QUOTE_SECRET_FILE: Type.String(),
  OFFER_TTL_SECONDS: Type.Number(),
  OFFER_FEE_OVERHEAD_UNITS: Type.Optional(Type.Integer({ minimum: 0 })),
  MIDNIGHT_PROOF_SERVER_URL: Type.Optional(Type.String()),
  MIDNIGHT_NODE_URL: Type.Optional(Type.String()),
  // Set both or neither; see resolveEndpoints.
  MIDNIGHT_INDEXER_URL: Type.Optional(Type.String()),
  MIDNIGHT_INDEXER_WS_URL: Type.Optional(Type.String()),
  // Required only if `priceFormulas.DUST` is configured; see loadConfig.ts.
  MIDNIGHT_WALLET_STATE_DIR: Type.Optional(Type.String()),
  OTEL_SERVICE_NAME: Type.Optional(Type.String()),
  OTEL_EXPORTER_OTLP_ENDPOINT: Type.Optional(Type.String()),
  OTEL_METRIC_EXPORT_INTERVAL_MS: Type.Optional(Type.Number()),
  CAPACITY_EXCHANGE_PEER_URLS: Type.Optional(Type.String()),
  CARDANO_NETWORK: Type.Optional(Type.String()),
  CARDANO_BLOCKFROST_API_KEY: Type.Optional(Type.String()),
  CARDANO_BLOCKFROST_BASE_URL: Type.Optional(Type.String()),
  CARDANO_WALLET_ADDRESS: Type.Optional(Type.String()),
  CARDANO_WALLET_SKEY_FILE: Type.Optional(Type.String()),
  CARDANO_WALLET_STATE_DIR: Type.Optional(Type.String()),
  CARDANO_UTXORPC_URL: Type.Optional(Type.String()),
  CARDANO_REGISTRATION_SKEY_FILE: Type.Optional(Type.String()),
  CARDANO_STARTING_POINT: Type.Optional(
    Type.Union([
      Type.Literal('tip'),
      // <slot>.<32-byte block hash, hex-encoded>
      Type.String({ pattern: '^[0-9]+\\.[0-9a-fA-F]{64}$' }),
    ]),
  ),
  CARDANO_TRANSACTION_TTL_SLOTS: Type.Optional(Type.Integer({ minimum: 1 })),
});

export type AppEnv = Static<typeof AppEnvSchema>;

/** The Midnight endpoints the env replaces, for resolveEndpoints. Shared so the server's
 * endpoints and its wallet's cannot point at different services. */
export function midnightEndpointOverrides(env: AppEnv): Partial<NetworkEndpoints> {
  return {
    proofServerUrl: env.MIDNIGHT_PROOF_SERVER_URL,
    nodeUrl: env.MIDNIGHT_NODE_URL,
    indexerHttpUrl: env.MIDNIGHT_INDEXER_URL,
    indexerWsUrl: env.MIDNIGHT_INDEXER_WS_URL,
  };
}

/** Parse and validate app env vars from process.env. */
export function parseAppEnv(): AppEnv {
  const env = {
    MIDNIGHT_NETWORK: process.env.MIDNIGHT_NETWORK,
    MIDNIGHT_WALLET_SEED_FILE: process.env.MIDNIGHT_WALLET_SEED_FILE,
    MIDNIGHT_WALLET_MNEMONIC_FILE: process.env.MIDNIGHT_WALLET_MNEMONIC_FILE,
    MIDNIGHT_WALLET_MNEMONIC_ARN: process.env.MIDNIGHT_WALLET_MNEMONIC_ARN,
    MIDNIGHT_WALLET_MNEMONIC_SECRET_NAME: process.env.MIDNIGHT_WALLET_MNEMONIC_SECRET_NAME,
    PRICE_CONFIG_FILE: process.env.PRICE_CONFIG_FILE,
    PORT: process.env.PORT ? Number(process.env.PORT) : undefined,
    LOG_LEVEL: process.env.LOG_LEVEL,
    QUOTE_TTL_SECONDS: process.env.QUOTE_TTL_SECONDS
      ? Number(process.env.QUOTE_TTL_SECONDS)
      : undefined,
    QUOTE_SECRET_FILE: process.env.QUOTE_SECRET_FILE,
    OFFER_TTL_SECONDS: process.env.OFFER_TTL_SECONDS
      ? Number(process.env.OFFER_TTL_SECONDS)
      : undefined,
    OFFER_FEE_OVERHEAD_UNITS: process.env.OFFER_FEE_OVERHEAD_UNITS
      ? Number(process.env.OFFER_FEE_OVERHEAD_UNITS)
      : undefined,
    MIDNIGHT_PROOF_SERVER_URL: process.env.MIDNIGHT_PROOF_SERVER_URL,
    MIDNIGHT_NODE_URL: process.env.MIDNIGHT_NODE_URL,
    MIDNIGHT_INDEXER_URL: process.env.MIDNIGHT_INDEXER_URL,
    MIDNIGHT_INDEXER_WS_URL: process.env.MIDNIGHT_INDEXER_WS_URL,
    MIDNIGHT_WALLET_STATE_DIR: process.env.MIDNIGHT_WALLET_STATE_DIR,
    CAPACITY_EXCHANGE_PEER_URLS: process.env.CAPACITY_EXCHANGE_PEER_URLS,
    CARDANO_NETWORK: process.env.CARDANO_NETWORK,
    CARDANO_BLOCKFROST_API_KEY: process.env.CARDANO_BLOCKFROST_API_KEY,
    CARDANO_BLOCKFROST_BASE_URL: process.env.CARDANO_BLOCKFROST_BASE_URL,
    CARDANO_WALLET_ADDRESS: process.env.CARDANO_WALLET_ADDRESS,
    CARDANO_WALLET_SKEY_FILE: process.env.CARDANO_WALLET_SKEY_FILE,
    CARDANO_WALLET_STATE_DIR: process.env.CARDANO_WALLET_STATE_DIR,
    CARDANO_UTXORPC_URL: process.env.CARDANO_UTXORPC_URL,
    CARDANO_REGISTRATION_SKEY_FILE: process.env.CARDANO_REGISTRATION_SKEY_FILE,
    CARDANO_STARTING_POINT: process.env.CARDANO_STARTING_POINT,
    CARDANO_TRANSACTION_TTL_SLOTS: process.env.CARDANO_TRANSACTION_TTL_SLOTS
      ? Number(process.env.CARDANO_TRANSACTION_TTL_SLOTS)
      : undefined,
    OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME,
    OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
    OTEL_METRIC_EXPORT_INTERVAL_MS: process.env.OTEL_METRIC_EXPORT_INTERVAL_MS
      ? Number(process.env.OTEL_METRIC_EXPORT_INTERVAL_MS)
      : undefined,
  };

  if (!Value.Check(AppEnvSchema, env)) {
    const errors = [...Value.Errors(AppEnvSchema, env)];
    throw new Error(
      `Invalid app env:\n${errors.map((e) => `  ${e.path}: ${e.message}`).join('\n')}`,
    );
  }

  return env as AppEnv;
}
