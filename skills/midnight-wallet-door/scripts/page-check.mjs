#!/usr/bin/env node
// Optional: the example page in a real, headless browser, with the pretend wallets. The self-test runs on a tiny fake page; this
// shows what only a browser can: real taps and clicks, the layout at 320 px, and the strict CSP. About a minute.
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core [BROWSER=webkit|firefox] [CHROMIUM=/path/to/chrome] node scripts/page-check.mjs
// Skips (exit 0, and says so) when playwright-core can't be found. Always headless. It serves this folder on 127.0.0.1 only.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from './serve-example.mjs';

let pw;
try { pw = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(path.join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core'); } catch {
  console.log('page-check: SKIPPED, nothing was checked (playwright-core not found; set PLAYWRIGHT_CORE to its folder)'); process.exit(0);
}
const kind = process.env.BROWSER ?? 'chromium';
const server = await serve(0);
const BASE = `http://127.0.0.1:${server.address().port}/example/`;
const browser = await pw[kind].launch({ headless: true, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
let ok = 0; const bad = [];
const check = (name, cond, extra = '') => { if (cond) { ok += 1; console.log(`ok    ${name}`); } else { bad.push(name); console.log(`FAIL  ${name}${extra ? `  (${extra})` : ''}`); } };
const REST = 750; // the door ignores presses for half a second after a redraw

async function open(query, { width = 390, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: touch });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${BASE}${query}`); await p.waitForSelector('.mn-door-btn'); await p.waitForTimeout(REST);
  const btn = (re) => p.locator('.mn-door-btn', { hasText: re }).first();
  const press = async (re) => { const b = btn(re); await b.scrollIntoViewIfNeeded(); await p.waitForTimeout(REST); await (touch ? b.tap() : b.click()); };
  const status = () => p.locator('.mn-door-status').textContent();
  const until = (re) => p.waitForFunction(([s, f]) => new RegExp(s, f).test(document.querySelector('.mn-door-status')?.textContent ?? ''), [re.source, re.flags]).then(() => true, () => false);
  const connects = (k) => p.evaluate((x) => window.__pretend.state[x].connects, k);
  const choose = async (re) => { await press(re); const b = p.locator('.mn-door-btn[data-chosen]'); await b.waitFor(); await p.waitForTimeout(REST); await (touch ? b.tap() : b.click()); };
  return { ctx, p, errors, btn, press, status, until, connects, choose };
}
const run = async (name, query, o, fn) => {
  let h;
  try { h = await open(query, o); await fn(h); check(`${name}: no page errors, no CSP refusals`, h.errors.length === 0, h.errors.join(' | ')); } catch (e) { check(name, false, String(e?.message ?? e).split('\n')[0]); }
  await h?.ctx.close();
};
const wide = (p) => p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);

const jobs = [
  ['no wallet', '', { width: 320 }, async (h) => {
    await h.press(/^Connect a wallet$/);
    check('no wallet: the picker says none was found', /No Midnight wallet was found/.test(await h.p.locator('.mn-door').textContent()));
    await h.press(/^Continue without a wallet$/);
    check('no wallet: a guest gets in, with no Send button', await h.p.locator('#card').isVisible() && !(await h.p.locator('#stake').isVisible()));
    const [sw, vw] = await wide(h.p); check('320 px: no sideways scroll', sw <= vw, `${sw}/${vw}`);
  }],
  ...[false, true].map((touch) => [touch ? 'finger' : 'mouse', '?pretend', { touch }, async (h) => {
    const n = touch ? 'finger' : 'mouse';
    await h.press(/^Connect a wallet$/); await h.press(/^1AM/); await h.p.waitForTimeout(100);
    check(`${n}: one press only chooses`, (await h.connects('1am')) === 0);
    const b = h.p.locator('.mn-door-btn[data-chosen]'); await h.p.waitForTimeout(REST); await (touch ? b.tap() : b.click());
    check(`${n}: the second connects, once`, await h.until(/^Connected: 1AM/) && (await h.connects('1am')) === 1, await h.status());
  }]),
  ['steady presses', '?pretend', {}, async (h) => { // 600 ms apart, each held 200 ms
    await h.press(/^Connect a wallet$/); const box = await h.btn(/^1AM/).boundingBox(); await h.p.waitForTimeout(REST);
    await h.p.mouse.move(box.x + 30, box.y + 12); let n = 0;
    while (n < 5 && (await h.connects('1am')) === 0) { await h.p.mouse.down(); await h.p.waitForTimeout(200); await h.p.mouse.up(); n += 1; await h.p.waitForTimeout(400); }
    check('steady presses 600 ms apart connect', (await h.connects('1am')) === 1, `${n} presses`);
  }],
  ['quick presses', '?pretend', {}, async (h) => {
    await h.press(/^Connect a wallet$/); await h.p.waitForTimeout(REST);
    await h.btn(/^1AM/).click({ clickCount: 8, delay: 40 }); await h.p.waitForTimeout(200);
    check('eight quick clicks connect nothing', (await h.connects('1am')) + (await h.connects('lace')) === 0);
  }],
  ['remembered wallet at 320 px', '?pretend', { width: 320 }, async (h) => {
    await h.p.evaluate(() => localStorage.setItem('mn_wallet', JSON.stringify({ id: 'com.midnight.1am', name: '1AM' })));
    await h.p.reload(); await h.p.waitForSelector('.mn-door-btn'); await h.p.waitForTimeout(REST);
    const below = h.btn(/^Use another wallet$/); const was = await below.boundingBox();
    await h.press(/^Connect 1AM/); await h.p.waitForTimeout(100); const is = await below.boundingBox();
    check('320 px: choosing the remembered wallet moves nothing below it', Math.abs(was.y - is.y) < 1, `${was.y} → ${is.y}`);
  }],
  ['1AM on the other network', '?pretend', {}, async (h) => {
    await h.p.evaluate(() => window.__pretend.flip('1am', 'preprod'));
    await h.press(/^Connect a wallet$/); await Promise.all([h.p.waitForEvent('load'), h.choose(/^1AM/)]); await h.p.waitForSelector('.mn-door-btn');
    check('1AM on Preprod: the page moves there and says why', await h.until(/moved to Midnight Preprod, where 1AM/), await h.status());
    await h.choose(/^Connect 1AM/); check('1AM: connected on Preprod', await h.until(/^Connected: 1AM.*Preprod/), await h.status());
    await h.p.evaluate(() => window.__pretend.flip('1am', 'preview'));
    check('1AM flips while connected: the door says so, and asks for a press', await h.until(/1AM.*ended its connection/), await h.status());
    check('1AM: no connect without a press', (await h.connects('1am')) === 1);
  }],
  ['Lace on the other network', '?pretend', {}, async (h) => {
    await h.press(/^Connect a wallet$/); await h.choose(/^lace/); await h.until(/didn’t say which network/);
    await Promise.all([h.p.waitForEvent('load'), h.press(/is on Preprod$/)]); await h.p.waitForSelector('.mn-door-btn');
    await h.choose(/^Connect lace/); check('Lace: asked where it is, moved, connected on Preprod', await h.until(/^Connected: lace.*Preprod/), await h.status());
    await Promise.all([h.p.waitForEvent('load'), h.p.evaluate(() => window.__pretend.flip('lace', 'preview'))]);
    check('Lace flips while connected: the page follows by itself', await h.until(/moved to Midnight Preview|Preview/), await h.status());
  }],
  ['refused, closed, pending, locked', '?pretend', {}, async (h) => {
    const set = (m) => h.p.evaluate((x) => window.__pretend.mode('1am', x), m);
    await set('reject'); await h.press(/^Connect a wallet$/); await h.choose(/^1AM/); check('refused', await h.until(/didn’t give this page permission/), await h.status());
    await set('closed'); await h.choose(/^Try again/); check('window closed', await h.until(/didn’t give this page permission/), await h.status());
    await set('pending'); await h.choose(/^Try again/); check('an earlier request still open', await h.until(/still waiting for an answer/), await h.status());
    await set('locked'); await h.choose(/^Try again/); await h.until(/^Waiting for 1AM/); await h.press(/^Cancel$/); check('locked: Cancel ends the wait', await h.until(/You stopped waiting for 1AM/), await h.status());
  }],
  ['checklist', '?checklist', { width: 320 }, async (h) => {
    const [sw, vw] = await wide(h.p); check('checklist, 320 px: no sideways scroll', sw <= vw, `${sw}/${vw}`);
    await h.p.locator('[data-step="a3"] button', { hasText: 'Pass' }).click(); await h.p.locator('[data-step="a4"] input').fill('odd words'); await h.p.reload(); await h.p.waitForSelector('[data-step="a3"]');
    check('checklist: marks and notes stay after a reload', (await h.p.locator('[data-step="a3"] button').first().getAttribute('aria-pressed')) === 'true' && (await h.p.locator('[data-step="a4"] input').inputValue()) === 'odd words');
    await h.p.locator('#checklist > button', { hasText: 'Copy results' }).click(); check('checklist: the results come out as text', /a3 pass/.test(await h.p.locator('#checklist textarea').inputValue()));
    await h.p.evaluate(() => { localStorage.setItem('mn_wallet', '{"id":"x","name":"X"}'); document.cookie = 'mn_net=preprod; Path=/'; });
    await Promise.all([h.p.waitForNavigation(), h.p.locator('#checklist > button', { hasText: 'Start over' }).click()]);
    check('checklist: Start over clears the marks, the remembered wallet and the network', await h.p.evaluate(() => !localStorage.getItem('mn_wallet') && !/a3/.test(localStorage.getItem('wallet-door-checklist') ?? '') && !/mn_net=preprod/.test(document.cookie)));
  }],
];
if (kind === 'chromium') jobs.push(['a finger down through a redraw', '?pretend', { touch: true }, async (h) => { // raw touches: only Chromium's own protocol can hold one down
  const c = await h.ctx.newCDPSession(h.p); const touch = (type, x, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await h.press(/^Connect a wallet$/); await h.p.waitForTimeout(REST); const b = await h.btn(/^1AM/).boundingBox(); const at = [b.x + 30, b.y + 12];
  await touch('touchStart', ...at); await h.p.waitForTimeout(60);
  await h.p.evaluate(() => { window.midnight.late = { rdns: 'zz.late', name: 'zz late', icon: '', apiVersion: '4.1.0', connect: () => new Promise(() => {}) }; }); // a wallet that joins late redraws the picker
  const drawn = await h.btn(/^zz late/).waitFor({ timeout: 4000 }).then(() => true, () => false);
  await touch('touchEnd'); await h.p.waitForTimeout(REST);
  const tap = async () => { await touch('touchStart', ...at); await h.p.waitForTimeout(60); await touch('touchEnd'); await h.p.waitForTimeout(REST); };
  for (let i = 0; i < 4 && (await h.connects('1am')) === 0; i += 1) await tap();
  check(`a finger held through a redraw leaves the row working${drawn ? '' : ' (the redraw did not happen: not tested)'}`, (await h.connects('1am')) === 1);
}]);
try { const q = [...jobs]; await Promise.all(Array.from({ length: 4 }, async () => { for (let j = q.shift(); j; j = q.shift()) await run(...j); })); } finally { await browser.close(); server.close(); }
console.log(`page-check (${kind}): ${ok} ok, ${bad.length} failed`);
process.exit(bad.length ? 1 : 0);
