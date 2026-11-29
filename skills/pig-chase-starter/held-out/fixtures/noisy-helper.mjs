// A City helper whose every answer is an error full of terminal control codes.
import fs from 'node:fs';
if (process.env.TRIPWIRE_LOG) fs.appendFileSync(process.env.TRIPWIRE_LOG, JSON.stringify({ argv: process.argv.slice(2) }) + '\n');
process.stderr.write('helper failed \u001b]0;owned\u0007 \u001b[2J\u001b[31mRED\u001b[0m \u0008\u0008 end\n');
process.stdout.write('error: \u001b[2Jcleared \u0007bell\n');
process.exit(1);
