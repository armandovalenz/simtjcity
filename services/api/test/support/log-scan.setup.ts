// Vitest setup file: after each test file, scans everything its capturing loggers
// wrote and fails the file on a secret, a token, an email, a display name, a
// request body string or (deletion suite) a project S3 key. Requirements 18.5,
// 22.11, 25.20, 29.18. Not part of the build.
import { afterAll, expect } from 'vitest';
import { CAPTURED_LOG_LINES } from '../../src/log/logger.js';
import { findViolations } from './log-scan.js';

afterAll(() => {
  const path = expect.getState().testPath ?? '';
  const violations = findViolations(CAPTURED_LOG_LINES, {
    forbidProjectKeys: /project-delete|deletion/.test(path),
  });
  expect(violations, `log output of ${path} holds forbidden content`).toEqual([]);
});
