#!/usr/bin/env bash
# Container test for the Sumo_Runner image (requirement 2.7).
# Usage: containers/sumo-runner/scripts/test-image.sh <image>
# Needs Docker. Runs the image for linux/arm64; nothing is pushed or deployed.
set -uo pipefail

image="${1:?usage: test-image.sh <image>}"
failures=0

run() { docker run --rm --platform linux/arm64 "$@"; }
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1" >&2; failures=$((failures + 1)); }

# The image bakes the build argument into SIMTJ_PINNED_SUMO_VERSION; use it when the caller
# does not pass SUMO_VERSION, then compare it with what the binary reports.
baked="$(run --entrypoint sh "${image}" -c 'printf %s "$SIMTJ_PINNED_SUMO_VERSION"')"
expected="${SUMO_VERSION:-${baked}}"
[ -n "${expected}" ] && pass "pinned version is ${expected}" || fail "no pinned version"

reported="$(run --entrypoint sumo "${image}" --version 2>&1 | head -n 1)"
# `sumo --version` prints "Eclipse SUMO sumo <version>"; compare the last field exactly.
reported_version="${reported##* }"
if [ "${reported_version}" = "${expected}" ]; then
  pass "sumo --version reports ${expected}"
else
  fail "sumo --version is '${reported}', expected ${expected}"
fi
[ "${baked}" = "${expected}" ] && pass "SIMTJ_PINNED_SUMO_VERSION equals the build argument" \
  || fail "SIMTJ_PINNED_SUMO_VERSION='${baked}' differs from ${expected}"

for tool in netconvert duarouter; do
  if run --entrypoint "${tool}" "${image}" --version >/dev/null 2>&1; then
    pass "${tool} --version"
  else
    fail "${tool} --version"
  fi
done

if run --entrypoint python "${image}" -c 'import simtj_runner, simtj_geoprep, simtj_demand'; then
  pass "imports simtj_runner, simtj_geoprep, simtj_demand"
else
  fail "package imports"
fi

# The three task modules read their job from the environment and ignore arguments, so
# `--help` is not implemented by any of them. A dispatch target "works" when the entrypoint
# reaches the module, which then fails by itself on the missing job environment: not 64, not
# an import error, no traceback.
for command in run prepare-network build-demand; do
  output="$(run "${image}" "${command}" --help 2>&1)"
  code=$?
  if [ "${code}" -ne 64 ] && ! grep -qE 'Traceback|No module named|not found' <<<"${output}"; then
    pass "dispatch ${command} --help reached its module (exit ${code})"
  else
    fail "dispatch ${command} --help (exit ${code}): $(head -c 300 <<<"${output}")"
  fi
done

run "${image}" definitely-not-a-command >/dev/null 2>&1
code=$?
[ "${code}" -eq 64 ] && pass "unknown command exits 64" || fail "unknown command exited ${code}"

uid="$(run --entrypoint id "${image}" -u)"
[ "${uid}" = "10001" ] && pass "runs as uid 10001" || fail "uid is ${uid}"

run --entrypoint test "${image}" -r /opt/simtj/fixtures/zona-rio/SHA256SUMS \
  && pass "zona-rio fixture present" || fail "zona-rio fixture missing"

if [ "${failures}" -ne 0 ]; then
  echo "${failures} check(s) failed" >&2
  exit 1
fi
echo "all image checks passed"
