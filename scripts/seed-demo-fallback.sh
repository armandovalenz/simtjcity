#!/usr/bin/env bash
#
# seed-demo-fallback.sh — seed the demo Environment with ONE verified real run as
# precomputed replay data (OPERATOR script, P1). Requirements 7.3–7.6, 7.8.
#
# Thin wrapper around `scripts/seed-demo-fallback.mjs`, which uses
# `@simtj/contracts` (`parseContract('ResultManifest', …)` and `checkSeedSource`)
# to REFUSE any source run that is not a verified real SUMO success, and only
# then copies its artifacts to the canonical `demo` run keys and labels the
# seeded run SIMULATED / SYNTHETIC_DEMAND / PRECOMPUTED. The demo replay is never
# presented as a live run (product truthfulness rules).
#
# A-09: the `PRECOMPUTED` label needs the data-contracts A-09 change. Until it
# merges, the Node wrapper exits non-zero with a message naming A-09 BEFORE
# writing anything; this wrapper passes that exit code through unchanged.
#
# This is a human-at-a-terminal operator script. Development agents write and
# syntax-check it; they never run it against real AWS.
#
# Usage:
#   seed-demo-fallback.sh --source-env <dev|demo> --run-id <runId>
#
# Required environment (resolved ARNs/names, never secrets):
#   SIMTJ_SEED_PROJECT_ID          the source run's project ID (prj-...)
#   SIMTJ_SOURCE_ARTIFACT_BUCKET   the source Environment Artifact_Bucket
#   SIMTJ_DEMO_ARTIFACT_BUCKET     the demo Artifact_Bucket
#   SIMTJ_DEMO_METADATA_TABLE      the demo Metadata table
#   SIMTJ_SUMO_TASK_ROLE_ARN       the SUMO Fargate task role ARN (writer attest)

set -euo pipefail

# Resolve this script's directory so the Node entry point is invoked by absolute
# path regardless of the caller's working directory.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

readonly SEEDER_MJS="${SCRIPT_DIR}/seed-demo-fallback.mjs"

usage() {
  cat >&2 <<'EOF'
usage: seed-demo-fallback.sh --source-env <dev|demo> --run-id <runId>

Copy one VERIFIED real completed run into the demo Environment as precomputed
replay data, labeling it SIMULATED / SYNTHETIC_DEMAND / PRECOMPUTED. Refuses any
run that is not a verified real SUMO success.

  --source-env <dev|demo>   the Environment the source run lives in
  --run-id <runId>          the source run ID (run-...)

Requires these environment variables (resolved names/ARNs, not secrets):
  SIMTJ_SEED_PROJECT_ID, SIMTJ_SOURCE_ARTIFACT_BUCKET,
  SIMTJ_DEMO_ARTIFACT_BUCKET, SIMTJ_DEMO_METADATA_TABLE,
  SIMTJ_SUMO_TASK_ROLE_ARN
EOF
}

# --- Parse and forward arguments ----------------------------------------------
# Only the two documented flags are accepted; everything is forwarded verbatim
# and quoted, so no value is re-split or interpreted by the shell.
SOURCE_ENV=""
RUN_ID=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 2
      ;;
    --source-env)
      if [ "$#" -lt 2 ]; then
        printf 'seed-demo-fallback: --source-env requires a value.\n' >&2
        usage
        exit 2
      fi
      SOURCE_ENV="$2"
      shift 2
      ;;
    --run-id)
      if [ "$#" -lt 2 ]; then
        printf 'seed-demo-fallback: --run-id requires a value.\n' >&2
        usage
        exit 2
      fi
      RUN_ID="$2"
      shift 2
      ;;
    *)
      printf 'seed-demo-fallback: unexpected argument %q\n' "$1" >&2
      usage
      exit 2
      ;;
  esac
done
readonly SOURCE_ENV RUN_ID

if [ -z "${SOURCE_ENV}" ] || [ -z "${RUN_ID}" ]; then
  printf 'seed-demo-fallback: both --source-env and --run-id are required.\n' >&2
  usage
  exit 2
fi

# --- Delegate to the Node wrapper ---------------------------------------------
# The .mjs validates --run-id against ID_PATTERNS.run, runs the pure gate, and
# copies only on `ok`. Its exit code (including the A-09 block) is passed through.
exec node "${SEEDER_MJS}" --source-env "${SOURCE_ENV}" --run-id "${RUN_ID}"
