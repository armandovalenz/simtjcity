# Demo users runbook (dev only)

Procedure for the three password-capable demo accounts in the **dev**
Environment (ADR-016, an exception to D-03, amended by ADR-018). A human operator
runs every command here. A development agent or CI never does.

| Username (placeholder email, cannot receive mail) | Role group | Role |
|---|---|---|
| `demo.runner.01@demo.simtj.invalid` | `simtj-scenario-runner` | Scenario Runner |
| `demo.player.01@demo.simtj.invalid` | `simtj-player` | 3D Player |
| `demo@company.invalid` | `simtj-scenario-admin` | Scenario Admin (ADR-018) |

All three are members of project `prj-01m864vk8759tdznerd17vxw9z` ("Tijuana
Happy") only. There is no Admin demo account, and only `demo@company.invalid` may
be in `simtj-scenario-admin`. Credentials live in Secrets Manager secret
`/simtj/dev/auth/demo-users`. Everyone else keeps email one-time-code sign-in.

## What these roles can and cannot do

- **Scenario Runner:** view the project, create runs, cancel own runs, watch live
  progress (LIVE), replay results (REPLAY), create and view comparisons, view
  evaluations.
- **3D Player:** view the project, replay results (REPLAY), view comparisons and
  evaluations.
- **Scenario Admin:** everything the Scenario Runner can do, plus create
  scenarios and save scenario versions, prepare study areas, edit demand (traffic
  inputs, OD table, build and switch demand revisions), request and approve AI
  proposals, request evaluations (each one is a Bedrock call and costs money) and
  cancel any run in the project.
- **All three can** use the AI Helper (Spín), as every role holds `helper.use`.
- **Scenario Runner and 3D Player cannot:** edit scenarios, save versions, edit
  demand, prepare study areas, request or approve AI proposals, or request
  evaluations.
- **No demo account can:** manage members or users, draw or edit traffic zones
  (`zones.manage` is Admin only), create or delete projects, or see any other
  project.

The full matrix is in `docs/ACCESS_CONTROL.md`.

## Create

Prerequisites: AWS credentials for the dev account and region, `python3`, `curl`,
and the dev stack deployed (user pool `simtj-dev-users`, the dev API, the demo
project).

1. Get an Admin access token. An Admin signs in to the dev web app as usual, or
   uses the CLI with the Public_Client (`simtj-dev-web`) id from the Auth_Stack
   outputs:

   ```bash
   aws cognito-idp initiate-auth --auth-flow USER_AUTH --client-id <web-client-id> \
     --auth-parameters USERNAME=<admin-email>,PREFERRED_CHALLENGE=EMAIL_OTP
   aws cognito-idp respond-to-auth-challenge --client-id <web-client-id> \
     --challenge-name EMAIL_OTP --session <session> \
     --challenge-responses USERNAME=<admin-email>,EMAIL_OTP_CODE=<code>
   ```

   Use `AuthenticationResult.AccessToken`. It lives 60 minutes.

2. Export the inputs without echoing the token, then run the script:

   ```bash
   export SIMTJ_API_BASE_URL='https://<dev-api-base-url>'
   read -rs SIMTJ_ADMIN_ACCESS_TOKEN && export SIMTJ_ADMIN_ACCESS_TOKEN
   scripts/create-demo-users.sh dev
   ```

   The script is idempotent. It creates the secret with generated passwords if it
   is absent. If the secret exists but has no entry for a listed user (for example
   `demo@company.invalid` after an upgrade from two users), it generates a password
   for that user only and merges it into the secret; the other passwords stay as
   they are. It refuses a user that already exists in Cognito without a secret
   entry, because that password is unknown. It then creates each missing user
   (email verified, invitation suppressed, permanent password), adds the role
   group and calls `PUT /projects/{projectId}/members/{userSub}`. It prints
   usernames and roles only.

3. Read the passwords yourself:

   ```bash
   aws secretsmanager get-secret-value --secret-id /simtj/dev/auth/demo-users \
     --query SecretString --output text
   ```

## Sign in (presenters)

1. Open the dev web app and choose **Sign in**.
2. When `/config.json` contains `demoPasswordLogin: true`, the sign-in page opens
   directly on the **Demo account sign-in** form (username and password). **Sign
   in with email code instead** sits below the form as the secondary option; do
   not use it for these users. The web app calls Cognito `InitiateAuth` /
   `RespondToAuthChallenge` directly at
   `https://cognito-idp.<region>.amazonaws.com`.
3. Username: the placeholder email from the table. Password: from the secret.

### Dev-only web flag
The CDK context key `demoPasswordLogin` (`true` in the `dev` block of
`infrastructure/cdk/cdk.json`) does two things: it adds `demoPasswordLogin: true`
to the web runtime config, and it adds `https://cognito-idp.<region>.amazonaws.com`
(region from config) to the CSP `connect-src`. It is absent in `demo`, and
`loadConfig` rejects it there with `SIMTJ_CONFIG_INVALID: demoPasswordLogin`.
Changing it needs a Web stack deploy. Remove the key to turn the form off.

Do not use "email me a code" for these users. The address cannot receive mail.

## Rotate

```bash
scripts/rotate-demo-user-passwords.sh dev
```

It checks that every demo user exists and is only in its own role group, writes
new passwords for all three to the secret first (the previous version stays as
`AWSPREVIOUS`), sets them in Cognito and signs every demo user out everywhere.
Run `create-demo-users.sh` first if a user is missing. Rotate after each demo
round and whenever credentials were shared widely.

## Revoke sessions without rotating

```bash
scripts/revoke-user-sessions.sh dev demo.runner.01@demo.simtj.invalid
scripts/revoke-user-sessions.sh dev demo.player.01@demo.simtj.invalid
scripts/revoke-user-sessions.sh dev demo@company.invalid
```

## Remove

With `SIMTJ_API_BASE_URL` and `SIMTJ_ADMIN_ACCESS_TOKEN` set as in Create:

```bash
scripts/remove-demo-users.sh dev
```

It covers all three users. Per user it checks the role group, signs out all
sessions, deletes the project membership through the Members API, then deletes
the Cognito user. It then asks whether to delete the secret (type `delete`; deletion is immediate, with no recovery window). Safe to
re-run.

## Audit

Cognito `AdminCreateUser`, `AdminSetUserPassword`, `AdminDeleteUser` and sign-in
events appear in CloudTrail. Review them after each demo round.

## Limits and risks

- Shared credentials, no MFA and no email recovery for these three users. The
  addresses cannot receive mail, so there is no email code and no password
  reset.
- The Scenario Admin account (ADR-018) holds broader write rights than the other
  two: it can create scenarios, save versions, prepare study areas, edit demand,
  request and approve AI proposals and request evaluations, which spend Bedrock
  money. Anyone with the shared password can do all of that in "Tijuana Happy".
  Rotate after every demo round, and check CloudTrail and the project's
  scenario versions afterwards.
- Dev only. The scripts refuse any Environment other than `dev`, refuse to touch
  a user in `simtj-admin`, and refuse the runner or the player if either is in
  `simtj-scenario-admin`. Only `demo@company.invalid` may hold that group.
- The Cognito pool, groups and clients are unchanged. The pool already allows
  `PASSWORD` as a first factor and the web client uses choice-based `USER_AUTH`.
