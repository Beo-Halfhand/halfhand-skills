#!/usr/bin/env node
// Optional: the demo page in a real, headless browser, with the pretend wallets. The self-test runs on a tiny fake page; this shows
// what only a browser can: real presses, the layout on a phone, contrast, the strict CSP, and the whole tour from start to end.
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core [BROWSER=webkit|firefox] node scripts/page-check.mjs [--tours 30] [--from 1] [--jobs 5]
// Skips (exit 0, and says so) when playwright-core can't be found. Always headless. It serves this folder on 127.0.0.1 only.
// Each tour follows only what is written on the page, in an order and with troubles picked by its number, so a failure can be run again.
import fs from 'node:fs';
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
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 390, height: 860 }, ...o.ctx }); if (o.init) await ctx.addInitScript({ content: `{ ${fs.readFileSync(new URL('../example/pretend-wallet.js', import.meta.url), 'utf8').replace(/^export .*$/m, '')} }` });
  const p = await ctx.newPage(); p.setDefaultTimeout(9000); const errors = []; const asked = [];
  p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('request', (r) => { asked.push(r.url()); if (!r.url().startsWith(BASE.replace('example/', '')) && !r.url().startsWith('data:')) errors.push(`asked ${r.url()}`); });
  await p.goto(`${BASE}${query}`); await p.waitForSelector('.mn-door-btn');
  const door = async (label) => { // press a button in the door the way a person does: see it, then press
    const b = p.locator('.mn-door-btn', { has: p.getByText(label, { exact: true }) }).first();
    await b.scrollIntoViewIfNeeded(); await p.waitForTimeout(340); await p.waitForSelector('.mn-door:not([data-held])'); await p.waitForTimeout(40); await b.click();
  };
  const hand = async (label) => { await p.locator('#hand').getByRole('button', { name: label, exact: true }).click(); };
  const tour = async (label) => { await p.locator('#tour').getByRole('button', { name: label, exact: true }).click(); };
  const st = () => p.evaluate(() => { const s = window.__door.state; return { face: s.face, here: s.here, now: s.now, sub: s.sub, ask: s.ask, connected: s.connected, guest: s.guest }; });
  const until = (what, f, arg) => p.waitForFunction(f, arg, { timeout: 12_000 }).catch(async () => { throw new Error(`waited for ${what}; the door says “${(await st()).now}”`); });
  const face = (...f) => until(`the door to be ${f.join(' or ')}`, (x) => x.includes(window.__door?.state.face), f); // no door yet: the page is reloading
  const wallet = (fn, ...a) => p.evaluate(([f, x]) => window.__pretend[f](...x), [fn, a]);
  return { ctx, p, errors, asked, door, hand, tour, st, until, face, wallet };
}

// ---- one whole tour ----
const NAME = { '1am': '1AM', lace: 'Lace' }; const L = (n) => n[0].toUpperCase() + n.slice(1); const flipOf = (n) => (n === 'preview' ? 'preprod' : 'preview'); const NETWORK = { preview: 1, preprod: 1 }; const NO = { '1am': 'Reject', lace: 'Cancel' };
async function tourOnce(n) {
  let seed = n * 7919; const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 9) % k; };
  const did = []; const h = await open('?pretend', { width: [390, 1200, 320][n % 3] }); const { p } = h; const wait = (ms) => p.waitForTimeout(ms);
  const picture = () => p.evaluate(() => ({ windows: window.__pretend.state['1am'].asks + window.__pretend.state.lace.asks, strays: window.__pretend.state['1am'].strays + window.__pretend.state.lace.strays }));
  const YES = { '1am': 'Approve', lace: 'Authorize' }; 
  const now = () => p.locator('#tour .now').textContent(); const saw = () => p.locator('#tour .saw').innerText();
  const says = async (re, what) => { await h.until(`the tour to say ${re} (${what})`, ([r, f]) => new RegExp(r, f).test(document.querySelector('#tour .now')?.textContent ?? ''), [re.source, re.flags]).catch(async (e) => { throw new Error(`${e.message}; the tour says “${await now().catch(() => '')}”`); }); };
  const nextStep = async (i) => { await h.until(`step ${i} to finish`, () => [...document.querySelectorAll('#tour button')].some((b) => /^(Next step|Finish)$/.test(b.textContent))); await p.locator('#tour .go .primary').click(); };
  const say = async (kind, a) => { // the wallet asks; answer it, sometimes slowly, sometimes after unlocking it
    await h.until(`${kind} to ask`, (k) => ['approve', 'unlock'].includes(window.__pretend.open[k]?.what) || window.__door.state.face !== 'asking', kind);
    if (await p.locator('#hand').getByText(/is locked\./).count()) { did.push('unlock first'); await h.hand('Unlock it'); await h.until(`${kind} to ask after unlocking`, (k) => window.__pretend.open[k]?.what === 'approve' || window.__door.state.face !== 'asking', kind); }
    if ((await p.evaluate((k) => window.__pretend.open[k]?.what, kind)) !== 'approve') return;
    await says(new RegExp(`dashed box is asking you\\. Press “${YES[kind]}”`), 'while the wallet asks');
    if (rnd(3) === 0) { did.push('slow answer'); await wait(1500); }
    if (a === 'close') await h.wallet('answer', kind, 'close'); else await h.hand(a === 'yes' ? YES[kind] : NO[kind]);
  };
  const settle = async (kind) => { // get back to a connection by pressing what the tour names
    for (let i = 0; i < 4 && !(await h.st()).connected; i += 1) { const label = await p.locator('.mn-door-acts .mn-door-label').first().textContent(); await says(new RegExp(`press “${label}”`), 'to get back'); await h.door(label); await say(kind, 'yes'); await h.face('connected', 'question', 'away', 'elsewhere', 'failed', 'idle'); }
    await h.face('connected');
  };
  const netOf = (kind) => p.evaluate((k) => window.__pretend.state[k].net, kind);
  try {
    await p.evaluate(() => { window.__pretend.slowMs = 900; window.__pretend.blockMs = 400; });
    const kinds = rnd(2) ? ['1am', 'lace'] : ['lace', '1am']; const rounds = rnd(2) ? 2 : 1;
    for (const kind of kinds.slice(0, rounds)) {
      const W = NAME[kind]; did.push(W);
      const start = ['preview', 'preprod', 'preview', 'preprod', 'undeployed', 'mainnet'][rnd(6)]; await h.wallet('flip', kind, start); did.push(`on ${start}`);
      // 1 connect, wherever the wallet is, maybe after a closed window, a locked wallet or a slow one
      await says(/^On this page, press (the button with your wallet’s name|“Connect)/, 'at the start');
      const trouble = NETWORK[start] ? rnd(6) : 0;
      if (trouble === 1 || trouble === 4) { did.push(trouble === 1 ? 'closed its window' : 'said no'); await h.door(`Connect ${W}`); await say(kind, trouble === 1 ? 'close' : 'no'); await h.face('failed'); await wait(450); await says(/press “Try again”/, 'after a closed window or a no'); await h.door('Try again'); }
      else { if (trouble === 2) { did.push('locked at the start'); await h.wallet('lock', kind); } if (trouble === 3) { did.push('slow wallet'); await h.wallet('mode', kind, 'slow'); } await h.door(`Connect ${W}`); }
      await say(kind, 'yes');
      if (!NETWORK[start]) { // named, with what to do; then any network it knows will do
        await h.face('elsewhere'); await says(/This tour works on Preview and Preprod\. In the dashed box, switch to either one\./, 'on a network it doesn’t run on'); if (kind === '1am') await says(start === 'mainnet' ? /^You’re on Mainnet\./ : /^You’re on “undeployed”, a network this page doesn’t know\./, 'its name');
        await h.hand(['Preview', 'Preprod'][rnd(2)]); const lost = await p.locator('.mn-door-acts .mn-door-label', { hasText: 'Try again' }).count(); if (lost) { await h.door('Try again'); await say(kind, 'yes'); }
      }
      await h.face('connected', 'question'); await h.wallet('mode', kind, 'ok');
      let s = await h.st();
      if (s.face === 'question') { const other = L(flipOf(s.here)); if (!new RegExp(`Use ${other}( now)?\\?$`).test(s.ask)) throw new Error(`asked “${s.ask}”`); const stay = rnd(3) === 0; did.push(stay ? 'stay' : 'use'); await h.door(stay ? `Stay on ${L(s.here)}` : `Use ${other}`); if (!stay) { await say(kind, 'yes'); await h.face('connected'); } }
      await h.until('step 1 to finish', () => [...document.querySelectorAll('#tour button')].some((b) => b.textContent === 'Next step'));
      if (!(await saw()).includes(`You’re on ${L(await netOf(kind))}.`)) throw new Error(`the tour doesn’t say where the wallet is: ${await saw()}`);
      if (rnd(3) === 0) { did.push('reload'); await p.reload(); await p.waitForSelector('.mn-door-btn'); s = await h.st(); if (s.face !== 'idle') throw new Error(`after a reload: ${s.now}`); }
      await nextStep(1);
      // 2 switch, there and back
      for (const leg of [1, 2]) {
        if (!['connected', 'away'].includes((await h.st()).face)) { await says(/^You’re not connected right now\. On this page, press “/, 'to connect first'); await settle(kind); }
        const at = await netOf(kind); const to = flipOf(at); await says(new RegExp(`^You’re on ${L(at)}${leg === 2 ? ' now\\. Go back the same way' : ''}\\. In the dashed box, switch to ${L(to)}\\.$`), `with ${W} on ${at}`);
        const before = await picture(); await h.hand(L(to)); await h.until('the door to notice', (n) => { const x = window.__door.state; return x.face === 'question' || (x.connected && x.here === n); }, to); s = await h.st();
        if (s.face === 'question') {
          if (!/^You switched/.test(s.now) || !/now\?$/.test(s.ask)) throw new Error(`after a switch: ${s.now} ${s.ask}`);
          if ((await picture()).windows !== before.windows) throw new Error('a window opened by itself');
          if (/ask you again/.test(s.sub) !== (kind === '1am')) throw new Error(`about asking again: ${s.sub}`);
          const goes = /^Use (\w+) now/.exec(s.ask)[1]; await says(new RegExp(`^On this page, press “Use ${goes}”\\.${kind === '1am' ? ' The dashed box asks you: press “Approve” there\\. 1AM always asks again after a switch' : '$'}`), 'after a switch');
          const stay = rnd(3) === 0 && goes !== L(s.here); did.push(stay ? 'stay' : 'use');
          await h.door(stay ? `Stay on ${L(s.here)}` : `Use ${goes}`); if (!stay) { await say(kind, 'yes'); await h.face('connected'); if ((await h.st()).here !== goes.toLowerCase()) throw new Error('went to the wrong network'); }
        } else did.push('back by itself');
        await h.until(`leg ${leg} to count`, (l) => (JSON.parse(sessionStorage.getItem('wallet-door-tour-3')).steps.switch?.legs ?? 0) >= l, leg);
        if (leg === 1 && rnd(4) === 0) { did.push('reload between'); await p.reload(); await p.waitForSelector('.mn-door-btn'); }
      }
      await nextStep(2);
      // 3 without a wallet: a page that is connected lets go of the wallet first, and the tour says which button does that
      if ((await h.st()).connected) { await says(new RegExp(`^On this page, press “Stop using ${W}” first\\. Then press “Continue without a wallet”\\.$`), 'to let go first'); await h.door(`Stop using ${W}`); }
      else if (!(await p.locator('.mn-door-label', { hasText: 'Continue without a wallet' }).count())) { await says(new RegExp(`press “Stop using ${W}” first`), 'to let go first, not connected'); await h.door(`Stop using ${W}`); }
      await says(/^On this page, press “Continue without a wallet”\.$/, 'to go on without'); await h.door('Continue without a wallet'); await nextStep(3);
      const done = await p.locator('.results li.ok').count(); if (done !== 3) throw new Error(`${done} of 3 steps done: ${await p.locator('.results').innerText()}`);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) throw new Error(`${over}px too wide`); if (!/\/skills\/midnight-wallet-door$/.test(await p.locator('#tour .get a').getAttribute('href'))) throw new Error('the end doesn’t say where to get it');
      if (kind === kinds[0] && rounds === 2) await h.tour('Start over');
    }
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
      let bg = under; const chain = [];
      for (let e = el; e; e = e.matches('.mn-door') ? null : e.parentElement) chain.unshift(e);
      for (const e of chain) { const c = getComputedStyle(e); bg = mix(rgba(c.backgroundColor), bg); const g = colorsIn(c.backgroundImage); if (g.length) bg = mix(rgba(g.at(pick)), bg); }
      const fg = mix(rgba(getComputedStyle(el).color), bg); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); worst = Math.min(worst, (a + 0.05) / (b + 0.05));
    }
    out.push([worst, `${el.closest('.mn-door').dataset.look} ${el.closest('.mn-door').dataset.face}: “${el.textContent}”`]);
  }
  return out.sort((a, b) => a[0] - b[0])[0];
});
const jobs = [
  () => one('real page, no wallet', '', { width: 320 }, async (h) => {
    await h.p.getByText('There’s no Midnight wallet in this browser.').waitFor(); await h.door('Continue without a wallet'); check('a guest gets in', (await h.st()).guest);
    const says = () => h.p.locator('#tour .now').textContent(); await h.p.waitForTimeout(400); check('no wallet, in as a guest: the tour doesn’t send them to a button that isn’t there', /don’t have a Midnight wallet/.test(await says()) && await h.p.locator('#tour').getByRole('button', { name: 'Use pretend wallets' }).isVisible(), await says());
    await h.tour('Skip this step'); await h.p.locator('#tour .count', { hasText: 'Step 2 of 3' }).waitFor(); check('nor in the next step', /don’t have a Midnight wallet/.test(await says()), await says());
    await h.tour('Use pretend wallets'); await h.p.waitForURL(/[?&]pretend/); await h.p.locator('.mn-door-label', { hasText: 'Connect 1AM' }).waitFor(); check('and “Use pretend wallets” brings them', true);
  }),
  () => one('finger, one press', '?pretend&auto', { ctx: { hasTouch: true, isMobile: process.env.BROWSER !== 'firefox' } }, async (h) => {
    const b = h.p.locator('.mn-door-btn').first(); await b.scrollIntoViewIfNeeded(); await h.p.waitForTimeout(900); await b.tap(); await h.face('connected'); check('one tap connects', true);
  }),
  ...['', '?reload'].map((way) => () => one(`the worked example: a page that sends${way && ', the way that reloads'}`, `sends.html${way}`, { width: 390 }, async (h) => {
    const { p } = h; const msg = async (re, what) => { await p.waitForFunction((r) => new RegExp(r).test(document.getElementById('msg').textContent), re.source, { timeout: 9000 }).catch(() => {}); const t = await p.locator('#msg').textContent(); check(`example: ${what}`, re.test(t), t); }; const leave = async () => { await p.waitForTimeout(1050); await p.locator('#leave').click(); }; const count = () => p.locator('#count').textContent();
    await leave(); await msg(/^Connect a wallet to do this\. Nothing was sent\.$/, 'no wallet'); await h.wallet('flip', '1am', 'preprod'); await h.door('Connect 1AM'); await h.face('question'); await h.door('Use Preprod'); await h.face('connected'); await msg(/^$/, 'connected: the old line is gone'); check('example: it loaded the other network', await count() === '3' && /Preprod/.test(await p.locator('#where').textContent()));
    await p.locator('#leave').dblclick(); await msg(/^Your pebble is on the Preprod shore\.$/, 'sent'); await p.waitForTimeout(400); check('example: counted, and a double click is one pebble', await count() === '4', await count());
    await h.wallet('lock', '1am'); await leave(); await msg(/^1AM is locked\. Nothing was sent/, 'locked'); await p.getByText('1AM was locked, so it said no.').waitFor(); await h.wallet('unlock', '1am'); await h.door('I’ve unlocked it'); await msg(/^$/, 'unlocked: the page’s own line is gone too');
    await h.wallet('mode', '1am', 'reject'); await leave(); await msg(/didn’t get a yes\. Nothing was sent/, 'a no'); check('example: and the button is on', await p.locator('#leave').isEnabled());
    await h.wallet('mode', '1am', 'closed'); await leave(); await p.waitForFunction(() => /may or may not have been sent/.test(document.getElementById('warn')?.textContent)).catch(() => {}); check('example: its window closed', /may or may not have been sent/.test(await p.locator('#warn').textContent())); check('example: off until they have looked', await p.locator('#leave').isDisabled()); check('example: and an old question is refused first', await p.getByText('Is your wallet still asking about it? Say no there first.').isVisible()); await p.locator('#looked').click(); check('example: and on again', await p.locator('#leave').isEnabled()); await h.wallet('mode', '1am', 'ok');
    await p.evaluate(() => { window.__pretend.auto = false; }); await leave(); await p.waitForFunction(() => window.__pretend.open['1am']?.what === 'sign'); await h.wallet('flip', '1am', 'preview'); await h.wallet('answer', '1am', 'yes'); const warn = () => p.locator('#warn').textContent(); const land = /may still land on Midnight Preprod/;
    await p.waitForFunction(() => /may still land/.test(document.getElementById('warn')?.textContent)).catch(() => {}); check('example: it switched during the send, and that is said', land.test(await warn())); check('example: not offered again', await p.locator('#leave').isDisabled());
    await p.evaluate(() => { window.__pretend.auto = true; }); await h.door('Use Preview'); await p.waitForFunction(() => /Preview/.test(document.getElementById('where').textContent) && window.__door?.state.connected); check('example: on Preview nothing is in the way', await p.locator('#leave').isEnabled() && !(await p.locator('#warn').isVisible())); check('example: and it says what may be out on Preprod', land.test(await p.locator('.mn-door').innerText()), await p.locator('.mn-door').innerText());
    await h.wallet('flip', '1am', 'preprod'); await h.door('Use Preprod'); await p.waitForFunction(() => /Preprod/.test(document.getElementById('where').textContent) && window.__door?.state.connected); check('example: back on Preprod the warning is still there, with its button', land.test(await warn()) && await p.locator('#looked').isVisible() && await p.locator('#leave').isDisabled());
    await p.reload(); await p.waitForFunction(() => window.__door); check('example: also after a reload', land.test(await warn())); await p.locator('#looked').click(); check('example: until they have looked', await p.locator('#leave').isEnabled() && !(await p.locator('#warn').isVisible()));
    // The answer comes while the page is leaving, here and after a reload.
    await h.wallet('flip', 'lace', 'preprod'); if (await p.getByText('Stop using 1AM', { exact: true }).count()) await h.door('Stop using 1AM'); await h.door('Use another wallet'); await h.door('Connect Lace'); await h.face('connected'); await p.evaluate(() => { window.__pretend.auto = false; }); await leave(); await p.waitForFunction(() => window.__pretend.open.lace?.what === 'sign'); await h.wallet('flip', 'lace', 'preview'); await h.wallet('answer', 'lace', 'no'); await msg(/^Lace didn’t get a yes/, 'a no, before the move'); await h.wallet('flip', 'lace', 'preprod'); await h.face('connected'); await leave(); await p.waitForFunction(() => window.__pretend.open.lace?.what === 'sign'); await h.wallet('flip', 'lace', 'preview'); await h.door('Use Preview'); await h.face('moving'); await h.wallet('answer', 'lace', 'no'); await p.waitForFunction(() => /Preview/.test(document.getElementById('where')?.textContent) && window.__door?.state.connected);
    check('example: a no while the page was leaving is said on the other network', /Lace didn’t get a yes\. Nothing was sent/.test(await p.locator('.mn-door').innerText()), await p.locator('.mn-door').innerText());
    check('example: fits a phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  })),
  () => one('the worked example: closed halfway, and a second tab', 'sends.html', { width: 390 }, async (h) => { // a send that nobody saw the end of must not be offered again
    const { p } = h; const auto = (on) => p.evaluate((v) => { window.__pretend.auto = v; }, on); const asking = () => p.waitForFunction(() => window.__pretend.open['1am']?.what === 'sign'); const on = (q) => q.locator('#leave').isEnabled(); const warn = (q) => q.locator('#warn').textContent(); const land = /Your pebble may still land on Midnight Preview/;
    const other = async () => { const q = await h.ctx.newPage(); await q.goto(p.url()); await q.waitForFunction(() => window.__door); return q; };
    await h.door('Connect 1AM'); await h.face('connected'); await h.wallet('mode', '1am', 'reject'); await p.locator('#leave').click(); await p.waitForFunction(() => /didn’t get a yes/.test(document.getElementById('msg').textContent));
    let q = await other(); check('halfway: a clear no leaves nothing behind for the next page', await on(q) && !(await q.locator('#warn').isVisible())); await h.wallet('mode', '1am', 'ok');
    await auto(false); await p.locator('#leave').click(); await asking(); check('halfway: this tab is still waiting, so it says nothing is wrong', !(await p.locator('#warn').isVisible()));
    await q.waitForFunction(() => document.getElementById('leave').disabled).catch(() => {}); check('halfway: a second tab sees the send that is out, and doesn’t offer another', !(await on(q)) && land.test(await warn(q)), await warn(q));
    await h.wallet('answer', '1am', 'yes'); await p.waitForFunction(() => /^Your pebble is on/.test(document.getElementById('msg').textContent)); await q.waitForFunction(() => !document.getElementById('leave').disabled).catch(() => {}); check('halfway: it went through, and the second tab is free again', await on(q) && !(await q.locator('#warn').isVisible())); await q.close();
    await p.waitForTimeout(1050); await p.locator('#leave').click(); await asking(); await p.reload(); await p.waitForFunction(() => window.__door); check('halfway: the page was closed while the wallet asked: the next one says it may be out', !(await on(p)) && land.test(await warn(p)), await warn(p));
    await p.locator('#looked').click(); check('halfway: until they have looked', await on(p) && !(await p.locator('#warn').isVisible())); q = await other(); check('halfway: and that holds for the next page too', await on(q)); await q.close();
  }),
  () => one('a double click is one press', '?pretend&auto', { width: 1200 }, async (h) => {
    await h.wallet('flip', '1am', 'preprod'); const b = h.p.locator('.mn-door-btn').first(); await b.scrollIntoViewIfNeeded(); await h.p.waitForSelector('.mn-door:not([data-held])'); await h.p.waitForTimeout(400); await b.dblclick(); await h.face('question'); await h.p.waitForTimeout(500); check('its second half pressed nothing', (await h.st()).face === 'question');
  }),
  () => one('a held Enter key is one pebble', 'sends.html', { width: 390 }, async (h) => { // a slow keyboard repeats later than the second of rest
    const { p } = h; await p.evaluate(() => { window.__pretend.auto = true; }); await h.door('Connect 1AM'); await h.face('connected'); await p.locator('#leave').focus(); await p.keyboard.down('Enter'); await p.waitForFunction(() => /shore/.test(document.getElementById('msg').textContent)); await p.waitForTimeout(1300); await p.locator('#leave').focus(); for (let i = 0; i < 3; i += 1) { await p.keyboard.down('Enter'); await p.waitForTimeout(200); } await p.keyboard.up('Enter');
    check('held Enter: one pebble', await p.locator('#count').textContent() === '13', await p.locator('#count').textContent()); await p.waitForTimeout(1100); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.getElementById('count').textContent === '14', null, { timeout: 5000 }).catch(() => {}); check('and a new press is a new one', await p.locator('#count').textContent() === '14', await p.locator('#count').textContent());
  }),
  () => one('keyboard only', '?pretend&auto', { width: 1200 }, async (h) => {
    await h.p.waitForTimeout(100); await h.p.waitForSelector('.mn-door:not([data-held])'); await h.p.locator('.mn-door-btn').first().focus(); await h.p.keyboard.press('Enter'); await h.face('connected'); check('focus is on the words after a change', await h.p.evaluate(() => document.activeElement.className === 'mn-door-now'));
  }),
  () => one('less movement', '?pretend&auto', { width: 1200, ctx: { reducedMotion: 'reduce' } }, async (h) => { await h.wallet('mode', '1am', 'slow'); await h.door('Connect 1AM'); check('nothing moves while it asks', await h.p.evaluate(() => document.getAnimations().length === 0)); await h.face('connected'); check('nothing moves', await h.p.evaluate(() => document.getAnimations().length === 0)); }),
  () => one('somebody slow at the wallet', '?pretend', { width: 390 }, async (h) => { // people take longer than a script: nothing on the page may change its mind while they read
    const slow = async (what) => { await h.p.getByText('dashed box is asking you').waitFor(); const was = await h.p.locator('#tour .now').textContent(); await h.p.waitForTimeout(3400); check(`${what}: the same instruction, and no question`, await h.p.locator('#tour .now').textContent() === was && !(await h.p.locator('#tour .ask').count()), await h.p.locator('#tour').innerText()); };
    await h.door('Connect 1AM'); await slow('connecting'); await h.hand('Approve'); await h.face('connected'); await h.p.getByText('It can see what you hold').waitFor(); await h.tour('Next step');
    await h.hand('Preprod'); await h.face('question'); await h.door('Use Preprod'); await slow('after a switch'); await h.hand('Approve'); await h.face('connected'); await h.p.getByText('You’re connected on Preprod.').waitFor(); check('and it still ends well', true);
  }),
  () => one('the page the checklist uses for a lock: sends.html?real', 'sends.html?real', { width: 390, init: true }, async (h) => { // wallets that sit in window.midnight, where real ones do
    const { p } = h; const msg = () => p.locator('#msg').textContent(); const leave = async () => { await p.waitForTimeout(1050); await p.locator('#leave').click(); };
    check('real: it never loads the pretend wallets itself', !h.asked.some((u) => /pretend-wallet/.test(u)) && h.asked.some((u) => /sends\.js/.test(u)), h.asked.join(' '));
    check('real: the page says whose wallet it is', /your own wallet, a pretend contract/.test(await p.locator('#about').textContent()));
    for (const [kind, W] of Object.entries(NAME)) {
      if (kind === 'lace') { await h.door('Stop using 1AM'); await h.door('Use another wallet'); }
      await h.door(`Connect ${W}`); await h.face('connected', 'question'); if ((await h.st()).face === 'question') { await h.door('Use Preprod'); await h.face('connected'); }
      const asks = () => p.evaluate((k) => window.__pretend.state[k].asks, kind); const n = await asks(); await h.wallet('lock', kind); if (kind === 'lace') await h.face('locked'); await leave(); await p.waitForFunction(() => /locked/.test(document.getElementById('msg').textContent)).catch(() => {});
      check(`real: a locked ${W} signs nothing`, new RegExp(`^${W} is locked\\. Nothing was sent`).test(await msg()) && await asks() === n, await msg()); check(`real: and the door says so, ${W}`, kind === 'lace' ? /^Lace is locked/.test((await h.st()).now) : /^1AM was locked, so it said no/.test((await h.st()).now), (await h.st()).now);
      const before = await p.locator('#count').textContent(); await h.wallet('unlock', kind); if (kind === 'lace') await h.face('connected'); await leave(); await p.waitForFunction(() => /^Your pebble is on/.test(document.getElementById('msg').textContent)).catch(() => {}); await p.waitForTimeout(500); // and it stays there
      check(`real: unlocked, ${W} is asked in its own window and it goes through`, /^Your pebble is on/.test(await msg()) && await asks() === n + 1 && Number(await p.locator('#count').textContent()) === Number(before) + 1, await msg());
    }
  }),
  () => one('the run with real wallets, step by step: the page says what the sheet says', 'sends.html?real&net=preview', { width: 1200, init: true }, async (h) => {
    const { p } = h; const md = fs.readFileSync(new URL('../references/wallet-checklist.md', import.meta.url), 'utf8').split('\n').filter((l) => /^\| \d+ \|/.test(l)).map((l) => l.slice(2, -2).split(' | '));
    const optional = md.findIndex((r) => r[0] === '18'); const says = (n) => { const r = md[n - 1]; return [...r[n > optional ? 3 : 2].matchAll(/"([^"]+)"/g)].map((m) => m[1]); };
    await p.evaluate(() => { const w = window.__pretend; w.auto = false; w.flip('1am', 'preprod'); w.flip('lace', 'preprod'); });
    const asks = (k, what = 'approve') => h.until(`${k} to ask`, ([x, y]) => window.__pretend.open[x]?.what === y, [k, what]); const answer = async (k, a, what) => { await asks(k, what); await h.wallet('answer', k, a); }; const windows = () => p.evaluate(() => window.__pretend.state['1am'].windows + window.__pretend.state.lace.windows);
    const text = () => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')); const leave = async () => { await p.waitForTimeout(1050); await p.locator('#leave').click(); }; const msg = () => p.locator('#msg').textContent();
    const step = async (n, act, more = async () => true) => { await act(); for (const s of says(n)) { await p.waitForFunction((x) => document.body.innerText.replace(/\s+/g, ' ').includes(x), s, { timeout: 9000 }).catch(() => {}); check(`sheet ${n}: “${s}”`, (await text()).includes(s), await text()); } check(`sheet ${n}: and the rest of the line`, await more()); };
    const quiet = async (act) => { const n = await windows(); await act(); await p.waitForTimeout(2600); return (await windows()) === n; }; let still = false; const at = async (on, net) => { const s = await h.st(); return s.connected === on && s.here === net; };
    check('no wallet yet: no empty place for its icon', await p.locator('.mn-door-mark').evaluate((x) => x.getBoundingClientRect().width) === 0);
    await step(1, async () => { still = await quiet(async () => {}); }, async () => still && await at(false, 'preview'));
    await step(2, async () => { await h.door('Connect 1AM'); await answer('1am', 'no'); }, () => at(false, 'preview')); await p.waitForTimeout(3100);
    await step(3, async () => { await h.door('Try again'); await answer('1am', 'yes'); }, () => at(false, 'preview'));
    await step(4, () => h.door('Use Preprod'), () => at(true, 'preprod'));
    await step(5, async () => { still = await quiet(() => h.wallet('flip', '1am', 'preview')); }, async () => still && await at(false, 'preprod'));
    await step(6, async () => { await h.door('Use Preview'); await answer('1am', 'yes'); }, () => at(true, 'preview'));
    await step(7, async () => { await h.wallet('lock', '1am'); await leave(); }, async () => /^1AM is locked\. Nothing was sent/.test(await msg()));
    await step(8, () => h.door('Stop using 1AM'), async () => await msg() === '' && await at(false, 'preview'));
    await step(9, async () => { await h.door('Use another wallet'); await h.door('Connect Lace'); await answer('lace', 'no'); }, () => at(false, 'preview'));
    await step(10, async () => { await h.door('Try again'); await answer('lace', 'yes'); }, () => at(false, 'preview'));
    await step(11, () => h.door('Use Preprod'), () => at(true, 'preprod'));
    await step(12, async () => { still = await quiet(() => h.wallet('flip', 'lace', 'preview')); }, async () => still && await at(false, 'preprod'));
    await step(13, () => h.door('Use Preview'), () => at(true, 'preview'));
    await step(14, () => h.wallet('lock', 'lace')); await step(15, leave, async () => /^Lace is locked\. Nothing was sent/.test(await msg()));
    await step(16, () => h.wallet('unlock', 'lace'), async () => await msg() === '' && await at(true, 'preview'));
    await step(17, () => h.door('Stop using Lace'), () => at(false, 'preview'));
    // the odd cases that a pretend wallet can play
    const one1 = async () => { await h.wallet('unlock', '1am'); if ((await h.st()).face === 'idle' && !(await p.locator('.mn-door-btn', { hasText: 'Connect 1AM' }).count())) await h.door('Use another wallet'); await h.door('Connect 1AM'); };
    await step(18, async () => { await h.wallet('drop', '1am'); await one1(); await asks('1am'); await h.wallet('answer', '1am', 'close'); });
    await h.door('Try again'); await answer('1am', 'yes'); await h.face('connected');
    await step(19, async () => { await h.wallet('lock', '1am'); await leave(); await p.getByText('1AM was locked, so it said no.').waitFor(); await h.wallet('unlock', '1am'); await h.door('I’ve unlocked it'); await p.getByText('Connected to 1AM on Preview.').waitFor(); await leave(); await answer('1am', 'yes', 'sign'); });
    await step(20, async () => { await h.wallet('flip', '1am', 'preprod'); await h.face('question'); await h.door('Stay on Preview'); }, () => at(false, 'preview'));
    await step(21, async () => { await h.door('Connect 1AM'); await answer('1am', 'yes'); }); await h.door('Use Preprod'); await h.face('connected'); await h.wallet('flip', '1am', 'preview'); await h.face('question'); await h.door('Use Preview'); await answer('1am', 'yes'); await h.face('connected');
    await step(22, () => h.wallet('account', '1am')); await h.door('Connect 1AM'); await answer('1am', 'yes'); await h.face('connected');
    await step(23, async () => { await p.reload(); await p.waitForFunction(() => window.__door); await p.waitForTimeout(400); });
    await h.door('Use another wallet'); await h.door('Connect Lace'); await h.face('connected');
    await step(25, async () => { await h.wallet('flip', 'lace', 'preprod'); await h.face('question'); await h.door('Stay on Preview'); await p.getByText('This page stays on Preview.').waitFor(); check('sheet 25: the first half', (await text()).includes(says(25)[0]), await text()); await h.wallet('flip', 'lace', 'preview'); await h.face('connected'); md[24][3] = `"${says(25)[1]}"`; });
    await step(26, async () => { await h.wallet('lock', 'lace'); await h.face('locked'); await h.door('Stop using Lace'); await h.door('Connect Lace'); }); await h.wallet('unlock', 'lace'); await h.face('connected');
    await step(27, () => h.wallet('drop', 'lace'));
    // The same tour again in the same browser: the page remembers the wallet they ended with, so step 2 needs its “Not there?”.
    await h.wallet('drop', '1am'); for (const k of ['1am', 'lace']) { await h.wallet('unlock', k); await h.wallet('flip', k, 'preprod'); } await p.goto(p.url().replace(/\?.*$/, '?real&net=preview')); await p.waitForFunction(() => window.__door); await p.waitForTimeout(400); await p.evaluate(() => { window.__pretend.auto = false; });
    check('a second tour: the page offers Lace, and step 2 says what to press', !(await text()).includes('Connect 1AM') && md[1][1].includes('(Not there? Press "Use another wallet" first.)'), await text());
    await step(2, async () => { await h.door('Use another wallet'); await h.door('Connect 1AM'); await answer('1am', 'no'); }, () => at(false, 'preview'));
  }),
  // Lock and "no" are not steps of the tour (references/wallet-checklist.md has them for real wallets). The door still has to handle both, so they are walked here.
  ...['1am', 'lace'].map((kind) => () => one(`${NAME[kind]}: a no, and a lock`, '?pretend', { width: 390 }, async (h) => {
    const { p } = h; const W = NAME[kind]; const asks = () => p.evaluate((k) => window.__pretend.state[k].asks, kind); const now = async () => (await h.st()).now;
    const ask = () => p.evaluate(() => window.__kept.signData('Only a note.', { encoding: 'text', keyType: 'unshielded' }).then(() => 'signed', (e) => window.__door.explain(e).kind)); // __kept: a page that kept its own copy, the worst case
    await p.evaluate((k) => { window.__pretend.blockMs = 400; window.__pretend.flip(k, 'preview'); }, kind);
    await h.door(`Connect ${W}`); await h.hand(NO[kind]); await h.face('failed'); check(`${W}: a no is taken, and nothing is connected`, new RegExp(`^${W} didn’t get a yes`).test(await now()) && !(await h.st()).connected, await now());
    await p.waitForTimeout(450); await h.door('Try again'); await h.hand(kind === 'lace' ? 'Authorize' : 'Approve'); await h.face('connected'); await h.p.getByText('It can see what you hold').waitFor(); await h.tour('Next step');
    await p.evaluate(() => { window.__kept = window.__door.api; }); const before = await asks(); await h.wallet('lock', kind);
    check(`${W}: locked, it says no`, await ask() === 'locked'); await p.waitForTimeout(500); check(`${W}: and opens no window, not a late one either`, await asks() === before);
    if (kind === 'lace') { await h.face('locked'); check('Lace: the door says it is locked', /^Lace is locked/.test(await now()), await now()); await p.getByText('In the dashed box, unlock it.').waitFor(); await h.hand('Unlock it'); await h.face('connected'); }
    else { check('1AM: the door says it was locked', /^1AM was locked, so it said no/.test(await now()), await now()); check('1AM: asked again while locked, it says no again', await ask() === 'locked' && await asks() === before); await h.hand('Unlock it'); await h.door('I’ve unlocked it'); await p.getByText('Connected to 1AM').waitFor(); }
    await p.evaluate(() => { window.__kept = window.__door.api; });
    for (const [button, kindOf] of kind === 'lace' ? [['Sign', 'signed'], ['Deny', 'rejected']] : [['Approve', 'signed'], ['Reject', 'rejected']]) { const n = await asks(); const said = ask(); await h.hand(button); check(`${W}: unlocked, it asks, and ${button} is ${kindOf}`, await said === kindOf && await asks() === n + 1); }
    check(`${W}: still connected after a no to one request`, (await h.st()).connected);
    // a no to a second connection: 1AM asks again after a switch, Lace after the page was taken off its list
    if (kind === '1am') { await h.hand('Preprod'); await h.face('question'); await h.door('Use Preprod'); } else { await h.wallet('drop', 'lace'); await h.face('ended'); check('Lace: the door says it was taken off the list', /off its list/.test(await now()), await now()); await h.door(await p.locator('.mn-door-acts .mn-door-label').first().textContent()); }
    await h.hand(NO[kind]); await h.face('failed'); check(`${W}: a no to connecting again is taken too`, new RegExp(`^${W} didn’t get a yes`).test(await now()) && !(await h.st()).connected && await p.evaluate(() => !window.__door.api), await now());
    await h.door('Continue without a wallet'); check(`${W}: and after a no they can carry on without`, (await h.st()).guest && !(await h.st()).connected);
  })),
  ...[320, 1240].map((width) => () => one(`the door at ${width}`, '?pretend&auto', { width }, async (h) => { check(`nothing lit before a wallet is connected, ${width}`, await h.p.evaluate(() => !document.querySelector('.mn-door').dataset.net)); await h.door('Connect 1AM'); await h.face('connected'); check(`fits ${width}`, await h.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); })),
  ...['glass', 'bare'].map((look) => () => one(`${look}: every face is readable`, '?pretend&auto', { width: 390 }, async (h) => {
    await h.p.evaluate((x) => { window.__door.look = x; }, look); let low = [99, ''];
    const see = async () => { await h.p.waitForTimeout(60); const c = await contrast(h.p); if (c[0] < low[0]) low = c; };
    await see(); await h.door('Connect 1AM'); await h.face('connected'); await h.until('holdings', () => /holds/.test(window.__door.state.sub)); await see(); await h.wallet('flip', '1am', 'preprod'); await h.face('question'); await see(); await h.wallet('mode', '1am', 'reject'); await h.door('Use Preprod'); await h.face('failed'); await see();
    await h.door('Use another wallet'); await h.wallet('flip', 'lace', 'preview'); await h.door('Connect Lace'); await h.face('connected'); await h.wallet('flip', 'lace', 'mainnet'); await h.face('elsewhere'); await see(); await h.wallet('lock', 'lace'); await h.face('locked'); await see();
    await h.door('Stop using Lace'); await h.wallet('mode', '1am', 'ok'); await h.wallet('flip', '1am', 'preview'); await h.door('Use another wallet'); await h.door('Connect 1AM'); await h.face('connected', 'question'); if ((await h.st()).face === 'question') await h.door('Use Preview'); await h.face('connected'); await h.wallet('lock', '1am'); await h.p.evaluate(() => window.__door.api.signData('x', { encoding: 'text', keyType: 'unshielded' }).catch((e) => window.__door.explain(e))); await h.p.getByText('1AM was locked').waitFor(); await see();
    check(`${look} is readable`, low[0] >= 4.5, `${low[0].toFixed(2)} ${low[1]}`);
  })),
];
const queue = [...(FROM === 1 ? jobs : []), ...Array.from({ length: TOURS }, (_, i) => () => tourOnce(FROM + i))];
await Promise.all(Array.from({ length: JOBS }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await j(); }));
await browser.close(); server.close();
console.log(`page-check: ${ok} ok, ${bad.length} failed`);
process.exit(bad.length ? 1 : 0);
