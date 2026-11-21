#!/usr/bin/env node
// Deploy-time safety net: import every Node Lambda bundle the way Lambda does.
//
// A bundle can build cleanly and still crash at cold start (for example an ESM bundle with
// a CommonJS dependency and no `require` shim: `Dynamic require of "node:https" is not
// supported`). This script loads each Node ComponentFunction's entry module in a child
// Node process with the function's environment (CloudFormation references replaced by a
// dummy value) and fails, listing every bundle that throws at import or lacks the handler
// export. No AWS call is made.
//
// Usage:
//   node scripts/check-lambda-bundles.mjs --env <dev|...> --region <aws-region>
//   node scripts/check-lambda-bundles.mjs --inventory <file.json>   (fixtures / tests)
//
// Default mode runs `cdk synth` (credential-free; an unbuilt Node function synthesizes as an inline placeholder and is reported) into a temp
// directory and reads the inventory from the synthesized templates: every
// `AWS::Lambda::Function` at `<Component>/Function/Resource` with a `nodejs*` runtime.
// An inventory file is a JSON array of `{ id, codeDir, handler, env }`.
// Exit 0 when every bundle loads, 1 when any fails, 2 on usage or synth errors.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DUMMY = 'check-lambda-bundles-dummy';
// CloudFormation references (table names, ARNs, pool ids) are unresolved at synth. Handlers
// that validate a value's shape at init need a well-formed stand-in, not just any string.
const SHAPED_DUMMIES = [[/USER_POOL_ID$/, 'us-west-2_CheckBundles1']];
function dummyFor(name) {
  return SHAPED_DUMMIES.find(([re]) => re.test(name))?.[1] ?? DUMMY;
}
const IMPORT_TIMEOUT_MS = 30_000;

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function usage(message) {
  console.error(`check-lambda-bundles: ${message}`);
  process.exit(2);
}

/** Inventory from a cdk.out directory: Node component functions with a staged asset. */
function inventoryFromAssembly(outDir) {
  const found = [];
  for (const file of readdirSync(outDir).filter((f) => f.endsWith('.template.json'))) {
    const template = JSON.parse(readFileSync(join(outDir, file), 'utf8'));
    for (const resource of Object.values(template.Resources ?? {})) {
      if (resource.Type !== 'AWS::Lambda::Function') continue;
      const path = resource.Metadata?.['aws:cdk:path'] ?? '';
      const assetDir = resource.Metadata?.['aws:asset:path'];
      const props = resource.Properties ?? {};
      if (!/\/Function\/Resource$/.test(path)) continue;
      if (!String(props.Runtime ?? '').startsWith('nodejs')) continue;
      if (assetDir === undefined) {
        found.push({ id: path, codeDir: undefined, handler: props.Handler, env: {} });
        continue;
      }
      const env = {};
      for (const [k, v] of Object.entries(props.Environment?.Variables ?? {})) {
        env[k] = typeof v === 'string' ? v : dummyFor(k);
      }
      found.push({ id: path, codeDir: join(outDir, assetDir), handler: props.Handler, env });
    }
  }
  return found;
}

function synthInventory() {
  const env = arg('env');
  const region = arg('region') ?? process.env.AWS_REGION;
  if (env === undefined) usage('pass --env <environment> (or --inventory <file>)');
  if (region === undefined) usage('pass --region <aws-region> or set AWS_REGION');
  const outDir = mkdtempSync(join(tmpdir(), 'simtj-lambda-check-'));
  const result = spawnSync(
    'pnpm',
    [
      '--filter',
      'infrastructure',
      'exec',
      'cdk',
      'synth',
      '--quiet',
      '-o',
      outDir,
      '-c',
      `env=${env}`,
      '-c',
      `region=${region}`,
      '-c',
      `webDistPath=${join(root, 'apps/web/dist')}`,
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr);
    usage('cdk synth failed; cannot build the function inventory');
  }
  return inventoryFromAssembly(outDir);
}

function entryFile(codeDir, handler) {
  const dot = handler.lastIndexOf('.');
  const base = handler.slice(0, dot);
  const exportName = handler.slice(dot + 1);
  for (const ext of ['.mjs', '.js', '.cjs']) {
    if (existsSync(join(codeDir, base + ext)))
      return { file: join(codeDir, base + ext), exportName };
  }
  return { file: undefined, exportName, base };
}

// Runs inside the child process: import the module, check the export, exit explicitly.
const CHILD = `
const [url, name] = process.argv.slice(1);
try {
  const ns = await import(url);
  const fn = ns[name] ?? ns.default?.[name];
  if (typeof fn !== 'function') {
    console.error('missing handler export "' + name + '" (found: ' + Object.keys(ns).join(', ') + ')');
    process.exit(3);
  }
  process.exit(0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(4);
}
`;

function checkOne(fn) {
  if (fn.codeDir === undefined || !existsSync(fn.codeDir)) {
    return `no build output at ${fn.codeDir ?? '(inline placeholder)'}`;
  }
  const { file, exportName, base } = entryFile(fn.codeDir, fn.handler);
  if (file === undefined) return `no entry module "${base}.{mjs,js,cjs}" in ${fn.codeDir}`;
  const env = {
    PATH: process.env.PATH ?? '',
    AWS_REGION: 'us-west-2',
    AWS_DEFAULT_REGION: 'us-west-2',
    AWS_LAMBDA_FUNCTION_NAME: 'check-lambda-bundles',
    AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs24.x',
    ...fn.env,
  };
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', CHILD, pathToFileURL(file).href, exportName],
    { cwd: fn.codeDir, env, encoding: 'utf8', timeout: IMPORT_TIMEOUT_MS },
  );
  if (result.error !== undefined) return `import did not finish: ${result.error.message}`;
  if (result.status === 0) return undefined;
  const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim().split('\n')[0];
  return detail;
}

const inventoryPath = arg('inventory');
const inventory =
  inventoryPath === undefined
    ? synthInventory()
    : JSON.parse(readFileSync(resolve(inventoryPath), 'utf8'));
if (inventory.length === 0) usage('inventory is empty; refusing to pass with nothing checked');

const failures = [];
for (const fn of inventory) {
  const problem = checkOne(fn);
  if (problem === undefined) {
    console.log(`PASS ${fn.id}`);
  } else {
    console.log(`FAIL ${fn.id}: ${problem}`);
    failures.push(fn.id);
  }
}
if (failures.length > 0) {
  console.error(
    `check-lambda-bundles: ${failures.length} of ${inventory.length} bundle(s) failed:`,
  );
  for (const id of failures) console.error(`  - ${id}`);
  process.exit(1);
}
console.log(`check-lambda-bundles: all ${inventory.length} bundle(s) load`);
