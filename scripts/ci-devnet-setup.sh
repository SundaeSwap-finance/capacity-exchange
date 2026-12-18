#!/usr/bin/env bash
# Prepares a freshly started local devnet (testnet/standalone.yml) for
# ci-test.sh and ci-fallback-test.sh: deploys the counter and token-mint
# contracts and funds a wallet that holds test tokens and no DUST.
#
# Usage:
#   scripts/ci-devnet-setup.sh <env_file>
#
# Appends the variables both test scripts need to <env_file> as KEY=value
# lines. In GitHub Actions pass "$GITHUB_ENV"; locally, load the file with
# `set -a; source <env_file>; set +a`.
#
# Prerequisites:
#   - bun installed
#   - Packages built, contracts compiled
#   - Devnet running, indexer ready on port 8088
#
# Deletes the wallet state and price configs saved for `undeployed`: every
# devnet start is a new chain, so they describe one that no longer exists.

set -euo pipefail

ENV_FILE="${1:?Usage: ci-devnet-setup.sh <env_file>}"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CONTRACTS_DIR="$ROOT_DIR/apps/demo/contracts"
NETWORK_ID=undeployed

# The devnet's genesis funds these seeds with NIGHT and DUST (testnet/README.md).
FUNDED_SEED=0000000000000000000000000000000000000000000000000000000000000001
REGISTRY_SEED=0000000000000000000000000000000000000000000000000000000000000002

# The price configs need an unshielded entry. No wallet here holds this token,
# and the unshielded flows stay off unless their wallets are configured.
UNSHIELDED_TOKEN_COLOR=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef

# A sponsored transaction costs a few hundred tokens at the rate in
# gen-price-config.ts, so this pays for thousands.
NO_DUST_TOKEN_AMOUNT=1000000

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

log() { echo "=== [ci-devnet-setup] $*" >&2; }

# run_cli <seed_file> <script> [args...]
# Runs a CLI script as the wallet in <seed_file> and prints its JSON result.
# The token-mint scripts resolve compiled contracts relative to CONTRACTS_DIR.
run_cli() {
  local seed_file="$1"
  shift
  (cd "$CONTRACTS_DIR" && WALLET_SEED_FILE="$seed_file" WALLET_STATE_DIR="$WORK_DIR/wallet-state" bun "$@")
}

# json_field <dotted.path>
# Reads JSON on stdin and prints the string at <dotted.path>.
json_field() {
  bun -e '
    const path = process.argv.at(-1);
    const value = path.split(".").reduce((node, key) => node?.[key], JSON.parse(await Bun.stdin.text()));
    if (typeof value !== "string") throw new Error(`No string at ${path}`);
    console.log(value);
  ' "$1"
}

remove_stale_state() {
  rm -f "$ROOT_DIR"/.wallet-states/"$NETWORK_ID"-* \
    "$ROOT_DIR/apps/server/price-config.$NETWORK_ID.json" \
    "$ROOT_DIR/apps/server/price-config.$NETWORK_ID.no-dust.json"
}

deploy_contracts() {
  log "Deploying counter contract"
  local counter
  counter=$(run_cli "$FUNDED_SEED_FILE" src/counter/cli/deploy.ts "$NETWORK_ID")
  COUNTER_ADDRESS=$(json_field contractAddress <<<"$counter")

  log "Deploying token-mint contract"
  local token_mint
  token_mint=$(run_cli "$FUNDED_SEED_FILE" src/token-mint/cli/deploy.ts "$NETWORK_ID")
  TOKEN_MINT_ADDRESS=$(json_field contractAddress <<<"$token_mint")
  TOKEN_COLOR=$(json_field tokenColor <<<"$token_mint")
  DERIVED_TOKEN_COLOR=$(json_field derivedTokenColor <<<"$token_mint")
  TOKEN_MINT_PRIVATE_STATE_ID=$(json_field privateStateId <<<"$token_mint")
}

# The fallback test's first server needs tokens to pay a peer with and no DUST
# of its own, which no genesis seed offers.
fund_no_dust_wallet() {
  log "Funding a wallet with test tokens and no DUST"
  NO_DUST_SEED=$(openssl rand -hex 32)
  local seed_file="$WORK_DIR/no-dust-seed.hex"
  printf '%s\n' "$NO_DUST_SEED" > "$seed_file"

  local address
  address=$(run_cli "$seed_file" "$ROOT_DIR/packages/midnight-node/src/cli/balances.ts" "$NETWORK_ID" |
    json_field addresses.shielded)

  run_cli "$FUNDED_SEED_FILE" src/token-mint/cli/mint.ts \
    "$NETWORK_ID" "$TOKEN_MINT_ADDRESS" "$TOKEN_MINT_PRIVATE_STATE_ID" "$NO_DUST_TOKEN_AMOUNT" > /dev/null
  run_cli "$FUNDED_SEED_FILE" src/token-mint/cli/send.ts \
    "$NETWORK_ID" "$TOKEN_MINT_ADDRESS" "$TOKEN_COLOR" "$address" "$NO_DUST_TOKEN_AMOUNT" > /dev/null
}

write_env_file() {
  cat >> "$ENV_FILE" <<EOF
COUNTER_ADDRESS=$COUNTER_ADDRESS
TOKEN_MINT_ADDRESS=$TOKEN_MINT_ADDRESS
DERIVED_TOKEN_COLOR=$DERIVED_TOKEN_COLOR
UNSHIELDED_TOKEN_COLOR=$UNSHIELDED_TOKEN_COLOR
CES_WALLET_SEED=$FUNDED_SEED
REGISTRY_WALLET_SEED=$REGISTRY_SEED
CES_WALLET2_SEED=$FUNDED_SEED
CES_WALLET_SEED_NO_DUST_PREVIEW=$NO_DUST_SEED
EOF
  log "Wrote test environment to $ENV_FILE"
}

FUNDED_SEED_FILE="$WORK_DIR/funded-seed.hex"
printf '%s\n' "$FUNDED_SEED" > "$FUNDED_SEED_FILE"

remove_stale_state
deploy_contracts
fund_no_dust_wallet
write_env_file
