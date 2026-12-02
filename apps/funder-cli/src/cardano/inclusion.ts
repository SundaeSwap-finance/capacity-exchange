import type { CardanoCli } from './cli.js';

/**
 * What a transaction is being followed as. A top-level `transaction` can be looked for in the
 * mempool. An `offer` cannot: the mempool only holds top-level transactions, and the exchange
 * does not say which batch will carry an offer, or when it will build one.
 */
export type InclusionTarget = 'transaction' | 'offer';

/**
 * `pending` and `unknown` are for transactions: in the mempool, or in neither the mempool nor
 * the UTxO set. An offer that has not landed is `not-on-chain`, since nothing more is knowable.
 */
export type InclusionState = 'included' | 'pending' | 'unknown' | 'not-on-chain';

/** How a state reads in progress lines. */
export function describeState(state: InclusionState): string {
  switch (state) {
    case 'included':
      return 'included';
    case 'pending':
      return 'in the mempool';
    case 'unknown':
      return 'not in the mempool or on chain';
    case 'not-on-chain':
      return 'not on chain yet';
  }
}

export interface InclusionResult {
  state: InclusionState;
  /** Seconds spent waiting, when this came from a poll. */
  waitedSeconds?: number;
}

/** How many output indices to probe when deciding whether a transaction landed. */
const PROBE_OUTPUTS = 8;

/**
 * Works out whether a transaction has been included, by looking for its outputs.
 *
 * `txid` is whatever its outputs are keyed by. For an offer that is its own TxId, since the
 * ledger adds a sub-transaction's outputs under the sub-transaction's id (SUBUTXO runs the
 * same UTxO update over the sub-transaction body).
 *
 * An absent output covers two cases that look identical from the UTxO set: the transaction is
 * not on chain, or it was included and every output has since been spent. Neither applies to
 * a transaction this tool just submitted, so callers treat it as "not yet".
 */
export function checkInclusion(
  cli: CardanoCli,
  txid: string,
  target: InclusionTarget = 'transaction'
): InclusionResult {
  const refs = Array.from({ length: PROBE_OUTPUTS }, (_, i) => `${txid}#${i}`);
  if (cli.queryUtxoByRefs(refs).length > 0) {
    return { state: 'included' };
  }
  if (target === 'offer') {
    return { state: 'not-on-chain' };
  }
  return { state: cli.txMempoolExists(txid) ? 'pending' : 'unknown' };
}

export interface WaitOptions {
  target: InclusionTarget;
  timeoutSeconds: number;
  pollSeconds: number;
  /** Called on each poll so the caller can report progress. */
  onPoll?: (elapsedSeconds: number, state: InclusionState) => void;
}

/**
 * Polls until a transaction is included or the timeout elapses.
 *
 * Inclusion here is a few minutes rather than seconds. The Leios announcement, vote and
 * diffusion periods run to thousands of slots, but those govern endorser-block certification;
 * a transaction still reaches a ranking block well before that.
 */
export async function waitForInclusion(cli: CardanoCli, txid: string, options: WaitOptions): Promise<InclusionResult> {
  const started = Date.now();
  for (;;) {
    const elapsed = Math.round((Date.now() - started) / 1000);
    const result = checkInclusion(cli, txid, options.target);
    if (result.state === 'included') {
      return { state: 'included', waitedSeconds: elapsed };
    }
    options.onPoll?.(elapsed, result.state);
    if (elapsed >= options.timeoutSeconds) {
      return { ...result, waitedSeconds: elapsed };
    }
    await new Promise((resolve) => setTimeout(resolve, options.pollSeconds * 1000));
  }
}

/** Renders a duration the way a human would say it. */
export function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}
