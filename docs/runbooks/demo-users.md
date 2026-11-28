# Demo users runbook (dev only)

Procedure for the two password-capable demo accounts in the **dev** Environment
(ADR-016, an exception to D-03). A human operator runs every command here. A
development agent or CI never does.

| Username (placeholder email, cannot receive mail) | Role group | Role |
|---|---|---|
| `demo.runner.01@demo.simtj.invalid` | `simtj-scenario-runner` | Scenario Runner |
| `demo.player.01@demo.simtj.invalid` | `simtj-player` | 3D Player |

Both are members of project `prj-01m864vk8759tdznerd17vxw9z` only. There is no
Admin or Scenario Admin demo account. Credentials live in Secrets Manager secret
`/simtj/dev/auth/demo-users`. Everyone else keeps email one-time-code sign-in.

## What these roles can and cannot do

- **Scenario Runner:** view the project, create runs, cancel own runs, watch live
  progress (LIVE), replay results (REPLAY), create and view comparisons, view
  evaluations.
- **3D Player:** view the project, replay results (REPLAY), view comparisons and
  evaluations.
- **Neither can:** edit scenarios, save versions, edit demand or zones, prepare
  study areas, request or approve AI proposals, request evaluations, use the AI
  Helper (Spín stays withheld), manage members or users, or see any other project.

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
   is absent, creates each user (email verified, invitation suppressed, permanent
   password), adds the role group and calls
   `PUT /projects/{projectId}/members/{userSub}`. It prints usernames and roles
   only.

3. Read the passwords yourself:

   ```bash
   aws secretsmanager get-secret-value --secret-id /simtj/dev/auth/demo-users \
     --query SecretString --output text
   ```

## Sign in (presenters)

1. Open the dev web app and choose **Sign in**.
2. Use the demo password sign-in on the web app. It appears only when
   `/config.json` contains `demoPasswordLogin: true`. The web app then calls
   Cognito `InitiateAuth` / `RespondToAuthChallenge` directly at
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

It writes new passwords to the secret first (the previous version stays as
`AWSPREVIOUS`), sets them in Cognito and signs both users out everywhere. Rotate
after each demo round and whenever credentials were shared widely.

## Revoke sessions without rotating

```bash
scripts/revoke-user-sessions.sh dev demo.runner.01@demo.simtj.invalid
scripts/revoke-user-sessions.sh dev demo.player.01@demo.simtj.invalid
```

## Remove

With `SIMTJ_API_BASE_URL` and `SIMTJ_ADMIN_ACCESS_TOKEN` set as in Create:

```bash
scripts/remove-demo-users.sh dev
```

Per user it signs out all sessions, deletes the project membership through the
Members API, then deletes the Cognito user. It then asks whether to delete the
secret (type `delete`; deletion is immediate, with no recovery window). Safe to
re-run.

## Audit

Cognito `AdminCreateUser`, `AdminSetUserPassword`, `AdminDeleteUser` and sign-in
events appear in CloudTrail. Review them after each demo round.

## Limits and risks

- Shared credentials, no MFA and no email recovery for these two users.
- Dev only. The scripts refuse any Environment other than `dev` and refuse to
  touch a user in `simtj-admin` or `simtj-scenario-admin`.
- The Cognito pool, groups and clients are unchanged. The pool already allows
  `PASSWORD` as a first factor and the web client uses choice-based `USER_AUTH`.
