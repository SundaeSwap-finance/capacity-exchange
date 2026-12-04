import { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { redactUrl } from '@sundaeswap/capacity-exchange-core';
import { RootSchema } from '../models/root.js';
import { packageName, packageVersion } from '../packageInfo.js';

const rootRoutes: FastifyPluginAsyncTypebox = async (fastify, _opts) => {
  fastify.get('/', RootSchema, async (_request, _reply) => {
    const { midnight } = fastify.config;
    return {
      name: packageName,
      version: packageVersion,
      capacityAssets: [
        ...fastify.priceService.listAssets(),
        ...(fastify.cardanoHintService ? (['ADA'] as const) : []),
      ],
      chains: {
        // Hosted node and indexer URLs carry API keys (e.g. Blockfrost's project_id) in the
        // path or query, so only scheme and host are public.
        midnight: midnight && {
          network: midnight.networkId,
          nodeUrl: redactUrl(midnight.endpoints.nodeUrl),
          indexerUrl: redactUrl(midnight.endpoints.indexerHttpUrl),
          indexerWsUrl: redactUrl(midnight.endpoints.indexerWsUrl),
          proofServerUrl: midnight.endpoints.proofServerUrl,
        },
      },
    };
  });
};

export default rootRoutes;
