#!/usr/bin/env bash
#
# lib/demo-users.sh — shared helpers for the dev demo-user operator scripts
# (create-demo-users.sh, remove-demo-users.sh, rotate-demo-user-passwords.sh).
# ADR-016 (exception to D-03). SOURCED, never executed. Makes no aws call at
# source time. Passwords are never printed by any function here.

# The Secrets Manager secret holding the demo credentials (dev only).
readonly DEMO_SECRET_ID='/simtj/dev/auth/demo-users'
readonly DEMO_USER_POOL_NAME='simtj-dev-users'
# The demo project every demo user is a member of (and no other project).
# shellcheck disable=SC2034 # used by the sourcing scripts
readonly DEMO_DEFAULT_PROJECT_ID='prj-01m864vk8759tdznerd17vxw9z'
# username:group. Placeholder emails on the reserved `.invalid` TLD (RFC 2606):
# they can never receive mail. One user per role; no admin or scenario-admin.
readonly DEMO_USERS=(
  'demo.runner.01@demo.simtj.invalid:simtj-scenario-runner'
  'demo.player.01@demo.simtj.invalid:simtj-player'
)
# Groups a demo user must never be in.
readonly DEMO_FORBIDDEN_GROUPS=('simtj-admin' 'simtj-scenario-admin')

demo_err() {
  printf '%s: %s\n' "${DEMO_PROG:-demo-users}" "$*" >&2
}

# demo_resolve_pool — print the dev user pool id (resolved by name).
demo_resolve_pool() {
  local id
  id="$(
    aws cognito-idp list-user-pools \
      --max-results 60 \
      --query "UserPools[?Name=='${DEMO_USER_POOL_NAME}'].Id | [0]" \
      --output text
  )"
  if [ -z "${id}" ] || [ "${id}" = "None" ]; then
    demo_err "could not resolve a user pool named ${DEMO_USER_POOL_NAME}."
    return 1
  fi
  printf '%s' "${id}"
}

# demo_require_api_env — the Members API needs a base URL and an Admin access
# token. Both come from the environment (never argv, never printed).
demo_require_api_env() {
  if [ -z "${SIMTJ_API_BASE_URL:-}" ]; then
    demo_err "SIMTJ_API_BASE_URL is not set (the dev API base URL, no trailing slash)."
    return 1
  fi
  case "${SIMTJ_API_BASE_URL}" in
    https://*) ;;
    *)
      demo_err "SIMTJ_API_BASE_URL must start with https://."
      return 1
      ;;
  esac
  if [ -z "${SIMTJ_ADMIN_ACCESS_TOKEN:-}" ]; then
    demo_err "SIMTJ_ADMIN_ACCESS_TOKEN is not set (an Admin access token; see docs/runbooks/demo-users.md)."
    return 1
  fi
}

# demo_member_call <PUT|DELETE> <projectId> <userSub> <ok-status...>
# Calls the Members API with the Admin token. The token is sent through a header
# read from stdin (curl -H @-), so it never appears in a process listing.
demo_member_call() {
  local method="$1" project="$2" sub="$3"
  shift 3
  local status
  status="$(
    printf 'Authorization: Bearer %s\n' "${SIMTJ_ADMIN_ACCESS_TOKEN}" |
      curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
        --request "${method}" -H @- \
        "${SIMTJ_API_BASE_URL%/}/projects/${project}/members/${sub}"
  )" || {
    demo_err "${method} member call failed to reach the API."
    return 1
  }
  local ok
  for ok in "$@"; do
    if [ "${status}" = "${ok}" ]; then
      return 0
    fi
  done
  demo_err "${method} membership returned HTTP ${status} (expected: $*)."
  return 1
}

# demo_user_sub <poolId> <username> — print the sub, or nothing if absent.
demo_user_sub() {
  aws cognito-idp admin-get-user \
    --user-pool-id "$1" --username "$2" \
    --query "UserAttributes[?Name=='sub'].Value | [0]" --output text 2>/dev/null || true
}

# demo_check_groups <poolId> <username> <expectedGroup> — fail when the user is
# in a forbidden group or in any group other than the expected one.
demo_check_groups() {
  local groups g f
  groups="$(
    aws cognito-idp admin-list-groups-for-user \
      --user-pool-id "$1" --username "$2" \
      --query 'Groups[].GroupName' --output text
  )"
  for g in ${groups}; do
    for f in "${DEMO_FORBIDDEN_GROUPS[@]}"; do
      if [ "${g}" = "${f}" ]; then
        demo_err "refusing: $2 is in forbidden group ${f}."
        return 1
      fi
    done
    if [ "${g}" != "$3" ]; then
      demo_err "refusing: $2 is in unexpected group ${g}."
      return 1
    fi
  done
}

# demo_gen_password — print a strong random password (24 chars, all four
# classes; the pool policy minimum is 12).
demo_gen_password() {
  python3 -c '
import secrets, string
symbols = "!@#$%^&*()-_=+[]{}"
alphabet = string.ascii_letters + string.digits + symbols
pw = [secrets.choice(string.ascii_uppercase), secrets.choice(string.ascii_lowercase),
      secrets.choice(string.digits), secrets.choice(symbols)]
pw += [secrets.choice(alphabet) for _ in range(20)]
secrets.SystemRandom().shuffle(pw)
print("".join(pw))
'
}

# demo_secret_json_new — print the secret JSON for all DEMO_USERS with fresh
# passwords. Passwords flow through a pipe into python3 and are not printed.
demo_secret_json_new() {
  local entry pwlist=""
  for entry in "${DEMO_USERS[@]}"; do
    pwlist+="${entry}"$'\t'"$(demo_gen_password)"$'\n'
  done
  printf '%s' "${pwlist}" | python3 -c '
import json, sys
users = []
for line in sys.stdin.read().splitlines():
    entry, pw = line.split("\t")
    username, group = entry.rsplit(":", 1)
    users.append({"username": username, "password": pw, "group": group})
sys.stdout.write(json.dumps({"users": users}))
'
}

# demo_secret_get_json — print the secret string, or nothing when absent.
demo_secret_get_json() {
  aws secretsmanager get-secret-value --secret-id "${DEMO_SECRET_ID}" \
    --query SecretString --output text 2>/dev/null || true
}

# demo_secret_password <json> <username> — print that user's password (the JSON
# goes in on stdin so it is not on argv). Fails when missing or malformed.
demo_secret_password() {
  printf '%s' "$1" | python3 -c '
import json, sys
want = sys.argv[1]
doc = json.load(sys.stdin)
for u in doc.get("users", []):
    if u.get("username") == want and isinstance(u.get("password"), str) and len(u["password"]) >= 12:
        print(u["password"])
        sys.exit(0)
sys.exit(1)
' "$2"
}

# demo_set_password <poolId> <username> <password> — permanent password.
demo_set_password() {
  aws cognito-idp admin-set-user-password \
    --user-pool-id "$1" --username "$2" --password "$3" --permanent >/dev/null
}
