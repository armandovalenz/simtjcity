---
inclusion: auto
name: agent-coordination
description: Multi-agent branch, PR, path-ownership and merge rules for SimTJ City. Use when starting a spec task, creating a branch, opening or reviewing a pull request, changing shared contracts, or coordinating parallel agents.
---

# Multi-agent coordination

Kiro development agents (which write this repo) are separate from the two Strands
product agents (which run on AgentCore and serve users). Nothing here applies to
the product agents.

## Non-negotiable rules

1. **One agent, one bounded spec task, one branch, one PR.** Branch naming:
   `feat/<spec>-<task>`. `main` is protected.
2. **Stay inside your owned paths.** The authoritative ownership table is in
   `structure.md`, which also resolves the overlaps left in the spec headers.
3. **Contracts merge first.** Any change to `packages/contracts` goes in a
   dedicated PR with no feature code. Dependent branches rebase after it lands.
4. **Never unilaterally change a shared schema.** S3 key layout, DynamoDB key
   schema, MQTT event schema and the run manifest require a contracts PR with
   updated fixtures before any consumer changes.
5. **Serialized merge for shared files**: `packages/contracts/**`,
   `.kiro/steering/**`, `infrastructure/cdk/**`, root workspace manifests, and
   `apps/web` shared/config paths. One open PR at a time.
6. **Never commit secrets**, AWS keys, IoT certificates, proprietary or
   personal-location geodata, bulk SUMO output, or copyrighted map-tile caches.
   `.gitignore` enforces much of this; it is not a substitute for checking.
7. **No cloud deploys from an agent session** without explicit human approval.
   `cdk synth` and unit tests are always permitted. A human reviews IAM, budget
   and AgentCore exposure.
8. **Report what actually ran.** Never claim a cloud or SUMO execution that did
   not happen. A labeled local-fixture implementation plus a stated blocker is an
   acceptable deliverable; a fabricated result is not.
9. **No scope expansion.** Implement the assigned acceptance criteria. Do not
   regenerate unrelated architecture or add unrelated formatting churn.

## Every PR reports

- Spec ID and requirement-to-test traceability.
- Tests actually run, with command output.
- Tests blocked, and precisely what blocks them.
- Assumptions made.
- Functional evidence (output, logs, screenshots as supporting material only).
- Known risks and rollback path.

The integration owner reviews the full vertical chain before acceptance.

## Merge gates

- A changed API is reviewed against the `packages/contracts` fixtures, and
  backward compatibility is stated explicitly.
- Merge only after lint, TypeScript build, Python unit tests and CDK synth pass,
  where they apply.
- A test that needs AWS credentials is labeled environment-dependent and has a
  local-fixture alternative.
- Rebase dependent branches after a contracts PR lands. Run one integrated CI
  pipeline before a demo.

## Failure protocol

When blocked by permissions, an unavailable AWS service, OSM limits or network
extraction, submit a working local-fixture implementation plus a clearly
labeled blocker. Never substitute simulated results for an actual SUMO
execution when marking full acceptance.

## Task prompt template

> Implement only `.kiro/specs/<SPEC>/tasks.md` task `<ID>` and the tests it
> directly requires. Read that spec's `requirements.md` and `design.md` first.
> Stay inside the owned paths in `structure.md` and the locked stack in
> `tech.md`. Do not change shared contracts outside a separate contracts PR.
> Deliver tested code, the commands you ran with their output, assumptions,
> remaining blockers and a PR. Do not claim cloud tests ran if they did not.

Wave order and exit gates are in `docs/AIDLC_SPEC_MAP.md`.

## Running tasks with the right agent

Kiro does not auto-route a task to its owning agent. Routing is either manual
(you pick the agent in the picker) or via sub-agent delegation (an agent with the
`subagent` tool delegates, and Kiro picks the specialist by its `description`).
This repo operationalizes the ownership table three ways:

1. **Owner banner in every `tasks.md`.** Each spec's `tasks.md` opens with an
   `> **Owner:**` banner naming the owning agent. It is generated from this
   table and `structure.md` by `scripts/add-task-owner-banner.py` (idempotent;
   re-run it if ownership changes). The banner is per spec, not per task — the
   per-task constraints are the checklist and the task-prompt template above.
2. **`simtj-orchestrator` agent.** A dispatch-only agent (`.kiro/agents/
   simtj-orchestrator.md`) that reads a task, finds the owner in `structure.md`,
   and delegates to that specialist by name. Use it for multi-area requests or
   when you want the table enforced automatically. It cannot write files itself.
3. **The `enforce-agent-ownership` hook.** A `UserPromptSubmit` reminder that
   nudges whichever agent is active to check ownership and delegate before
   editing across a boundary. A reminder, not a hard gate.

**Recommended flow.** For a single spec task, switch the picker to the banner's
owner and use the task-prompt template. For work that spans owners, drive it
through `simtj-orchestrator`, which splits per owner, sequences contracts first,
and serializes shared-file paths. Spec execution via `/spec run` still runs under
the built-in Spec agent — the banner makes the intended owner visible there, but
Kiro will not switch agents on its own, so honor it manually or delegate.
