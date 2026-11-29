// SUBSTITUTED backend for the Spín proposal slice (ai-planning-agent task 21.1). A Contract Fake.
//
// What this is: one stateful in-process stand-in for API Gateway + the Helper_API, the Approval
// endpoint and the reject endpoint, answering through `page.route`. Its read side serves the real
// committed Zona Río reference revision (`fixtures/zona-rio/reference`, read only). Its replies are
// parsed with the real contract schemas (`HelperChatResponse`, `ScenarioVersion`, `StudyArea`, ...),
// and every draft is checked with the real `checkPatchSetReferences` against the reference
// network-id-index, so a draft naming a road segment that does not exist cannot slip in.
//
// What this is NOT: the Helper_Proposal_Persister, the Patch_Set_Validator, the Approval_Endpoint,
// DynamoDB, S3 or the planning agent. The product agent is replaced by a scripted reply table
// (`DRAFTS`, hand-authored, not model output); the real persister/approval code is covered by
// services/api tests, not by this file. No AWS or Bedrock call is made and none is claimed.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Route } from '@playwright/test';
import {
  CURRENT_SCHEMA_VERSION,
  checkPatchSetReferences,
  parseContract,
  type NetworkIdIndex,
  type Operation,
} from '@simtj/contracts';
import { REPO_ROOT } from '../src/local/synth.js';
export const API_ORIGIN = 'https://api.e2e.invalid';
export const ARTIFACT_ORIGIN = 'https://artifacts.e2e.invalid';
export const PROJECT_ID = 'prj-fixture-zona-rio';
export const AREA_ID = 'area-fixture-zona-rio';
export const NET_ID = 'net-fixture-zona-rio-v1';
export const SCENARIO_ID = 'scn-fixture-zona-rio';
export const DEMAND_ID = 'demand-fixture-zona-rio';
export const ADMIN = {
  sub: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
  role: 'simtj-admin',
  name: 'E2E Admin',
  email: 'admin@e2e.test',
};
const REFERENCE = join(REPO_ROOT, 'fixtures', 'zona-rio', 'reference');
const CORRELATION = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
const sha256 = (bytes: Buffer | string): string =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const readRef = (name: string): Buffer => readFileSync(join(REFERENCE, name));
const idIndex = JSON.parse(readRef('network-id-index.json').toString('utf8')) as NetworkIdIndex & {
  signalizedJunctionIds: { junctionId: string; phaseIds: string[] }[];
};
/** A real, vehicle-carrying road segment of the reference revision. */
export const EDGE_ID = '-31572923#0';
/** A real signalized intersection of the reference revision; its phase-0 duration is 80 s in the net. */
export const SIGNAL_JUNCTION = '282877573';
export const SIGNAL_PHASE = 'phase-0';
export const SIGNAL_BEFORE_SECONDS = 80;
export const SIGNAL_AFTER_SECONDS = 100;

export type DraftKey = 'reverse' | 'signal' | 'signal-2';
interface Draft {
  readonly reply: string;
  readonly operations: Operation[];
  readonly rationale: string;
  readonly assumptions: string[];
  readonly risks: string[];
  readonly computedChange?: unknown[];
}
/** The recorded-style proposeScenarioEdit drafts. Hand-authored; labeled as such in the spec. */
export const DRAFTS: Readonly<Record<DraftKey, Draft>> = {
  reverse: {
    reply: 'I prepared a change for you to review. Nothing is saved until you accept it.',
    operations: [{ opId: 'op-h1', type: 'REVERSE_DIRECTION', edgeId: EDGE_ID }],
    rationale: 'You asked to reverse this road segment, so the suggestion reverses its direction.',
    assumptions: ['The reversal applies to the selected road segment only.'],
    risks: ['Routes that used this road segment may need new paths.'],
  },
  signal: {
    reply: 'I prepared a signal timing change for you to review.',
    operations: [
      {
        opId: 'op-h2',
        type: 'SET_SIGNAL_PHASE',
        junctionId: SIGNAL_JUNCTION,
        phaseId: SIGNAL_PHASE,
        durationSeconds: SIGNAL_AFTER_SECONDS,
      },
    ],
    rationale: 'You asked for a longer green phase at this intersection.',
    assumptions: ['Only the duration of this phase changes.'],
    risks: ['A longer cycle can lengthen the wait on the cross streets.'],
    computedChange: [
      {
        opId: 'op-h2',
        field: 'phaseDurationSeconds',
        before: SIGNAL_BEFORE_SECONDS,
        after: SIGNAL_AFTER_SECONDS,
        delta: SIGNAL_AFTER_SECONDS - SIGNAL_BEFORE_SECONDS,
      },
    ],
  },
  'signal-2': {
    reply: 'I prepared a second signal timing change for you to review.',
    operations: [
      {
        opId: 'op-h3',
        type: 'SET_SIGNAL_PHASE',
        junctionId: SIGNAL_JUNCTION,
        phaseId: SIGNAL_PHASE,
        durationSeconds: SIGNAL_AFTER_SECONDS,
      },
    ],
    rationale: 'A second suggestion for the same intersection.',
    assumptions: ['Only the duration of this phase changes.'],
    risks: [],
  },
};
/** Message prefix the spec types to pick a scripted reply. The text is the user's message. */
export const ASK = {
  reverse: 'Please reverse the road segment I selected.',
  signal: 'Please give the signal at this intersection 100 seconds of green.',
  'signal-2': 'Please give the signal at this intersection 100 seconds of green, again.',
  limit: 'Please reverse another road segment.',
  plain: 'What is a signal phase?',
} as const;

export const LIMIT_REPLY =
  'You reached the daily AI limit, so I cannot prepare more suggested changes today. I can still answer questions.';

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string | null;
  readonly body: unknown;
  readonly status: number;
}
interface StoredProposal {
  readonly proposalId: string;
  readonly candidateId: string;
  readonly sourceVersionId: string;
  readonly operations: Operation[];
  decision: 'ACCEPTED' | 'REJECTED' | null;
}
type Version = ReturnType<typeof versionBody>;
function versionBody(
  versionId: string,
  parent: string | null,
  operations: Operation[],
  createdBy: object,
  interventionsChecksum: string,
) {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.ScenarioVersion,
    versionId,
    scenarioId: SCENARIO_ID,
    projectId: PROJECT_ID,
    parentVersionId: parent,
    networkRevisionId: NET_ID,
    demandRevisionId: DEMAND_ID,
    interventionsS3Key: `projects/${PROJECT_ID}/scenarios/${SCENARIO_ID}/versions/${versionId}/interventions.json`,
    interventionsChecksum,
    operationCount: operations.length,
    createdBy,
    createdAt: '2026-11-28T12:00:00.000Z',
    status: 'READY',
  };
}
const patchSetOf = (operations: Operation[]) => ({
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: NET_ID,
  operations,
});

export class SlicedBackend {
  readonly requests: RecordedRequest[] = [];
  readonly unhandled: string[] = [];
  /** Counts of proposals persisted by the scripted chat turns. */
  private proposals = new Map<string, StoredProposal>();
  private versions = new Map<string, { version: Version; operations: Operation[] }>();
  private head = 'v000001';
  private turn = 0;
  /** When true every proposal turn answers with the daily-limit message and stores nothing. */
  dailyLimitReached = false;
  /** When set, the next approve call answers this status and code (FAULT INJECTION). */
  failNextApprove: { status: number; code: string; retryable: boolean } | null = null;

  constructor(private readonly webOrigin: string) {
    const base = [] as Operation[];
    this.versions.set('v000001', {
      version: versionBody(
        'v000001',
        null,
        base,
        { kind: 'USER', userId: ADMIN.sub },
        sha256(JSON.stringify(patchSetOf(base))),
      ),
      operations: base,
    });
  }
  get headVersionId(): string {
    return this.head;
  }
  versionIds(): string[] {
    return [...this.versions.keys()];
  }
  version(id: string): Version | undefined {
    return this.versions.get(id)?.version;
  }
  proposalCount(): number {
    return this.proposals.size;
  }
  decisionOf(proposalId: string): StoredProposal['decision'] | undefined {
    return this.proposals.get(proposalId)?.decision;
  }
  callsTo(suffix: string): RecordedRequest[] {
    return this.requests.filter((r) => r.path.endsWith(suffix));
  }

  private corsHeaders(): Record<string, string> {
    return {
      'access-control-allow-origin': this.webOrigin,
      'access-control-allow-headers':
        'authorization,content-type,idempotency-key,x-correlation-id,x-request-id,accept',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
  }
  private reply(
    route: Route,
    status: number,
    body: unknown,
    type = 'application/json',
  ): Promise<void> {
    const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    return route.fulfill({
      status,
      body: payload,
      headers: { ...this.corsHeaders(), 'content-type': type },
    });
  }
  private error(route: Route, status: number, code: string, retryable = false): Promise<void> {
    return this.reply(route, status, {
      code,
      message: code,
      correlationId: CORRELATION,
      retryable,
    });
  }

  /** The scripted product agent plus the persist step: one chat turn. */
  private chatTurn(request: { message: string; sessionId: string; scenarioVersionId: string }): {
    status: number;
    body: unknown;
  } {
    const { message, sessionId } = request;
    const base = { sessionId, citations: [], disclosure: 'AI', correlationId: CORRELATION };
    const picked = (Object.keys(DRAFTS) as DraftKey[]).find((k) => message === ASK[k]);
    if (message === ASK.plain) {
      return {
        status: 200,
        body: {
          ...base,
          reply: 'A signal phase is one stretch of the signal cycle with its own light states.',
          uiActions: [],
        },
      };
    }
    if (message === ASK.limit || (picked !== undefined && this.dailyLimitReached)) {
      return { status: 200, body: { ...base, reply: LIMIT_REPLY, uiActions: [] } };
    }
    if (picked === undefined) {
      return { status: 200, body: { ...base, reply: 'I did not understand.', uiActions: [] } };
    }
    const draft = DRAFTS[picked];
    // The persister's reference check, with the real checker over the reference revision.
    const refs = checkPatchSetReferences(patchSetOf(draft.operations), idIndex);
    if (refs.length > 0)
      throw new Error(`the scripted draft does not resolve: ${JSON.stringify(refs)}`);
    const source = request.scenarioVersionId;
    if (source !== this.head) {
      return {
        status: 200,
        body: { ...base, reply: 'The scenario changed since you opened it.', uiActions: [] },
      };
    }
    this.turn += 1;
    const proposalId = `prop-helper${String(this.turn).padStart(2, '0')}`;
    const candidateId = 'cand-a';
    this.proposals.set(proposalId, {
      proposalId,
      candidateId,
      sourceVersionId: source,
      operations: draft.operations,
      decision: null,
    });
    return {
      status: 200,
      body: {
        ...base,
        reply: draft.reply,
        uiActions: [
          {
            type: 'reviewScenarioProposal',
            proposalId,
            candidateId,
            scenarioId: SCENARIO_ID,
            sourceScenarioVersionId: source,
            networkRevisionId: NET_ID,
            operations: draft.operations,
            rationale: draft.rationale,
            assumptions: draft.assumptions,
            risks: draft.risks,
            ...(draft.computedChange === undefined ? {} : { computedChange: draft.computedChange }),
            requiresUserApproval: true,
            validated: true,
            simulated: false,
          },
        ],
      },
    };
  }

  private approve(
    proposalId: string,
    body: { expectedHeadVersionId?: string },
    sub: string,
  ): { status: number; body: unknown } {
    const stored = this.proposals.get(proposalId);
    if (stored === undefined) return { status: 404, body: this.err('NOT_FOUND') };
    if (stored.decision === 'REJECTED') return { status: 409, body: this.err('PROPOSAL_DECIDED') };
    if (
      body.expectedHeadVersionId !== stored.sourceVersionId ||
      stored.sourceVersionId !== this.head
    ) {
      return { status: 409, body: this.err('VERSION_CONFLICT') };
    }
    const parent = this.versions.get(this.head);
    const merged = [...(parent?.operations ?? []), ...stored.operations];
    const versionId = `v${String(this.versions.size + 1).padStart(6, '0')}`;
    const created = versionBody(
      versionId,
      this.head,
      merged,
      { kind: 'AI_APPROVED', userId: sub, proposalId, candidateId: stored.candidateId },
      sha256(JSON.stringify(patchSetOf(merged))),
    );
    const parsed = parseContract('ScenarioVersion', created);
    if (!parsed.ok)
      throw new Error(
        `the substituted version is not a ScenarioVersion: ${JSON.stringify(parsed)}`,
      );
    this.versions.set(versionId, { version: created, operations: merged });
    this.head = versionId;
    stored.decision = 'ACCEPTED';
    return { status: 201, body: created };
  }
  private err(code: string, retryable = false) {
    return { code, message: code, correlationId: CORRELATION, retryable };
  }

  /** Installs the API and artifact stubs on `page`. */
  async install(page: Page): Promise<void> {
    const artifact = (role: string, file: string) => ({
      role,
      url: `${ARTIFACT_ORIGIN}/${file}`,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const area = {
      schemaVersion: CURRENT_SCHEMA_VERSION.StudyArea,
      areaId: AREA_ID,
      projectId: PROJECT_ID,
      name: 'Zona Río fixture',
      boundary: JSON.parse(
        readFileSync(join(REPO_ROOT, 'fixtures', 'zona-rio', 'boundary.geojson'), 'utf8'),
      ) as unknown,
      bboxWgs84: [-117.025, 32.52, -117.01, 32.53],
      status: 'READY',
      networkRevisionId: NET_ID,
      boundaryS3Key: `projects/${PROJECT_ID}/areas/${AREA_ID}/boundary.geojson`,
    };
    const project = {
      schemaVersion: '1.0.0',
      projectId: PROJECT_ID,
      createdBy: ADMIN.sub,
      name: 'Zona Río fixture',
      createdAt: '2026-11-11T09:00:00Z',
    };
    const scenarioBody = () => ({
      schemaVersion: CURRENT_SCHEMA_VERSION.Scenario,
      scenarioId: SCENARIO_ID,
      projectId: PROJECT_ID,
      areaId: AREA_ID,
      networkRevisionId: NET_ID,
      name: 'Base',
      headVersionId: this.head,
      createdBy: ADMIN.sub,
      createdAt: '2026-11-11T09:00:00Z',
    });
    await page.route(`${API_ORIGIN}/**`, async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return this.reply(route, 204, '');
      const path = new URL(req.url()).pathname;
      const raw = req.postData();
      const body: unknown = raw === null ? undefined : (JSON.parse(raw) as unknown);
      const record = (status: number): void => {
        this.requests.push({
          method: req.method(),
          path,
          idempotencyKey: req.headers()['idempotency-key'] ?? null,
          body,
          status,
        });
      };
      const send = (status: number, payload: unknown, contract?: string): Promise<void> => {
        // Every substituted success body must parse as the contract the web client expects.
        if (contract !== undefined) {
          const parsed = parseContract(contract as 'Project', payload);
          if (!parsed.ok) throw new Error(`${contract} body is invalid: ${JSON.stringify(parsed)}`);
        }
        record(status);
        return this.reply(route, status, payload);
      };
      const p = `/projects/${PROJECT_ID}`;
      if (req.method() === 'GET') {
        if (path === p) return send(200, project, 'Project');
        if (path === `${p}/areas/${AREA_ID}`) return send(200, area, 'StudyArea');
        if (path === `${p}/scenarios/${SCENARIO_ID}`) return send(200, scenarioBody(), 'Scenario');
        if (path === `${p}/scenarios`)
          return send(200, { schemaVersion: '1.0.0', items: [scenarioBody()], nextCursor: null });
        const v = /\/versions\/(v\d{6})(\/artifacts\/interventions)?$/.exec(path);
        if (v !== null && path.startsWith(`${p}/scenarios/${SCENARIO_ID}/versions/`)) {
          const found = this.versions.get(v[1] as string);
          if (found === undefined) return send(404, this.err('NOT_FOUND'));
          return send(
            200,
            v[2] === undefined
              ? found.version
              : artifact('interventions', `interventions-${v[1] as string}.json`),
            v[2] === undefined ? 'ScenarioVersion' : 'PresignedArtifact',
          );
        }
        if (path === `${p}/areas/${AREA_ID}/revisions/${NET_ID}/artifacts/roads`)
          return send(200, artifact('roads', 'roads.geojson'));
        if (path === `${p}/areas/${AREA_ID}/revisions/${NET_ID}/feature-index`)
          return send(200, artifact('featureIndex', 'feature-index.json'));
        if (path === `${p}/areas/${AREA_ID}/revisions/${NET_ID}/artifacts/networkIdIndex`)
          return send(200, artifact('networkIdIndex', 'network-id-index.json'));
        this.unhandled.push(`${req.method()} ${path}`);
        return send(404, this.err('NOT_FOUND'));
      }
      // POST
      if (path === `${p}/ai/helper/chat`) {
        const result = this.chatTurn(body as Parameters<SlicedBackend['chatTurn']>[0]);
        const parsed = parseContract('HelperChatResponse', result.body);
        if (!parsed.ok)
          throw new Error(`the substituted chat reply is invalid: ${JSON.stringify(parsed)}`);
        return send(result.status, result.body);
      }
      const decision = /\/ai\/proposals\/([^/]+)\/candidates\/([^/]+)\/(approve|reject)$/.exec(
        path,
      );
      if (decision !== null) {
        const proposalId = decision[1] as string;
        if (decision[3] === 'approve') {
          if (this.failNextApprove !== null) {
            const f = this.failNextApprove;
            this.failNextApprove = null;
            return send(f.status, this.err(f.code, f.retryable));
          }
          const out = this.approve(
            proposalId,
            body as { expectedHeadVersionId?: string },
            ADMIN.sub,
          );
          return send(out.status, out.body);
        }
        const stored = this.proposals.get(proposalId);
        if (stored === undefined) return send(404, this.err('NOT_FOUND'));
        if (stored.decision === 'ACCEPTED') return send(409, this.err('PROPOSAL_DECIDED'));
        stored.decision = 'REJECTED';
        const decided = {
          proposalId,
          candidateId: stored.candidateId,
          decision: 'REJECTED',
          decidedAt: '2026-11-28T12:05:00.000Z',
          correlationId: CORRELATION,
        };
        if (!parseContract('CandidateDecision', decided).ok)
          throw new Error('the substituted decision is not a CandidateDecision');
        return send(200, decided);
      }
      this.unhandled.push(`${req.method()} ${path}`);
      return send(404, this.err('NOT_FOUND'));
    });
    await page.route(`${ARTIFACT_ORIGIN}/**`, (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return this.reply(route, 204, '');
      const name = new URL(req.url()).pathname.slice(1);
      if (name === 'roads.geojson') return this.reply(route, 200, readRef('roads.geojson'));
      if (name === 'feature-index.json')
        return this.reply(route, 200, readRef('feature-index.json'));
      if (name === 'network-id-index.json')
        return this.reply(route, 200, readRef('network-id-index.json'));
      const v = /^interventions-(v\d{6})\.json$/.exec(name);
      if (v !== null) {
        const found = this.versions.get(v[1] as string);
        if (found !== undefined)
          return this.reply(route, 200, JSON.stringify(patchSetOf(found.operations)));
      }
      this.unhandled.push(`ARTIFACT ${name}`);
      return this.reply(route, 404, '');
    });
  }
}
