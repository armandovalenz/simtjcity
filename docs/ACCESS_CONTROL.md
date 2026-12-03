# Access control — SimTJ City MVP

Decision D-06 (user, 2026-10-31). The authority for code is the permission
matrix in `packages/contracts`. This document records the decision and the
AWS mechanism behind it.

## Roles

Roles are Cognito user pool groups. An Admin assigns exactly one role when
adding a user to the allowlist. A user's role applies inside every project
they are a member of; Admin applies to all projects.

| Role | Cognito group / token value |
|---|---|
| Admin | `simtj-admin` |
| Scenario Admin | `simtj-scenario-admin` |
| Scenario Runner | `simtj-scenario-runner` |
| 3D Player | `simtj-player` |

- A user in several groups gets the highest role (Admin > Scenario Admin > Scenario Runner > 3D Player).
- A user in none of the four groups is denied: no token is issued.
- Only allowlisted users exist in the pool. Self sign-up is disabled.

## Project membership

- Every project has a member list. Members are stored as DynamoDB items
  `PROJECT#<projectId>` / `MEMBER#<userSub>` with `addedBy` and `addedAt`.
- Only Admin creates and deletes projects and adds or removes members.
- Admin can see and act on every project without being a member.
- Every other role sees only projects where it is a member. A non-member gets
  `404 NOT_FOUND`, never a hint that the project exists.
- `ownerId` becomes `createdBy`; it no longer grants access by itself.

## Permission matrix

Y = allowed in projects where the user is a member (Admin: all projects).

| Permission | Admin | Scenario Admin | Scenario Runner | 3D Player |
|---|---|---|---|---|
| `project.view` (project, study areas, scenarios, versions read-only) | Y | Y | Y | Y |
| `project.create`, `project.delete` | Y | – | – | – |
| `project.members.manage` | Y | – | – | – |
| `studyArea.prepare` (drag the study-area box, network preparation; D-14) | Y | Y | – | – |
| `zones.manage` (draw and edit traffic zones, D-14) | Y | – | – | – |
| `demand.edit` (traffic inputs, OD table, build demand, switch demand, D-14) | Y | Y | – | – |
| `scenario.create`, `scenarioVersion.save` (edit) | Y | Y | – | – |
| `proposal.request`, `proposal.approve` (planning agent) | Y | Y | – | – |
| `run.create` | Y | Y | Y | – |
| `run.cancel` | Y (any) | Y (any in project) | own runs only | – |
| `run.viewLive` (MQTT progress, LIVE) | Y | Y | Y | – |
| `run.replay` (results, trajectories, REPLAY) | Y | Y | Y | Y |
| `comparison.create` | Y | Y | Y | – |
| `comparison.view` | Y | Y | Y | Y |
| `evaluation.request` (evaluation agent) | Y | Y | – | – |
| `evaluation.view` | Y | Y | Y | Y |
| `helper.use` (AI Helper chat, and listing and clearing Helper memory) | Y | Y | Y | Y |
| `admin.users.manage` (allowlist: add user, change role, disable, enable) | Y | – | – | – |
| `admin.limits`, `admin.fallbackFlag` | via deploy only | – | – | – |

### Durable Recommendation records

A `Recommendation` record (docs/DATA_MODEL.md) is read with `evaluation.view`, so it is visible to every member who can see evaluation reports. There is no separate permission to delete one: the route needs project membership and `evaluation.view`, and then the code allows the delete only to the user in `createdBy`, to the project's creator (its owner, the `createdBy` of the Project item) and to an Admin. Any other member who can read the record gets `403 FORBIDDEN`. Capturing a record for a completed delegated request also needs `evaluation.view`, plus whatever the source request's own `GET` route needs (planning requests need `proposal.request`), and writes nothing a read of that request would not show.

## Allowlist and sign-in (AWS)

1. **Allowlist = users an Admin creates.** Self sign-up is disabled. An Admin
   adds an email and one role in the web app; the API calls `AdminCreateUser`
   (no password, invitation message suppressed) and `AdminAddUserToGroup`.
   The first Admin of each Environment is created by a documented script.
2. **Passwordless sign-in.** The user enters their email on the managed login
   page; Cognito emails a one-time code through Amazon SES (`EMAIL_OTP` in the
   `USER_AUTH` flow, Essentials feature plan)
   ([docs](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html)).
   An email not on the allowlist gets no code and no account.
3. **Role in the token.** `cognito:groups` carries the user's group. A pre token
   generation trigger keeps exactly one value (the highest role) and fails
   sign-in when the user has none.
4. **Removing access.** An Admin disables the user and revokes their sessions
   (`AdminDisableUser`, `AdminUserGlobalSignOut`); changing a role takes
   effect at the next token refresh (at most 1 hour).
5. **Enforcement.** Every API handler, the IoT authorizer and the agent
   endpoints authorize server-side from the token role plus project
   membership, using the shared `authorize()` in `packages/contracts`. The web
   UI only hides or disables controls.

## Open points

- Early testing uses one verified SES sender address and the SES sandbox:
  each tester's address must be verified in SES before they get codes.
  Before real users: a domain with DKIM and SES production access (P1).
- Email one-time code is a single factor; MFA cannot be required with it.
  Passkeys are a later option.
- `evaluation.request` is withheld from Scenario Runner and 3D Player to bound Bedrock cost.
- Helper cost is bounded by the chat route throttle (1 rps, burst 3) and the per-turn tool/token caps.
  Confirm.

## Dev demo accounts (exception to D-03, ADR-016, amended by ADR-018)

In the `dev` Environment only, three demo accounts can sign in with a password
instead of an email one-time code: one `simtj-scenario-runner` and one
`simtj-player` with non-deliverable placeholder emails on the reserved
`demo.simtj.invalid` domain, and one `simtj-scenario-admin`,
`demo@company.invalid` (ADR-018), also on the reserved `.invalid` TLD. All three
are members of the demo project "Tijuana Happy"
(`prj-01m864vk8759tdznerd17vxw9z`) only. There is still no Admin demo account:
`simtj-admin` is forbidden for every demo user, and `simtj-scenario-admin` is
allowed only for `demo@company.invalid`. Credentials live in Secrets Manager
(`/simtj/dev/auth/demo-users`). Risks are shared credentials, no MFA and no email
recovery, and for the Scenario Admin account broader write rights in that one
project (create scenarios, save versions, prepare study areas, edit demand,
request and approve AI proposals, request evaluations, which cost Bedrock
money). The mitigations are dev only, one project, addresses that cannot receive
mail (no email code, no password reset), rotation, CloudTrail, session
revocation and scripted removal. Procedures are in `docs/runbooks/demo-users.md`.
Every other user still signs in with an email one-time code.
