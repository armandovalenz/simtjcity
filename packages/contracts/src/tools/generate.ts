// Generation pipeline entry point, run as `node dist/tools/generate.js [--check] [--out <dir>]`.
// Placeholder until task 4.3: no Contract is registered yet, so there is nothing to generate
// and both `build` and `check:generated` succeed without writing files.

const KNOWN_FLAGS = new Set(['--check', '--out']);

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === undefined || !KNOWN_FLAGS.has(arg)) {
    process.stderr.write(`GEN-ARGS: unknown argument ${String(arg)}\n`);
    process.exit(2);
  }
  if (arg === '--out') {
    i += 1;
    if (args[i] === undefined) {
      process.stderr.write('GEN-ARGS: --out requires a directory\n');
      process.exit(2);
    }
  }
}
