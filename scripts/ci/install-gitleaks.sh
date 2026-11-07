#!/usr/bin/env bash
#
# install-gitleaks.sh — install a pinned, checksum-verified gitleaks binary onto
# PATH for the CI runner.
#
# Requirements 6.7 and 16.7: the CI_Workflow runs the Secrets_Scan over the pull
# request diff and over cdk.out/, and the scan of cdk.out/ must report zero
# findings. This installer provides the gitleaks binary that CI invokes as
#   gitleaks git --log-opts "origin/main..HEAD"
#   gitleaks dir cdk.out
# with the configuration in scripts/ci/gitleaks.toml. The open-source binary is
# used directly; the gitleaks GitHub Action requires an organization license,
# the binary does not.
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
# targets the linux x64 release asset.

set -euo pipefail

# --- Pinned release -----------------------------------------------------------
# gitleaks 8.30.1, asset for linux x86_64 (the CI runner platform).
readonly GITLEAKS_VERSION="8.30.1"
readonly GITLEAKS_ASSET="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"

# SHA-256 of the pinned asset above. Verified against the published
# GitHub release artifact for v8.30.1.
readonly GITLEAKS_SHA256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"

# The binary lives at the root of the archive.
readonly GITLEAKS_BIN_PATH="gitleaks"

readonly GITLEAKS_URL="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${GITLEAKS_ASSET}"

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
  printf '[install-gitleaks] %s\n' "$1"
}

fail() {
  printf '[install-gitleaks] ERROR: %s\n' "$1" >&2
  exit 1
}

main() {
  command -v curl >/dev/null 2>&1 || fail "curl is required but not found on PATH."
  command -v tar >/dev/null 2>&1 || fail "tar is required but not found on PATH."

  local archive="${WORK_DIR}/${GITLEAKS_ASSET}"

  log "Downloading gitleaks ${GITLEAKS_VERSION} from ${GITLEAKS_URL}"
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 \
    --output "${archive}" "${GITLEAKS_URL}" \
    || fail "download failed for ${GITLEAKS_URL}"

  # Verify the checksum BEFORE extracting or executing anything.
  log "Verifying SHA-256 (expected ${GITLEAKS_SHA256})"
  local actual_sha
  if command -v sha256sum >/dev/null 2>&1; then
    actual_sha="$(sha256sum "${archive}" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual_sha="$(shasum -a 256 "${archive}" | awk '{print $1}')"
  else
    fail "no SHA-256 tool found (need sha256sum or shasum)."
  fi

  if [ "${actual_sha}" != "${GITLEAKS_SHA256}" ]; then
    fail "SHA-256 mismatch for ${GITLEAKS_ASSET}: expected ${GITLEAKS_SHA256}, got ${actual_sha}. Refusing to install."
  fi
  log "Checksum verified."

  log "Extracting ${GITLEAKS_ASSET}"
  tar -xzf "${archive}" -C "${WORK_DIR}" \
    || fail "failed to extract ${GITLEAKS_ASSET}"

  local extracted_bin="${WORK_DIR}/${GITLEAKS_BIN_PATH}"
  [ -f "${extracted_bin}" ] || fail "expected binary not found at ${GITLEAKS_BIN_PATH} inside the archive."

  mkdir -p "${INSTALL_DIR}"
  install -m 0755 "${extracted_bin}" "${INSTALL_DIR}/gitleaks" \
    || fail "failed to install gitleaks into ${INSTALL_DIR}"

  log "Installed gitleaks to ${INSTALL_DIR}/gitleaks"

  # Put it on PATH for subsequent CI steps when running under GitHub Actions.
  if [ -n "${GITHUB_PATH:-}" ]; then
    printf '%s\n' "${INSTALL_DIR}" >>"${GITHUB_PATH}"
    log "Added ${INSTALL_DIR} to GITHUB_PATH"
  else
    log "GITHUB_PATH not set; ensure ${INSTALL_DIR} is on PATH to use gitleaks."
  fi
}

main "$@"
