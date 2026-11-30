export * from './blob.js';
export * from './cognito.js';
export * from './db.js';
export * from './expression.js';
export * from './helper-agent.js';
export * from './helper-delegation.js';
export * from './invoker.js';
export * from './jobs.js';
export * from './params.js';

/** Reads a required environment variable; the error names the variable, never a value. */
export function requireEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`missing environment variable ${name}`);
  return value;
}
