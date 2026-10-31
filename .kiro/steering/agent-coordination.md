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

## Full process reference

Work agreement, agent-to-agent dependency order, first assignments, delegation
prompt template, merge gates and the failure protocol:

#[[file:docs/REPOSITORY_AGENT_PLAYBOOK.md]]

`docs/KIRO_WEB_EXECUTION.md` is a superseded v1.1 version of the same process —
its path names and agent table are obsolete.
