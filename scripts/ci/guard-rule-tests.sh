#!/usr/bin/env bash
#
# guard-rule-tests.sh — run the cfn-guard unit tests for every Guard rule file.
#
# `cfn-guard test` takes ONE rules file (-r) and ONE test file or directory (-t).
# Passing two directories fails with an I/O error. Its `--dir` mode pairs files
# by naming convention and silently skips (exit 0) any rule without a match, so
# a rule with no tests would pass unnoticed. This script pairs
#   rules/<name>.guard  <->  tests/<name>_tests.yaml
# explicitly, fails when a rule has no test file or when any test fails, and
# runs every pair before reporting so one failure does not hide another.
set -euo pipefail

readonly GUARD_DIR="${GUARD_DIR:-infrastructure/cdk/guard}"
readonly RULES_DIR="${GUARD_DIR}/rules"
readonly TESTS_DIR="${GUARD_DIR}/tests"

failed=0
count=0
shopt -s nullglob
for rule in "${RULES_DIR}"/*.guard; do
  name="$(basename "${rule}" .guard)"
  tests="${TESTS_DIR}/${name}_tests.yaml"
  count=$((count + 1))
  echo "=== ${name}"
  if [ ! -f "${tests}" ]; then
    echo "ERROR: no test file ${tests} for rule ${rule}" >&2
    failed=$((failed + 1))
    continue
  fi
  if cfn-guard test --rules-file "${rule}" --test-data "${tests}"; then
    echo "--- ${name}: OK"
  else
    echo "--- ${name}: FAILED" >&2
    failed=$((failed + 1))
  fi
done

if [ "${count}" -eq 0 ]; then
  echo "ERROR: no .guard files found in ${RULES_DIR}" >&2
  exit 1
fi
if [ "${failed}" -ne 0 ]; then
  echo "${failed} of ${count} Guard rule file(s) failed or lack tests." >&2
  exit 1
fi
echo "All ${count} Guard rule files passed their tests."
