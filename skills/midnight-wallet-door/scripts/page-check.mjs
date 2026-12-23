#!/usr/bin/env node
// Optional: the demo page in a real, headless browser, with the pretend wallets. The self-test runs on a tiny fake page; this shows
// what only a browser can: real presses, the layout on a phone, contrast, the strict CSP, and the whole tour from start to end.
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core [BROWSER=webkit|firefox] node scripts/page-check.mjs [--tours 30] [--from 1] [--jobs 5]
// Skips (exit 0, and says so) when playwright-core can't be found. Always headless. It serves this folder on 127.0.0.1 only.
// Each tour follows only what is written on the page, in an order and with troubles picked by its number, so a failure can be run again.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from './serve-example.mjs';

let pw;
try { pw = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(path.join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core'); } catch {
  console.log('page-check: SKIPPED, nothing was checked (playwright-core not found; set PLAYWRIGHT_CORE to its folder)'); process.exit(0);
}
const opt = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : Number(process.argv[i + 1]); };
const TOURS = opt('--tours', 3); const FROM = opt('--from', 1); const JOBS = opt('--jobs', 5);
const server = await serve(0);
const BASE = `http://127.0.0.1:${server.address().port}/example/`;
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch({ headless: true });
let ok = 0; const bad = [];
const check = (name, cond, extra = '') => { if (cond) ok += 1; else { bad.push(name); console.log(`FAIL  ${name}${extra ? `  (${extra})` : ''}`); } return cond; };

async function open(query, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 390, height: 860 }, ...o.ctx });
  const p = await ctx.newPage(); p.setDefaultTimeout(9000); const errors = [];
  p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('request', (r) => { if (!r.url().startsWith(BASE.replace('example/', '')) && !r.url().startsWith('data:')) errors.push(`asked ${r.url()}`); });
  await p.goto(`${BASE}${query}`); await p.waitForSelector('.mn-door-btn');
  const door = async (label) => { // press a button in the door the way a person does: see it, then press
    const b = p.locator('.mn-door-btn', { has: p.getByText(label, { exact: true }) }).first();
    await b.scrollIntoViewIfNeeded(); await p.waitForTimeout(340); await p.waitForSelector('.mn-door:not([data-held])'); await p.waitForTimeout(40); await b.click();
  };
  const hand = async (label) => { await p.locator('#hand').getByRole('button', { name: label, exact: true }).click(); };
  const tour = async (label) => { await p.locator('#tour').getByRole('button', { name: label, exact: true }).click(); };
  const st = () => p.evaluate(() => { const s = window.__door.state; return { face: s.face, here: s.here, now: s.now, sub: s.sub, ask: s.ask, connected: s.connected, guest: s.guest }; });
  const until = (what, f, arg) => p.waitForFunction(f, arg, { timeout: 12_000 }).catch(async () => { throw new Error(`waited for ${what}; the door says “${(await st()).now}”`); });
  const face = (...f) => until(`the door to be ${f.join(' or ')}`, (x) => x.includes(window.__door.state.face), f);
  const wallet = (fn, ...a) => p.evaluate(([f, x]) => window.__pretend[f](...x), [fn, a]);
  return { ctx, p, errors, door, hand, tour, st, until, face, wallet };
}

// ---- one whole tour ----
const NAME = { '1am': '1AM', lace: 'Lace' }; const L = (n) => n[0].toUpperCase() + n.slice(1); const flipOf = (n) => (n === 'preview' ? 'preprod' : 'preview');
async function tourOnce(n) {
  let seed = n * 7919; const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 9) % k; };
  const did = []; const h = await open('?pretend', { width: [390, 1200, 320][n % 3] }); const { p } = h; const wait = (ms) => p.waitForTimeout(ms);
  const picture = () => p.evaluate(() => ({ windows: window.__pretend.state['1am'].asks + window.__pretend.state.lace.asks, strays: window.__pretend.state['1am'].strays + window.__pretend.state.lace.strays }));
  const say = async (kind, a) => { // the wallet asks; answer it, sometimes slowly, sometimes after unlocking it
    await h.until(`${kind} to ask`, (k) => window.__pretend.open[k]?.what === 'approve' || window.__pretend.open[k]?.what === 'unlock' || window.__door.state.face !== 'asking', kind);
    if (await p.locator('#hand').getByText(/is locked\./).count()) { did.push('unlock first'); await h.hand('Unlock it'); await h.until(`${kind} to ask after unlocking`, (k) => window.__pretend.open[k]?.what === 'approve' || window.__door.state.face !== 'asking', kind); }
    if ((await p.evaluate((k) => window.__pretend.open[k]?.what, kind)) !== 'approve') return;
    if (rnd(3) === 0) { did.push('slow answer'); await wait(1500); }
    if (a === 'close') await h.wallet('answer', kind, 'close'); else await h.hand(a === 'yes' ? 'Yes' : 'No');
  };
  const settle = async (kind) => { // get back to a connection by pressing what the page offers
    for (let i = 0; i < 4 && !(await h.st()).connected; i += 1) { const label = await p.locator('.mn-door-acts .mn-door-label').first().textContent(); await h.door(label); await say(kind, 'yes'); await h.face('connected', 'question', 'away', 'elsewhere', 'failed', 'idle'); }
    await h.face('connected');
  };
  try {
    await p.evaluate(() => { window.__pretend.slowMs = 900; window.__pretend.blockMs = 400; });
    const kinds = rnd(2) ? ['1am', 'lace'] : ['lace', '1am']; const rounds = rnd(2) ? 2 : 1;
    for (const kind of kinds.slice(0, rounds)) {
      const W = NAME[kind]; did.push(W); let r;
      await h.wallet('flip', kind, ['preview', 'preprod'][rnd(2)]);
      // 1 connect, maybe after a no, a closed window, a locked wallet or a slow one
      const trouble = rnd(5);
      if (trouble === 1) { did.push('closed its window'); await h.door(`Connect ${W}`); await say(kind, 'close'); await h.face('failed'); await wait(450); await h.door('Try again'); }
      else { if (trouble === 2) { did.push('locked at the start'); await h.wallet('lock', kind); } if (trouble === 3) { did.push('slow wallet'); await h.wallet('mode', kind, 'slow'); } await h.door(`Connect ${W}`); }
      await say(kind, 'yes'); await h.face('connected', 'question'); await h.wallet('mode', kind, 'ok');
      let s = await h.st();
      if (s.face === 'question') { if (s.ask !== `Use ${L(flipOf(s.here))}?`) throw new Error(`asked “${s.ask}”`); const stay = rnd(3) === 0; did.push(stay ? 'stay' : 'use'); await h.door(stay ? `Stay on ${L(s.here)}` : `Use ${L(flipOf(s.here))}`); if (!stay) await h.face('connected'); }
      await h.until('step 1 to finish', () => [...document.querySelectorAll('#tour button')].some((b) => b.textContent === 'Next step'));
      if (await p.locator('#tour .ask').count()) await h.tour(rnd(2) ? 'Yes' : 'No');
      if (rnd(3) === 0) { did.push('reload'); await p.reload(); await p.waitForSelector('.mn-door-btn'); r = await h.st(); if (r.face !== 'idle') throw new Error(`after a reload: ${r.now}`); }
      await h.tour('Next step');
      // 2 switch
      if (!['connected', 'away'].includes((await h.st()).face)) { if (!/^You’re not connected right now\. Press “Connect/.test(await p.locator('#tour .now').textContent())) throw new Error('the tour doesn’t say to connect first'); await settle(kind); }
      const at = await p.evaluate((k) => window.__pretend.state[k].net, kind); const before = await picture();
      if (!(await p.locator('#tour .now').textContent()).includes(L(flipOf(at)))) throw new Error(`the tour says “${await p.locator('#tour .now').textContent()}” with ${W} on ${at}`);
      await h.wallet('flip', kind, flipOf(at)); await h.face('question'); s = await h.st();
      if (!/^You switched/.test(s.now) || !/now\?$/.test(s.ask)) throw new Error(`after a switch: ${s.now} ${s.ask}`);
      if ((await picture()).windows !== before.windows) throw new Error('a window opened by itself');
      const to = /^Use (\w+) now/.exec(s.ask)[1]; const stay = rnd(3) === 0 && to !== L(s.here); did.push(stay ? 'stay' : 'use');
      await h.door(stay ? `Stay on ${L(s.here)}` : `Use ${to}`); if (!stay) { await say(kind, 'yes'); await h.face('connected'); if ((await h.st()).here !== to.toLowerCase()) throw new Error('went to the wrong network'); }
      await h.until('step 2 to finish', () => [...document.querySelectorAll('#tour button')].some((b) => b.textContent === 'Next step')); await h.tour('Next step');
      // 3 lock
      if (!(await h.st()).connected) { await wait(400); if (!/^You’re not connected/.test(await p.locator('#tour .now').textContent())) throw new Error('step 3 doesn’t say to connect first'); await settle(kind); }
      await h.hand(`Lock ${W}`);
      if (kind !== 'lace' && rnd(2)) { did.push('unlocked before answering'); await h.hand('Unlock it'); await h.tour('Yes'); } else if (kind === 'lace') { await h.face('locked'); if (rnd(2)) await wait(700); await h.hand('Unlock it'); await h.face('connected'); } else { await p.locator('#tour .ask').waitFor({ timeout: 12_000 }); await h.tour('Yes'); await h.hand('Unlock it'); }
      await h.until('step 3 to finish', () => [...document.querySelectorAll('#tour button')].some((b) => b.textContent === 'Next step')); await h.tour('Next step');
      // 4 say no
      if (kind === 'lace') { await h.hand('Take this page off its list'); await h.face('ended'); await h.door('Connect Lace'); } else { const now = await p.evaluate(() => window.__pretend.state['1am'].net); await h.hand(L(flipOf(now))); await h.face('question'); await h.door(`Use ${L(flipOf(now))}`); }
      await say(kind, 'no'); await h.face('failed'); await h.until('step 4 to finish', () => [...document.querySelectorAll('#tour button')].some((b) => b.textContent === 'Next step')); await h.tour('Next step');
      // 5 as a guest
      await h.door('Continue without a wallet'); await h.until('the results', () => [...document.querySelectorAll('#tour button')].some((b) => b.textContent === 'See your results')); await h.tour('See your results');
      const done = await p.locator('.results li.ok').count(); if (done !== 5) throw new Error(`${done} of 5 steps done: ${await p.locator('.results').innerText()}`);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) throw new Error(`${over}px too wide`);
      if (kind === kinds[0] && rounds === 2) await h.tour(`Take the tour again with ${NAME[kinds[1]]}`);
    }
    await h.tour('Copy my results');
    if ((await picture()).strays) throw new Error('a read opened a wallet window');
    check(`tour ${n}`, !h.errors.length, h.errors.join(' | ')); console.log(`ok    tour ${n}: ${did.join(', ')}`);
  } catch (e) { check(`tour ${n}: ${did.join(', ')}`, false, String(e?.message ?? e).split('\n')[0]); }
  await h.ctx.close();
}

// ---- what a browser shows ----
const one = async (name, query, o, fn) => { let h; try { h = await open(query, o); await fn(h); check(`${name}: no errors, nothing asked from elsewhere`, !h.errors.length, h.errors.join(' | ')); } catch (e) { check(name, false, String(e?.message ?? e).split('\n')[0]); } await h?.ctx.close(); console.log(`done  ${name}`); };
/** Contrast of every visible line of text against the solid colors behind it (the glass is measured over a white page and over a black one). */
const contrast = (p) => p.evaluate(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const mix = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  const lum = (c) => { const f = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const colorsIn = (v) => v.match(/(?:rgba?|color|oklab|oklch|color-mix)\((?:[^()]|\([^()]*\))*\)/g) ?? [];
  const out = [];
  for (const el of document.querySelectorAll('.mn-door p, .mn-door-label, .mn-door-small')) {
    if (!el.textContent || !el.checkVisibility()) continue;
    let worst = 99;
    for (const under of [[0, 0, 0], [255, 255, 255]]) for (const pick of [0, -1]) {
      let bg = under; const chain = []; const bare = el.closest('[data-look="words"], [data-look="card"]'); // no box around everything: read on whatever page it is on
      for (let e = el; e; e = !bare && e.matches('.mn-door') ? null : e.parentElement) chain.unshift(e);
      for (const e of chain) { const c = getComputedStyle(e); bg = mix(rgba(c.backgroundColor), bg); const g = colorsIn(c.backgroundImage); if (g.length) bg = mix(rgba(g.at(pick)), bg); }
      const fg = mix(rgba(getComputedStyle(el).color), bg); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); worst = Math.min(worst, (a + 0.05) / (b + 0.05));
    }
    out.push([worst, `${el.closest('.mn-door').dataset.look} ${el.closest('.mn-door').dataset.face}: “${el.textContent}”`]);
  }
  return out.sort((a, b) => a[0] - b[0])[0];
});
const looksPage = async (p) => { await p.waitForSelector('html[data-ready]', { timeout: 20_000 }); await p.waitForTimeout(900); };
const jobs = [
  () => one('real page, no wallet', '', { width: 320 }, async (h) => {
    await h.p.getByText('There’s no Midnight wallet in this browser.').waitFor(); await h.door('Continue without a wallet'); check('a guest gets in', (await h.st()).guest);
  }),
  () => one('finger, one press', '?pretend&auto', { ctx: { hasTouch: true, isMobile: process.env.BROWSER !== 'firefox' } }, async (h) => {
    const b = h.p.locator('.mn-door-btn').first(); await b.scrollIntoViewIfNeeded(); await h.p.waitForTimeout(900); await b.tap(); await h.face('connected'); check('one tap connects', true);
  }),
  () => one('keyboard only', '?pretend&auto', { width: 1200 }, async (h) => {
    await h.p.waitForTimeout(700); await h.p.locator('.mn-door-btn').first().focus(); await h.p.keyboard.press('Enter'); await h.face('connected'); check('focus is on the words after a change', await h.p.evaluate(() => document.activeElement.className === 'mn-door-now'));
  }),
  () => one('less movement', 'looks.html', { width: 1200, ctx: { reducedMotion: 'reduce' } }, async (h) => { await looksPage(h.p); check('nothing moves', await h.p.evaluate(() => document.getAnimations().length === 0)); }),
  ...[320, 390, 1240].map((width) => () => one(`three looks at ${width}`, 'looks.html', { width }, async (h) => {
    await looksPage(h.p); check(`looks fit ${width}`, await h.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); const [w, what] = await contrast(h.p); check(`looks are readable at ${width}`, w >= 4.5, `${w.toFixed(2)} ${what}`);
    for (const look of ['glass', 'card', 'words']) check(`${look}: nothing lit before a wallet is connected`, await h.p.evaluate((x) => !document.querySelector(`.mn-door[data-look="${x}"][data-face="idle"]`).dataset.net, look));
  })),
  ...['glass', 'bare'].map((look) => () => one(`${look}: every face is readable`, '?pretend&auto', { width: 390 }, async (h) => {
    await h.p.evaluate((x) => { window.__door.look = x; }, look); let low = [99, ''];
    const see = async () => { await h.p.waitForTimeout(60); const c = await contrast(h.p); if (c[0] < low[0]) low = c; };
    await see(); await h.door('Connect 1AM'); await h.face('connected'); await h.until('holdings', () => /holds/.test(window.__door.state.sub)); await see(); await h.wallet('flip', '1am', 'preprod'); await h.face('question'); await see(); await h.wallet('mode', '1am', 'reject'); await h.door('Use Preprod'); await h.face('failed'); await see();
    await h.door('Use another wallet'); await h.wallet('flip', 'lace', 'preview'); await h.door('Connect Lace'); await h.face('connected'); await h.wallet('flip', 'lace', 'mainnet'); await h.face('elsewhere'); await see(); await h.wallet('lock', 'lace'); await h.face('locked'); await see();
    check(`${look} is readable`, low[0] >= 4.5, `${low[0].toFixed(2)} ${low[1]}`);
  })),
];
const queue = [...(FROM === 1 ? jobs : []), ...Array.from({ length: TOURS }, (_, i) => () => tourOnce(FROM + i))];
await Promise.all(Array.from({ length: JOBS }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await j(); }));
await browser.close(); server.close();
console.log(`page-check: ${ok} ok, ${bad.length} failed`);
process.exit(bad.length ? 1 : 0);
