import { existsSync } from 'node:fs';
import { CardanoCli } from '../cardano/cli.js';
import {
  checkInclusion,
  describeState,
  formatDuration,
  type InclusionTarget,
  waitForInclusion,
} from '../cardano/inclusion.js';
import { assetLabel } from '../cardano/value.js';
import type { Config } from '../config.js';
import { formatAsset, plain, step, warn } from '../log.js';
import { ARTIFACTS, readJson, type StoredSubmission, workPath } from './state.js';

export interface StatusOptions {
  address?: string[];
  txid?: string;
  offer?: string;
  wait?: boolean;
  timeout: string;
  pollInterval: string;
}

/**
 * Reports what each named address holds, and/or whether a transaction or offer has been
 * included. An offer is followed on chain by its own id, since its outputs land under it;
 * what the exchange said when it took the offer is shown alongside, but only as its view.
 */
export async function runStatus(config: Config, options: StatusOptions): Promise<void> {
  const cli = new CardanoCli(config);

  if (options.txid) {
    await report(cli, options.txid, 'transaction', options);
  }

  if (options.offer) {
    const submission = readSubmission(config, options.offer);
    if (submission) {
      // The server has no status route; the chain is the only place to look.
      step('status', `${submission.url} said ${submission.state}`);
    }
    await report(cli, options.offer, 'offer', options);
  }

  for (const address of options.address ?? []) {
    const utxos = cli.queryUtxo(address);
    const totals = new Map<string, bigint>();
    let lovelace = 0n;
    for (const utxo of utxos) {
      lovelace += utxo.value.lovelace;
      for (const [unit, quantity] of utxo.value.assets) {
        totals.set(unit, (totals.get(unit) ?? 0n) + quantity);
      }
    }
    const assets = [...totals].map(([unit, q]) => `${formatAsset(q)} ${assetLabel(unit)}`).join(', ');
    plain(`  ${address.slice(0, 20)}…   ${formatAsset(lovelace)} ADA${assets ? `   ${assets}` : ''}`);
  }
}

/** `fund` records where it sent the offer; use that, if it is the same offer. */
function readSubmission(config: Config, offerId: string): StoredSubmission | undefined {
  const path = workPath(config, ARTIFACTS.submission);
  if (!existsSync(path)) {
    return undefined;
  }
  const submission = readJson<StoredSubmission>(path, 'submission');
  return submission.offerId === offerId ? submission : undefined;
}

async function report(
  cli: CardanoCli,
  txid: string,
  target: InclusionTarget,
  options: { wait?: boolean; timeout: string; pollInterval: string }
): Promise<void> {
  if (options.wait) {
    await reportWait(cli, txid, target, options);
    return;
  }
  const { state } = checkInclusion(cli, txid, target);
  step('status', `${txid} — ${describeState(state)}`);
  if (state !== 'included') {
    step('status', 'add --wait to poll until it lands');
  }
}

/** Shared by `fund --wait` and `status --wait`. */
export async function reportWait(
  cli: CardanoCli,
  txid: string,
  target: InclusionTarget,
  options: { timeout: string; pollInterval: string }
): Promise<void> {
  const timeoutSeconds = Number(options.timeout);
  step('wait', `polling every ${options.pollInterval}s for up to ${formatDuration(timeoutSeconds)}`);
  const result = await waitForInclusion(cli, txid, {
    target,
    timeoutSeconds,
    pollSeconds: Number(options.pollInterval),
    onPoll: (elapsed, state) => {
      if (elapsed > 0) {
        step('wait', `${formatDuration(elapsed)} — ${describeState(state)}`);
      }
    },
  });

  const waited = formatDuration(result.waitedSeconds ?? 0);
  switch (result.state) {
    case 'included':
      step('wait', `included after ${waited} — ${txid}`);
      return;
    case 'pending':
      warn(`still in the mempool after ${waited}; keep waiting.`);
      return;
    case 'unknown':
      warn(
        `after ${waited} it is neither in the mempool nor visible in the UTxO set. It was dropped, ` +
          'or it landed and its outputs are already spent.'
      );
      return;
    case 'not-on-chain':
      // Nothing can be said about the batch: the exchange may hold an offer to compare it
      // with others or to build a bigger batch, and never says which batch carries it.
      warn(
        `after ${waited} the offer's outputs are not on chain. The exchange may not have batched it ` +
          'yet, or its batch may still be in the mempool, and this tool cannot tell which. The offer ' +
          'stays valid until its input is spent; check again with ' +
          `\`ces-fund status --offer ${txid} --wait\`. (An offer that landed and whose outputs ` +
          'were all spent since looks the same.)'
      );
      return;
  }
}
