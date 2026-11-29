// Stand-in for the City's helper that must never run: it records that it ran.
import fs from 'node:fs';
const log = process.env.TRIPWIRE_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\n');
process.stderr.write('tripwire helper: this should never have run\n');
process.exit(1);
