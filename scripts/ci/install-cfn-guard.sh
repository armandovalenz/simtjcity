#!/usr/bin/env bash
#
# install-cfn-guard.sh — install a pinned, checksum-verified AWS CloudFormation
# Guard (cfn-guard) binary onto PATH for the CI runner.
#
# Requirement 6.6: the CI_Workflow runs the Guard_Check against cdk.out/ after
# synth. This installer provides the cfn-guard binary that CI invokes as
#   cfn-guard validate -r infrastructure/cdk/guard/rules -d cdk.out --show-summary fail
#   scripts/ci/guard-rule-tests.sh   (runs cfn-guard test per rule file)
#
# Security conventions (these are download scripts — treat the artifact as
# untrusted until its checksum is verified):
#   - Pin an exact release version and an expected SHA-256.
#   - Verify the SHA-256 of the downloaded archive BEFORE extracting or running
#     anything from it. A mismatch is a hard, loud, non-zero failure.
#   - Download over HTTPS from the official GitHub releases only.
#   - Never pipe curl straight into a shell.
#   - No interactive input; `set -euo pipefail`; every expansion quoted;
#     a temp dir that is always cleaned up.
#
# The CI runner is ubuntu-latest (linux, x86_64) per task 24.1, so this installer
# targets the x86_64 ubuntu release asset.

set -euo pipefail

# --- Pinned release -----------------------------------------------------------
# cfn-guard 3.2.1, asset for x86_64 ubuntu (the CI runner platform).
readonly CFN_GUARD_VERSION="3.2.1"
readonly CFN_GUARD_ASSET="cfn-guard-v3-x86_64-ubuntu-latest.tar.gz"

# SHA-256 of the pinned asset above. Verified against the published
# GitHub release artifact for 3.2.1.
readonly CFN_GUARD_SHA256="09c2b8cfd81d513374a8da89d4805dc55006a3da52bbf598e272022d4d198e94"

# The binary lives under a top-level directory named after the asset.
readonly CFN_GUARD_BIN_PATH="cfn-guard-v3-x86_64-ubuntu-latest/cfn-guard"

readonly CFN_GUARD_URL="https://github.com/aws-cloudformation/cloudformation-guard/releases/download/${CFN_GUARD_VERSION}/${CFN_GUARD_ASSET}"

# --- Install destination ------------------------------------------------------
# Default to a user-writable bin dir; override with INSTALL_DIR if desired.
readonly INSTALL_DIR="${INSTALL_DIR:-${HOME}/.local/bin}"

# --- Temp workspace (always cleaned up) ---------------------------------------
WORK_DIR="$(mktemp -d)"
readonly WORK_DIR
cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

log() {
  printf '[install-cfn-guard] %s\n' "$1"
}

fail() {
  printf '[install-cfn-guard] ERROR: %s\n' "$1" >&2
  exit 1
}

main() {
  command -v curl >/dev/null 2>&1 || fail "curl is required but not found on PATH."
  command -v tar >/dev/null 2>&1 || fail "tar is required but not found on PATH."

  local archive="${WORK_DIR}/${CFN_GUARD_ASSET}"

  log "Downloading cfn-guard ${CFN_GUARD_VERSION} from ${CFN_GUARD_URL}"
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 \
    --output "${archive}" "${CFN_GUARD_URL}" \
    || fail "download failed for ${CFN_GUARD_URL}"

  # Verify the checksum BEFORE extracting or executing anything.
  log "Verifying SHA-256 (expected ${CFN_GUARD_SHA256})"
  local actual_sha
  if command -v sha256sum >/dev/null 2>&1; then
    actual_sha="$(sha256sum "${archive}" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual_sha="$(shasum -a 256 "${archive}" | awk '{print $1}')"
  else
    fail "no SHA-256 tool found (need sha256sum or shasum)."
  fi

  if [ "${actual_sha}" != "${CFN_GUARD_SHA256}" ]; then
    fail "SHA-256 mismatch for ${CFN_GUARD_ASSET}: expected ${CFN_GUARD_SHA256}, got ${actual_sha}. Refusing to install."
  fi
  log "Checksum verified."

  log "Extracting ${CFN_GUARD_ASSET}"
  tar -xzf "${archive}" -C "${WORK_DIR}" \
    || fail "failed to extract ${CFN_GUARD_ASSET}"

  local extracted_bin="${WORK_DIR}/${CFN_GUARD_BIN_PATH}"
  [ -f "${extracted_bin}" ] || fail "expected binary not found at ${CFN_GUARD_BIN_PATH} inside the archive."

  mkdir -p "${INSTALL_DIR}"
  install -m 0755 "${extracted_bin}" "${INSTALL_DIR}/cfn-guard" \
    || fail "failed to install cfn-guard into ${INSTALL_DIR}"

  log "Installed cfn-guard to ${INSTALL_DIR}/cfn-guard"

  # Put it on PATH for subsequent CI steps when running under GitHub Actions.
  if [ -n "${GITHUB_PATH:-}" ]; then
    printf '%s\n' "${INSTALL_DIR}" >>"${GITHUB_PATH}"
    log "Added ${INSTALL_DIR} to GITHUB_PATH"
  else
    log "GITHUB_PATH not set; ensure ${INSTALL_DIR} is on PATH to use cfn-guard."
  fi
}

main "$@"
