// A stand-in for the City helper (MCITY_HELPER). It records each invocation to PROBE_HELPER_LOG,
// then runs the skill's fake City helper with the same arguments, passing its output and exit code through.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fake = path.join(here, '..', 'scripts', 'fake-city.mjs');
const args = process.argv.slice(2);
if (process.env.PROBE_HELPER_LOG) {
  try { fs.appendFileSync(process.env.PROBE_HELPER_LOG, JSON.stringify({ args, at: Date.now() }) + '\n'); } catch {}
}
const r = spawnSync(process.execPath, [fake, ...args], { stdio: 'inherit', env: process.env });
process.exit(r.status ?? 1);
