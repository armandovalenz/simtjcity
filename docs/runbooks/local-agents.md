# Run the agent images locally (Apple Silicon Mac)

How to build, run and invoke the planning and evaluation agent images on your own machine, run the
Spín delegation flow without AWS, push the images to ECR and read the digests. Everything is driven by
`scripts/local-agents.sh`. Run `scripts/local-agents.sh help` for the variable list.

Not run by a development agent: the sandbox has no container engine and no AWS credentials. The
commands below are written from the Dockerfiles and the agent code, and the first run on your Mac is
their first execution. If a command fails, the failing line is the thing to fix.

## Prerequisites

- Docker Desktop (or Colima) with `buildx`. The images are `linux/arm64` only (AgentCore Runtime), so
  an Apple Silicon Mac builds and runs them natively. An Intel Mac emulates arm64 and is slow.
- `uv` and Python 3.12 for the offline commands, `pnpm` with Node 24 for the API test.
- AWS CLI v2 signed in to the dev account for run, invoke, push and live-eval
  (`aws sso login --profile <profile>`, then `export AWS_PROFILE=<profile>`).

## 1. Check without Docker (no AWS)

    scripts/local-agents.sh check

Runs `uv lock --check`, verifies every `COPY` source of both Dockerfiles exists and is allowed by the
`Dockerfile.dockerignore` allowlist, and runs the two `test_dockerfile.py` suites (arm64 stages,
non-root user, no secret or model id, no `evals/` or `testing/` content, entrypoint).

## 2. Spín delegation flow offline (no AWS, no Docker)

    scripts/local-agents.sh offline

Replays the Helper delegation tests and the Helper eval cases (recorded model, Fixture_Api FAKE,
`SPIN_DELEGATION_ENABLED` on for the delegation cases only) and the API test
`handlers/helper-delegation.test.ts` (Node 24 and pnpm; the step is skipped otherwise). It shows the Helper offering a delegation, one recorded request,
and the reply guard. It proves the code around the model, not model quality.

## 3. Build

    scripts/local-agents.sh build all        # or: planning | evaluation

Runs `docker buildx build --platform linux/arm64 -f services/agents/<agent>/Dockerfile -t
simtj-<agent>-agent:local --load .` from the repository root.

## 4. Run a container with real AWS access

Both images read `/simtj/<env>/.../apiBaseUrl` from SSM at start-up and call Bedrock, so a container
needs credentials for the dev account and a deployed dev API. There is no offline container mode.
`run` passes your credentials to the container by name from `aws configure export-credentials`, and
binds the port to `127.0.0.1` only.

Read the values from the deployed dev runtimes (no secret among them). Use the runtime ids from the
`SimTJ-Dev-Agents` stack outputs or `aws bedrock-agentcore-control list-agent-runtimes`:

    aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id <runtime-id> \
      --query environmentVariables

Planning, with delegation on for this container (`cdk.json` has it on in `dev` and off in `demo`;
this local variable does not change either):

    export AWS_REGION=us-west-2 SIMTJ_ENV_NAME=dev
    export BEDROCK_MODEL_ID=<from the planning runtime>
    export HELPER_MEMORY_ID=<...> HELPER_GUARDRAIL_ID=<...> HELPER_GUARDRAIL_VERSION=<...>
    export SPIN_DELEGATION_ENABLED=true
    scripts/local-agents.sh run planning

Evaluation:

    export BEDROCK_MODEL_ID=<from the evaluation runtime>
    export API_BASE_URL_PARAMETER=/simtj/dev/evaluation/apiBaseUrl
    scripts/local-agents.sh run evaluation

In a second terminal:

    scripts/local-agents.sh ping

The planning start-up also loads the Causal_Wording_List and fails fast without it, so a clean start
shows the packaged data is in the image.

## 5. Invoke a Spín delegation locally

With the planning container from step 4 running, use a real dev project and a dev user. The ids and
the token come from you, nothing is invented here. Get an access token as in
`docs/runbooks/demo-users.md` (a signed-in session, or `aws cognito-idp initiate-auth`), and read the
ids from the dev web app or API.

    read -rs SIMTJ_ACCESS_TOKEN && export SIMTJ_ACCESS_TOKEN
    export SIMTJ_CALLER_SUB=<sub of that user>
    export SIMTJ_PROJECT_ID=prj-... SIMTJ_AREA_ID=... SIMTJ_NETWORK_REVISION_ID=...
    export SIMTJ_SCENARIO_ID=... SIMTJ_SCENARIO_VERSION_ID=...      # optional
    export SIMTJ_MESSAGE='Interpret my last two completed runs.'     # optional
    scripts/local-agents.sh invoke-delegation

The JSON answer is the Helper chat response. With the flag on and at least two completed runs, its
`uiActions` can hold a `delegateToEvaluation` or `delegateToPlanning` action. The request only records
the intent. A planning or evaluation run starts from the web app, through the API gateway, and not from
this container. With the flag off the same message gets an ordinary answer.

## 6. Helper eval against live Bedrock (no Docker)

Uses your credentials, the real model and guardrail, and the Fixture_Api for tool reads. Cases named
`delegation-*` turn the flag on for that case only.

    export HELPER_MEMORY_ID=<...> HELPER_GUARDRAIL_ID=<...> HELPER_GUARDRAIL_VERSION=<...>
    scripts/local-agents.sh live-eval delegation-evaluation-en-us delegation-planning-en-us

It writes `recordings/<id>.live.json` and `out/live-metrics-<UTC>.json`. Do not commit the live
recordings unless you are re-baselining. See `services/agents/planning/evals/helper/README.md` for the
metrics to record. The evaluation agent has its own live recorder:
`uv run python services/agents/evaluation/evals/record.py --live --case <caseId>` with
`SIMTJ_LIVE_API_BASE_URL`, `SIMTJ_LIVE_ACCESS_TOKEN` and `BEDROCK_MODEL_ID` set (human only).

## 7. Push to ECR and read the digests

    scripts/local-agents.sh push dev            # tag defaults to the git short SHA

It logs in to ECR, builds each image for `linux/arm64` with `--push` to
`<account>.dkr.ecr.<region>.amazonaws.com/simtj-dev-planning` and `simtj-dev-evaluation`, then prints

    PLANNING_IMAGE_DIGEST=sha256:...
    EVALUATION_IMAGE_DIGEST=sha256:...

The repositories exist after the `SimTJ-Dev-Images` stack deploys, and their tags are immutable, so a
second push needs a new tag. To read digests of a tag already pushed:
`scripts/local-agents.sh digests dev <tag>`. Set the two values as repository variables, as in
`docs/runbooks/first-dev-deploy.md`, "Images", step C. Deploying is a separate step (the `deploy`
workflow). Pushing images does not deploy anything.

## What the sandbox could not verify

- `docker buildx build` of either image, `docker run`, and the container start-up.
- Any call to SSM, Bedrock, AgentCore Memory, Cognito or ECR.
- `cfn-guard validate` of the synthesized templates (the binary could not be downloaded).
