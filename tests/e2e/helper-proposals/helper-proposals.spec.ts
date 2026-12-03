/// <reference lib="dom" />
// Spín proposes a scenario edit; the user accepts or rejects it in the chat (ai-planning-agent
// Requirement 17, task 21.1). LOCAL FIXTURE: no cloud run and no live-model run is claimed here.
//
// REAL: the apps/web TEST build in Chromium (real shell, real editor, real Spín dock, real
// Proposal_Card, real Helper_Proposal_Port, real map preview), the production CSP from `buildCsp`,
// the real contract schemas and `checkPatchSetReferences`, and the committed
// `fixtures/zona-rio/reference` revision (read only).
// SUBSTITUTED (labeled): the product agent (a scripted reply table of hand-authored
// `proposeScenarioEdit` drafts, NOT model output), the Helper_API persister, the Approval and reject
// endpoints, API Gateway, S3 presigned URLs and Cognito (unsigned tokens through the test build's
// Session_Hook). All of them live in `./backend.ts`. The real persister, Patch_Set_Validator and
// approval code are covered by services/api tests, not by this file.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../src/base-test.js';
import {
  CURRENT_SCHEMA_VERSION,
  checkPatchSetReferences,
  type NetworkIdIndex,
} from '@simtj/contracts';
import { E2E_CLIENT_ID, USER_POOL_ID, makeTokens } from '../src/local/default-demand-stack.js';
import { loadLocalConfig } from '../src/local/local-stack.js';
import { makeTls, startWebServer, WEB_DIST_TEST, type WebServer } from '../src/local/http-hosts.js';
import { REPO_ROOT } from '../src/local/synth.js';
import {
  ADMIN,
  API_ORIGIN,
  ARTIFACT_ORIGIN,
  ASK,
  EDGE_ID,
  LIMIT_REPLY,
  NET_ID,
  PROJECT_ID,
  SCENARIO_ID,
  AREA_ID,
  SIGNAL_JUNCTION,
  SlicedBackend,
  DRAFTS,
} from './backend.js';

let started: WebServer | undefined;
const web = (): WebServer => {
  if (started === undefined) throw new Error('the web server is not running');
  return started;
};
test.beforeAll(async () => {
  test.skip(
    !existsSync(join(WEB_DIST_TEST, 'index.html')),
    'apps/web/dist-test is missing: run `SIMTJ_E2E_CLIENT_ID=e2elocalclient pnpm --filter @simtj/web build:test` first',
  );
  const cfg = loadLocalConfig();
  started = await startWebServer({
    port: cfg.ports['web'] as number,
    tls: makeTls(join(REPO_ROOT, 'tests', 'e2e', '.output', 'tls')),
    distDir: WEB_DIST_TEST,
    apiOrigin: API_ORIGIN,
    artifactOrigin: ARTIFACT_ORIGIN,
    config: {
      envName: 'dev',
      apiBaseUrl: API_ORIGIN,
      cognitoRegion: 'us-west-2',
      cognitoUserPoolId: USER_POOL_ID,
      cognitoClientId: E2E_CLIENT_ID,
      cognitoDomain: 'https://auth.e2e-local.invalid/',
      iotEndpoint: 'e2elocal.iot.us-west-2.amazonaws.com',
      tileStyleUrl: `https://127.0.0.1:${String(cfg.ports['web'])}/tiles/style.json`,
      tileApiKey: 'E2ELOCALKEY1234',
      tileAttribution: 'E2E local stub style (no basemap tiles)',
      fallbackMode: 'off',
      emailSandbox: true,
    },
    styleJson: {
      version: 8,
      name: 'e2e-local-stub',
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e6df' } }],
    },
  });
});
test.afterAll(async () => {
  await started?.stop();
});

const EDITOR_PATH = (versionId: string): string =>
  `/projects/${PROJECT_ID}/editor?areaId=${AREA_ID}&scenarioId=${SCENARIO_ID}&versionId=${versionId}`;

/** Signs in through the test build's Session_Hook, then opens the editor client-side. */
async function openEditor(page: Page, versionId = 'v000001'): Promise<SlicedBackend> {
  const backend = new SlicedBackend(web().origin);
  await backend.install(page);
  await page.goto(`${web().origin}/`);
  await page.waitForFunction(
    () => (window as unknown as { __simtjSessionHook?: unknown }).__simtjSessionHook !== undefined,
  );
  const established = await page.evaluate(
    (t) =>
      (
        window as unknown as { __simtjSessionHook: { establish(t: object): unknown } }
      ).__simtjSessionHook.establish(t),
    makeTokens(ADMIN),
  );
  expect(established).toEqual({ ok: true });
  await page.evaluate((u) => {
    history.pushState({}, '', u);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, EDITOR_PATH(versionId));
  return backend;
}

/** The Spín dock's elements, found by role and catalog name (no testids). */
const spin = (page: Page) => ({
  toggle: page.getByRole('button', { name: 'Spín', exact: true }),
  input: page.getByRole('textbox', { name: 'Message to Spín' }),
  send: page.getByRole('button', { name: 'Send', exact: true }),
  cards: page.getByRole('group', { name: 'Suggested change' }),
});

async function openEditorLoaded(page: Page, versionId = 'v000001'): Promise<SlicedBackend> {
  const backend = await openEditor(page, versionId);
  await expect(page.getByText(`Scenario Base, version ${versionId}`)).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText('All changes saved')).toBeVisible();
  return backend;
}

/** Opens the dock and sends one message with the mouse and the composer's Send button. */
async function ask(page: Page, text: string): Promise<void> {
  const s = spin(page);
  if (!(await s.input.isVisible())) await s.toggle.click();
  await s.input.fill(text);
  await s.send.click();
}

/** The last card in the conversation. */
const lastCard = (page: Page): Locator => spin(page).cards.last();

const SYNTHETIC = 'Demand is synthetic. It is not observed traffic.';
const NOT_SIMULATED = 'Not simulated. No predicted results.';
const NOT_SIMULATED_ACCEPTED = 'Not simulated. Run the simulation to see results.';
/** A card must carry none of these: no D-02 metric, no percentage, no predicted change. */
const METRIC_WORDS =
  /travel time|waiting time|total delay|throughput|stop count|congestion|%|faster|slower|improve|reduce[sd]? (?:delay|time)/i;

test.describe('Spín proposal slice (local fixture)', () => {
  test('precondition: the scripted drafts resolve in the reference revision, and an unknown road segment does not', () => {
    const index = JSON.parse(
      readFileSync(join(REPO_ROOT, 'fixtures/zona-rio/reference/network-id-index.json'), 'utf8'),
    ) as NetworkIdIndex;
    for (const draft of Object.values(DRAFTS)) {
      const patchSet = {
        schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
        baseNetworkRevisionId: NET_ID,
        operations: draft.operations,
      } as Parameters<typeof checkPatchSetReferences>[0];
      expect(checkPatchSetReferences(patchSet, index)).toEqual([]);
    }
    const bogus = {
      schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
      baseNetworkRevisionId: NET_ID,
      operations: [{ opId: 'op-x', type: 'REVERSE_DIRECTION', edgeId: 'no-such-edge' }],
    } as Parameters<typeof checkPatchSetReferences>[0];
    expect(checkPatchSetReferences(bogus, index).map((e) => e.code)).toEqual(['UNKNOWN_REFERENCE']);
    expect(EDGE_ID).not.toBe('');
    expect(SIGNAL_JUNCTION).not.toBe('');
  });

  test('ACCEPT: a signal edit shows the card, previews, creates an AI_APPROVED version, loads it, and the link works', async ({
    page,
  }) => {
    const backend = await openEditorLoaded(page);
    await ask(page, ASK.signal);
    const card = lastCard(page);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-proposal-state', 'PROPOSED');
    // What changes, in user wording: intersection, never junction; the before value is a Computed_Change.
    await expect(card).toContainText(
      `Change the duration of phase phase-0 of the signal at intersection ${SIGNAL_JUNCTION} from 80 s to 100 s.`,
    );
    await expect(card).toContainText('AI-suggested');
    await expect(card).toContainText(DRAFTS.signal.rationale);
    await expect(card).toContainText(SYNTHETIC);
    await expect(card).toContainText(NOT_SIMULATED);
    expect(await card.innerText()).not.toMatch(/junction|edge\b/i);
    expect(await card.innerText()).not.toMatch(METRIC_WORDS);
    // Nothing was saved by asking.
    expect(backend.versionIds()).toEqual(['v000001']);
    expect(backend.callsTo('/approve')).toHaveLength(0);

    await card.getByRole('button', { name: 'Show on map' }).click();
    await expect(card).toContainText('Showing this suggestion on the map.');
    // The editor's own preview notice appears: the same preview function as the proposal panel.
    await expect(page.getByText('Preview open with 1 changes and 0 errors.')).toBeVisible();
    await expect(page.getByText('Close the AI proposal preview to simulate.')).toBeVisible();
    // The preview does not change the editor's saved state or the displayed head.
    await expect(page.getByText('All changes saved')).toBeVisible();
    await expect(page.getByText('Scenario Base, version v000001')).toBeVisible();
    expect(backend.versionIds()).toEqual(['v000001']);

    await card.getByRole('button', { name: 'Accept' }).click();
    await expect(card).toHaveAttribute('data-proposal-state', 'ACCEPTED');
    await expect(card).toContainText('Accepted. A new scenario version was created: v000002.');
    await expect(card).toContainText(NOT_SIMULATED_ACCEPTED);
    // A terminal state removes the preview (17.26).
    await expect(page.getByText('Close the AI proposal preview to simulate.')).toHaveCount(0);
    // Accept and Reject are replaced by the outcome text.
    await expect(card.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Reject' })).toHaveCount(0);

    // One approval call: expectedHeadVersionId only, the derived idempotency key, no operations.
    const approvals = backend.callsTo('/approve');
    expect(approvals).toHaveLength(1);
    expect(approvals[0]?.body).toEqual({ expectedHeadVersionId: 'v000001' });
    expect(approvals[0]?.idempotencyKey).toMatch(/^helper-accept-[0-9a-f]{40}$/);
    expect(approvals[0]?.status).toBe(201);
    expect(backend.callsTo('/reject')).toHaveLength(0);
    // The new version: AI_APPROVED with the caller and the proposal, the draft's operation merged in.
    expect(backend.versionIds()).toEqual(['v000001', 'v000002']);
    const created = backend.version('v000002');
    expect(created?.createdBy).toEqual({
      kind: 'AI_APPROVED',
      userId: ADMIN.sub,
      proposalId: 'prop-helper01',
      candidateId: 'cand-a',
    });
    expect(created?.operationCount).toBe(1);
    expect(created?.parentVersionId).toBe('v000001');
    // The editor switched to the new head without a reload.
    await expect(page.getByText('Scenario Base, version v000002')).toBeVisible();
    expect(backend.headVersionId).toBe('v000002');

    // The link opens that version in the editor.
    const link = card.getByRole('link', { name: 'Open version v000002 in the editor' });
    await expect(link).toHaveAttribute('href', new RegExp(`versionId=v000002`));
    await link.click();
    await expect(page).toHaveURL(/versionId=v000002/);
    await expect(page.getByText('Scenario Base, version v000002')).toBeVisible();
    await expect(page.getByText('All changes saved')).toBeVisible();
  });

  test('ACCEPT: a road-segment reversal uses "road segment" wording', async ({ page }) => {
    const backend = await openEditorLoaded(page);
    await ask(page, ASK.reverse);
    const card = lastCard(page);
    await expect(card).toContainText(`Reverse the direction of road segment ${EDGE_ID}.`);
    expect(await card.innerText()).not.toMatch(/junction|edge\b/i);
    await card.getByRole('button', { name: 'Accept' }).click();
    await expect(card).toHaveAttribute('data-proposal-state', 'ACCEPTED');
    expect(backend.version('v000002')?.createdBy).toMatchObject({ kind: 'AI_APPROVED' });
  });

  test('REJECT: a second proposal is rejected, no version is created, the card is REJECTED', async ({
    page,
  }) => {
    const backend = await openEditorLoaded(page);
    await ask(page, ASK.reverse);
    const card = lastCard(page);
    await expect(card).toHaveAttribute('data-proposal-state', 'PROPOSED');
    await card.getByRole('button', { name: 'Show on map' }).click();
    await card.getByRole('button', { name: 'Reject' }).click();
    await expect(card).toHaveAttribute('data-proposal-state', 'REJECTED');
    await expect(card).toContainText('Rejected. Nothing was saved.');
    await expect(page.getByText('Close the AI proposal preview to simulate.')).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Reject' })).toHaveCount(0);
    const rejections = backend.callsTo('/reject');
    expect(rejections).toHaveLength(1);
    expect(rejections[0]?.idempotencyKey).toMatch(/^helper-reject-[0-9a-f]{40}$/);
    expect(backend.callsTo('/approve')).toHaveLength(0);
    expect(backend.versionIds()).toEqual(['v000001']);
    expect(backend.decisionOf('prop-helper01')).toBe('REJECTED');
    await expect(page.getByText('Scenario Base, version v000001')).toBeVisible();
    await expect(page.getByText('All changes saved')).toBeVisible();
  });

  test('STALE: after another proposal is accepted the older card is STALE, Accept is disabled, Reject stays', async ({
    page,
  }) => {
    const backend = await openEditorLoaded(page);
    await ask(page, ASK.signal);
    await expect(spin(page).cards).toHaveCount(1);
    await ask(page, ASK['signal-2']);
    await expect(spin(page).cards).toHaveCount(2);
    const [first, second] = [spin(page).cards.nth(0), spin(page).cards.nth(1)];
    await expect(first).toHaveAttribute('data-proposal-state', 'PROPOSED');
    await expect(second).toHaveAttribute('data-proposal-state', 'PROPOSED');
    await first.getByRole('button', { name: 'Accept' }).click();
    await expect(first).toHaveAttribute('data-proposal-state', 'ACCEPTED');
    // The head moved to v000002; the second card was made for v000001.
    await expect(second).toHaveAttribute('data-proposal-state', 'STALE');
    await expect(second).toContainText(
      "The scenario changed since this suggestion was made, so it can't be accepted.",
    );
    await expect(second.getByRole('button', { name: 'Accept' })).toBeDisabled();
    await expect(second.getByRole('button', { name: 'Reject' })).toBeEnabled();
    expect(backend.callsTo('/approve')).toHaveLength(1);
    expect(backend.versionIds()).toEqual(['v000001', 'v000002']);
    // Reject stays available on a stale card and ends it without a version.
    await second.getByRole('button', { name: 'Reject' }).click();
    await expect(second).toHaveAttribute('data-proposal-state', 'REJECTED');
    expect(backend.versionIds()).toEqual(['v000001', 'v000002']);
  });

  test('FAULT INJECTION, the approval answers VERSION_CONFLICT: the card is STALE and no version is created', async ({
    page,
  }) => {
    const backend = await openEditorLoaded(page);
    await ask(page, ASK.signal);
    const card = lastCard(page);
    backend.failNextApprove = { status: 409, code: 'VERSION_CONFLICT', retryable: false };
    await card.getByRole('button', { name: 'Accept' }).click();
    await expect(card).toHaveAttribute('data-proposal-state', 'STALE');
    await expect(card.getByRole('button', { name: 'Accept' })).toBeDisabled();
    expect(backend.versionIds()).toEqual(['v000001']);
    expect(backend.callsTo('/approve')[0]?.status).toBe(409);
  });

  test('DAILY LIMIT: the limit reply is an ordinary message with no card, no preview and no controls', async ({
    page,
  }) => {
    const backend = await openEditorLoaded(page);
    backend.dailyLimitReached = true;
    await ask(page, ASK.signal);
    await expect(page.getByText(LIMIT_REPLY)).toBeVisible();
    await expect(spin(page).cards).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show on map' })).toHaveCount(0);
    expect(backend.proposalCount()).toBe(0);
    expect(backend.versionIds()).toEqual(['v000001']);
    // Spín still answers questions.
    await ask(page, ASK.plain);
    await expect(page.getByText('A signal phase is one stretch')).toBeVisible();
  });

  test('KEYBOARD ONLY: open Spín, type, send, tab Show on map -> Accept -> Reject in order, accept with Enter', async ({
    page,
  }) => {
    const backend = await openEditorLoaded(page);
    const s = spin(page);
    // Open the dock from the keyboard.
    await s.toggle.focus();
    await page.keyboard.press('Enter');
    await expect(s.input).toBeVisible();
    await s.input.focus();
    await page.keyboard.type(ASK.signal);
    await page.keyboard.press('Enter');
    const card = lastCard(page);
    await expect(card).toHaveAttribute('data-proposal-state', 'PROPOSED');
    const preview = card.getByRole('button', { name: 'Show on map' });
    const accept = card.getByRole('button', { name: 'Accept' });
    const reject = card.getByRole('button', { name: 'Reject' });
    // Tab order of the controls: Show on map, Accept, Reject.
    await preview.focus();
    await expect(preview).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(accept).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(reject).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(accept).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(card).toHaveAttribute('data-proposal-state', 'ACCEPTED');
    // Focus moves to the outcome text, which is announced politely.
    const outcome = card.getByRole('status');
    await expect(outcome).toBeFocused();
    await expect(outcome).toContainText('Accepted. A new scenario version was created: v000002.');
    expect(backend.version('v000002')?.createdBy).toMatchObject({ kind: 'AI_APPROVED' });
    await expect(page.getByText('Scenario Base, version v000002')).toBeVisible();
  });
});
