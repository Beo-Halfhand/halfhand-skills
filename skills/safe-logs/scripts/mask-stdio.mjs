// mask-stdio.mjs: import it FIRST in an entry point, and everything the process writes to stdout and stderr is
// masked, including what libraries print on their own (a websocket client logging "disconnected from
// wss://…?project_id=…" with console.error).
//
//   import './safe-logs/mask-stdio.mjs';      // the first import, before anything that can log
//
// Options come from SAFE_LOGS_* environment variables (see options.mjs). If the extra-terms file is missing or
// broken, everything else still applies (the default rules and the values named in SAFE_LOGS_SECRET_VARS) and one
// line on stderr says your own terms were not loaded.
// See mask-stream.mjs for what it can't catch, and use mask-pipe.mjs around programs you don't control.
import { maskStream, safeDestination } from './mask-stream.mjs';
import { optionsFromEnv } from './options.mjs';

let opts = {};
const notes = [];
const load = (over) => {
  const r = optionsFromEnv(process.env, over);
  opts = r.opts;
  if (r.skipped.length) notes.push(`safe-logs: not masking by value (missing or under 6 characters): ${r.skipped.join(', ')}`);
};
try { load(); } catch (e) {
  // A bad terms file must not drop the rest: load again without it, so named secrets are still masked.
  try { load({ extraFile: null }); } catch { /* the default rules */ }
  notes.push(`safe-logs: ${e.message}; your own terms are not loaded (the default rules and SAFE_LOGS_SECRET_VARS still apply)`);
}
maskStream(process.stdout, opts);
maskStream(process.stderr, opts);
for (const n of notes) process.stderr.write(n + '\n');

export { safeDestination };
