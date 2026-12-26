// main.mjs: was this file started by itself, or loaded by another program? Links are followed first, so a linked folder works too.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
export const isMain = (url) => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); } catch { return false; } };
