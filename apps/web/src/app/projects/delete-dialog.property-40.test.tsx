// Feature: web-shell-auth, Property 40: The typed project name never leaves the dialog
// Validates: Requirements 21.11
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import {
  createRouter,
  deletionFixture,
  polyfillDialog,
  projectFixture,
  renderScreen,
} from '../testing';
import { ProjectOverview } from './ProjectOverview';
import { ProjectScope } from './ProjectScope';

vi.mock('../../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

beforeEach(() => {
  polyfillDialog();
});
afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

// Explicit timeout: 100 jsdom render/submit cycles. Measured 0.6 s alone and 1.3-1.6 s under
// parallel `pnpm test` load; one run exceeded vitest's 5 s default. 20 s is ~12x the loaded
// measurement, so it absorbs CPU contention without hiding a real hang.
const PROPERTY_40_TIMEOUT_MS = 20_000;
describe('Property 40: the typed project name never leaves the dialog', () => {
  it(
    'is absent from the logger, bus, storage and every request',
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.stringMatching(/^zq[A-Za-z0-9]{8,24}$/), async (name) => {
          const s = renderScreen(
            <Routes>
              <Route
                path="/projects/:projectId"
                element={
                  <ProjectScope>
                    <ProjectOverview />
                  </ProjectScope>
                }
              />
              <Route path="/projects" element={<p />} />
            </Routes>,
            {
              path: '/projects/prj-one',
              responder: createRouter({
                'GET /projects/:projectId': () =>
                  jsonResponse(200, projectFixture('prj-one', name)),
                'DELETE /projects/:projectId': () =>
                  jsonResponse(200, deletionFixture('prj-one', 'DELETED')),
              }),
            },
          );
          await screen.findByRole('heading', { name });
          fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
          const dialog = screen.getByRole('alertdialog');
          fireEvent.change(within(dialog).getByLabelText('Type the project name to confirm'), {
            target: { value: name },
          });
          fireEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }));
          await waitFor(() => {
            expect(s.location()).toBe('/projects');
          });
          const leaked = JSON.stringify({
            log: s.logger.entries,
            bus: [s.bus.get('project.active'), s.bus.get('labels.dataMode'), s.bus.get('map.view')],
            session: s.reader.getSnapshot().activeProjectId,
            local: Object.entries(localStorage),
            session_: Object.entries(sessionStorage),
            calls: s.fake.calls,
          });
          expect(leaked).not.toContain(name);
          cleanup();
        }),
      );
    },
    PROPERTY_40_TIMEOUT_MS,
  );
});
