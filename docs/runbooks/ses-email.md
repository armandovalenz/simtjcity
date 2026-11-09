# SES email runbook — Cognito sign-in codes

This is the **SES_Runbook** (`docs/runbooks/ses-email.md`): the manual procedure a
human operator follows to stand up Amazon SES as the sender of the Cognito
one-time sign-in codes for one Environment (`dev` or `demo`).

SimTJ City sends every Cognito email through SES with `DEVELOPER` sending from the
**Sender_Address** `noreply@forkork.com` (the `sesSenderLocalPart`@`sesSenderDomain`
pair). The `forkork.com` zone and its SES identity may already be owned by the
separate **Kork_App** in the same account — these steps never create or modify a
Kork_App resource, they only read it and reuse it where present.

No step here is run by a development agent or by CI. Every `aws` command below is
run by a human operator with credentials for the target account and region. The
infrastructure code that these steps deploy lives in
`infrastructure/cdk/lib/stacks/auth-stack.ts` (the Ses_Identity, DKIM records,
configuration set, `SesVerificationWaiter` and Cognito email wiring) and
`infrastructure/cdk/lib/config.ts` (the SES context keys and the three SES modes).

Target region is read from CDK context and the environment (`us-west-2` for this
deployment); do not hardcode it. Run every command against the target account and
region before you deploy.

## 1. Pre-checks — before deploy

Run these read-only checks in the **target account and region** first. They decide
whether the SES domain identity must be created by this app (`DOMAIN_CREATE`) or
already exists and should only be referenced (`DOMAIN_EXISTING`).

1. **Does the SES domain identity already exist?** The Kork_App or the sibling
   Environment may already own it.

   ```bash
   aws sesv2 get-email-identity --email-identity forkork.com
   ```

   - If this returns an identity, set `sesExistingIdentity` to `true` for this
     Environment (see section 2). The Auth_Stack will then reference the identity
     by name and create no new one — this is the `DOMAIN_EXISTING` mode.
   - If this fails with a not-found error, the identity does not exist yet. Leave
     `sesExistingIdentity` unset/`false` — the Auth_Stack creates the domain
     identity with Easy DKIM, which is the `DOMAIN_CREATE` mode.

2. **Confirm the hosted zone.** The DKIM `CNAME`s are written into this Route 53
   public hosted zone, so confirm its zone name is `forkork.com`:

   ```bash
   aws route53 get-hosted-zone --id <sesHostedZoneId>
   ```

   The `HostedZone.Name` in the output must be `forkork.com.`. This zone ID is the
   deploy-time `sesHostedZoneId` from section 2.

3. **Read the existing SPF and DMARC records.** Confirm that the zone's SPF and
   DMARC records already allow SES mail aligned by DKIM, and that nothing here will
   conflict with the Kork_App's records:

   ```bash
   aws route53 list-resource-record-sets --hosted-zone-id <sesHostedZoneId> \
     --query "ResourceRecordSets[?Type=='TXT' && (Name=='forkork.com.' || Name=='_dmarc.forkork.com.')]"
   ```

   or, reading DNS directly:

   ```bash
   dig +short TXT forkork.com          # SPF
   dig +short TXT _dmarc.forkork.com   # DMARC
   ```

   DKIM-based alignment is sufficient for Cognito here; a missing SPF `include` is
   acceptable because Easy DKIM signs the mail. Record what you found in the
   execution log (section 8).

These pre-checks establish which SES mode applies: an existing identity means
`DOMAIN_EXISTING`, no identity means `DOMAIN_CREATE`, and no domain at all means
the `EMAIL_FALLBACK` path of section 6.

## 2. Per-Environment cdk.json keys and deploy-time sesHostedZoneId

Set the SES context keys per Environment in the committed
`infrastructure/cdk/cdk.json` under `context.environments.<env>`. `config.ts`
reads them and resolves exactly one **SES mode**:

| Context key | Purpose |
|---|---|
| `sesSenderDomain` | The sender domain, `forkork.com`. When set, selects a domain mode. |
| `sesSenderLocalPart` | The local part of the Sender_Address; default `noreply`. No mailbox is needed. |
| `sesExistingIdentity` | `true` when the SES domain identity already exists → `DOMAIN_EXISTING`; otherwise `DOMAIN_CREATE`. Default `false`. |
| `sesSenderEmail` | The single verified sender address for the fallback mode; used only when `sesSenderDomain` is not set. |
| `sesRequireProductionAccess` | P1 gate (section 7). Default `false`. |
| `emailSandbox` | `true` while the account is in the SES sandbox (section 4). Default `true`. |

The three modes resolved by `config.ts` (`SesMode`):

- **`DOMAIN_CREATE`** — `sesSenderDomain` set and `sesExistingIdentity` not `true`.
  The Auth_Stack creates the SES domain identity with Easy DKIM and, when a
  `sesHostedZoneId` is known, writes the three DKIM `CNAME`s.
- **`DOMAIN_EXISTING`** — `sesSenderDomain` set and `sesExistingIdentity` is
  `true`. The Auth_Stack references the existing identity by name and creates no
  identity and no DKIM records.
- **`EMAIL_FALLBACK`** — `sesSenderDomain` not set, `sesSenderEmail` set. A single
  verified email-address identity, no domain, no DKIM (section 6).

**`sesHostedZoneId` is supplied at deploy time, not committed.** It is the deploy
input (passed as a `-c sesHostedZoneId=<id>` context override or the agreed deploy
environment variable) and is committed to `cdk.json` only if the zone ID is known
and agreed. A credential-free synth with an unset zone ID creates no DKIM records
and no verification waiter.

## 3. Post-deploy verification and DKIM SUCCESS check

After the Auth_Stack deploy, confirm the identity is verified and DKIM is
`SUCCESS` before any tester signs in:

```bash
aws sesv2 get-email-identity --email-identity forkork.com
```

In the output, confirm both:

- `VerifiedForSendingStatus` is `true`, and
- `DkimAttributes.Status` is `SUCCESS`.

Wait until both are green before anyone attempts to receive a sign-in code. On the
domain-create path with a known `sesHostedZoneId`, the Auth_Stack's
`SesVerificationWaiter` (design IS-3) already blocks the Cognito email
configuration until verification and DKIM reach `SUCCESS`, so a successful deploy
implies these are green; this manual check confirms it from the operator's side.
If the waiter times out (60 minutes), check that the DKIM `CNAME`s resolve in the
zone, then redeploy — with `sesExistingIdentity=true` for that Environment if the
`RETAIN`ed identity already exists.

## 4. Tester_Identity verification while in the sandbox

While the account is in the **SES sandbox**, SES only delivers to **verified
identities**. Every recipient — including the first Admin — must have their own
email address verified as a **Tester_Identity** before they can receive a sign-in
code. Create one identity per tester:

```bash
aws sesv2 create-email-identity --email-identity tester@example.com
```

SES sends a verification email to that address; the tester must click the
verification link. Only after their address is verified will Cognito's sign-in
code reach them in the sandbox. Verify each tester's address **before** the Admin
adds that tester to the allowlist. This sandbox restriction is lifted once the
account has production access (section 7).

## 5. First Admin with scripts/create-first-admin.sh

Bootstrap the very first administrator of an Environment with the First_Admin_Script.
A new Environment has an empty user pool and an empty `simtj-admin` group, so this
out-of-band step creates the first Admin:

```bash
scripts/create-first-admin.sh --env <env> <email>
```

The script creates one passwordless Cognito user (admin-created, `email_verified=true`,
`MessageAction` `SUPPRESS`, no password — email OTP sign-in) and adds it to the
`simtj-admin` group. The email address is supplied **only** as the positional
argument at run time; there is no email literal in the script source.

The script **must be run interactively by a human** from a TTY. It refuses to run
unattended (under CI or an agent) and exits non-zero without calling AWS. While the
account is still in the sandbox, the first Admin's address must also be verified as
a Tester_Identity (section 4) before they can receive their sign-in code.

## 6. Email-address fallback

Use the `EMAIL_FALLBACK` mode only when **no** `sesSenderDomain` is configured —
for a quick dev setup, or when no Route 53 hosted zone is available. Set
`sesSenderEmail` to a single sender address in `cdk.json` for that Environment; the
Auth_Stack then creates one SES **email-address identity** (no domain identity, no
DNS record, no DKIM record). Open the SES verification email that SES sends to the
`sesSenderEmail` address and click the verification link.

Limits of this mode:

- No DKIM alignment, so deliverability and reputation are weaker than the domain
  path.
- Only that one verified address can be the sender.
- It is intended as a fallback for setup without a zone, not for the demo
  Environment. Prefer the domain identity (`DOMAIN_CREATE` / `DOMAIN_EXISTING`)
  wherever a hosted zone exists.

## 7. P1 production access and dedicated subdomain

**P1, deferred.** Before real users (beyond verified testers) sign in, request SES
**production access** to leave the sandbox. This is done through the AWS console or
AWS Support for the target account and region; there is no `cdk` step for it.
Confirm the account status with:

```bash
aws sesv2 get-account
```

and check that `ProductionAccessEnabled` is `true`. The `sesRequireProductionAccess`
context key gates this: when it is `true` and the deploy targets `demo`, the deploy
path reads the account status and refuses to deploy until production access is
granted (criterion 29).

Optionally, move the Sender_Address to a **dedicated sending subdomain** such as
`mail.forkork.com`, so SES sending is isolated from the Kork_App's use of the apex
`forkork.com` domain. This keeps bounce and complaint reputation attributable to
SimTJ City alone.

## 8. Execution log

Record each run of this runbook below. Keep one row per deploy/verification pass.

**The first Admin's email address is kept OUT of git.** Record it only in the
operator's own private log, never in this committed file — matching the
First_Admin_Script's rule that the email is only ever passed as a run-time argument
and never written into source. The table here carries no email address.

| Date | Operator | Environment | Account ID | Region |
|---|---|---|---|---|
| YYYY-MM-DD | | dev / demo | | us-west-2 |
