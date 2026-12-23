#!/usr/bin/env node
// What a person really met on 22 December 2026 with a real 1AM, replayed in a headless browser with the pretend one. It reads only
// what the page SAYS and counts presses and wallet windows, so it runs on any version of the door: today's code failed it.
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node scripts/first-look.mjs [folder of the skill to check]
// The page is served under a name that is not 127.0.0.1 as well (the person had it over https at another address).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from './serve-example.mjs';

let pw;
try { pw = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(path.join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core'); } catch { console.log('first-look: SKIPPED, nothing was checked (set PLAYWRIGHT_CORE)'); process.exit(0); }
const server = await serve(0, process.argv[2] ? path.resolve(process.argv[2]) : undefined);
const port = server.address().port;
const browser = await pw.chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP door.example 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=http://door.example:${port}`] });
let ok = 0; let bad = 0;
const checkOne = (name, cond, saw = '') => { if (cond) ok += 1; else bad += 1; console.log(`${cond ? 'ok   ' : 'FAIL '} ${name}${cond ? '' : `\n        the page said: ${saw}`}`); };

async function visit(host) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  await p.goto(`http://${host}:${port}/example/?pretend&auto`);
  await p.waitForSelector('#door-host button');
  await p.waitForTimeout(700);
  const said = () => p.evaluate(() => document.getElementById('door-host').innerText.replace(/\s+/g, ' ').trim());
  const lit = () => p.evaluate(() => [...document.querySelectorAll('#door-host [data-on="1"], #door-host [aria-pressed="true"], #door-host [aria-current="true"]')].map((e) => e.textContent.trim()).join(', '));
  const until = async (re, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (re.test(await said())) return true; await p.waitForTimeout(100); } return false; };
  let presses = 0;
  const press = async (re) => {
    const b = p.locator('#door-host button', { hasText: re }).first();
    if (!(await b.count())) return false;
    await p.waitForTimeout(700); presses += 1;
    await b.click().catch(() => {});
    return true;
  };
  return { ctx, p, said, lit, until, press, pressed: () => { const n = presses; presses = 0; return n; }, w: (k) => p.evaluate((x) => ({ ...window.__pretend.state[x] }), k) };
}

await Promise.all(['127.0.0.1', 'door.example'].map(async (host) => {
  const check = (name, ...a) => checkOne(`[${host}] ${name}`, ...a);
  const v = await visit(host);
  const { p, said, lit, until, press, pressed, w } = v;
  check('before anything is connected, no network is lit', (await lit()) === '', `lit: ${await lit()}`);
  await p.evaluate(() => window.__pretend.flip('1am', 'preprod')); // his 1AM was on Preprod, the page starts on Preview
  if (!(await press(/^Connect 1AM/))) { await press(/connect/i); pressed(); await press(/^1AM/); }
  const old = await until(/press again/i, 700); // the version of 21 December wants a second press: counted as a failure, then given, to see what comes next
  const connected = !old && await until(/connected to 1AM|^connected: 1AM|your 1AM is on preprod/i);
  check('ONE press on 1AM ends in a connection, or in "Your 1AM is on Preprod. Use Preprod?"', connected && pressed() === 1, await said());
  if (old) { await press(/press again/i); await p.waitForTimeout(1500); await p.waitForSelector('#door-host button'); console.log(`        after a second press [${host}]: windows ${(await w('1am')).windows}, with nothing to approve ${(await w('1am')).empty}, connected ${!!(await w('1am')).session}; lit: ${await lit()}; the page said: ${await said()}`); }
  check('1AM’s window was opened once, with something in it to approve', (await w('1am')).windows === 1 && (await w('1am')).session !== null, JSON.stringify(await w('1am')));
  await press(/^Use Preprod/);
  check('the page then says who is connected, where, and what it holds', await until(/connected to 1AM on Preprod.*5 tNIGHT/i), await said());
  await p.waitForTimeout(500);
  const before = await w('1am');
  await p.evaluate(() => window.__pretend.flip('1am', 'preview')); // he switched it to Preview
  check('within 5 seconds the page says 1AM switched, and offers Preview', await until(/switched.*use preview/i), await said());
  check('… and no wallet window opened by itself', (await w('1am')).asks === before.asks, JSON.stringify(await w('1am')));
  await press(/^Use Preview/);
  check('“Use Preview” ends connected on Preview, with what it holds there', await until(/connected to 1AM on Preview.*20 tNIGHT/i), await said());
  await p.reload(); await p.waitForSelector('#door-host button'); await p.waitForTimeout(500);
  check('after a reload no network is lit without a connection', !(await lit()) || /connected to/i.test(await said()), `lit: ${await lit()}; ${await said()}`);
  await v.ctx.close();
}));
await browser.close(); server.close();
console.log(`\nfirst-look: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
