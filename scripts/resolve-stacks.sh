#!/usr/bin/env bash
#
# resolve-stacks.sh — validate the deploy workflow's `stacks` input and emit the
# CDK stack selector.
#
# Reads from the environment (never from argv, so an input value is never
# interpolated into a shell command line):
#
#   TARGET_ENV     dev | demo
#   STACKS_INPUT   "all" (or empty) or a space-separated list of full stack
#                  names, for example "SimTJ-Dev-Network SimTJ-Dev-Storage"
#
# Output: one line `STACK_SELECTOR=<value>` appended to $GITHUB_ENV when that
# variable is set, and printed to stdout otherwise. The value is `--all` or
# `--exclusively <name> [<name> ...]`, and only allowlisted names ever reach it.
#
# The allowlist is the real per-Environment stack set in
# infrastructure/cdk/bin/app.ts. `SimTJ-Shared-CiAccess` is deliberately not
# allowlisted: it is layer 0 and is deployed by hand (see
# docs/runbooks/first-dev-deploy.md), because the OIDC deploy role it creates
# cannot deploy itself.
#
# Exit codes: 0 ok, 2 bad environment, 6 stack name outside the allowlist.
set -euo pipefail
readonly SUFFIXES="Images Network Storage Metadata Cost WebCert Auth Agents Realtime Simulation Api Web Observability"
case "${TARGET_ENV:-}" in
  dev) prefix="SimTJ-Dev-" ;;
  demo) prefix="SimTJ-Demo-" ;;
  *)
    printf 'resolve-stacks: invalid environment (expected dev|demo)\n' >&2
    exit 2
    ;;
esac
input="${STACKS_INPUT:-all}"
# Normalize whitespace; an empty value means all.
input="$(printf '%s' "${input}" | tr -s '[:space:]' ' ' | sed -e 's/^ //' -e 's/ $//')"
if [ -z "${input}" ] || [ "${input}" = "all" ]; then
  selector="--all"
else
  selected=""
  for name in ${input}; do
    ok=0
    for suffix in ${SUFFIXES}; do
      if [ "${name}" = "${prefix}${suffix}" ]; then
        ok=1
        break
      fi
    done
    if [ "${ok}" -ne 1 ]; then
      # Name the rejected token's position only; never echo the raw value.
      printf 'resolve-stacks: a requested stack is not in the %s allowlist\n' "${TARGET_ENV}" >&2
      exit 6
    fi
    selected="${selected} ${name}"
  done
  selector="--exclusively${selected}"
fi
if [ -n "${GITHUB_ENV:-}" ]; then
  printf 'STACK_SELECTOR=%s\n' "${selector}" >>"${GITHUB_ENV}"
else
  printf 'STACK_SELECTOR=%s\n' "${selector}"
fi
