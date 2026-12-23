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
  const face = (...f) => until(`the door to be ${f.join(' or ')}`, (x) => x.includes(window.__door?.state.face), f); // no door yet: the page is reloading
  const wallet = (fn, ...a) => p.evaluate(([f, x]) => window.__pretend[f](...x), [fn, a]);
  return { ctx, p, errors, door, hand, tour, st, until, face, wallet };
}

// ---- one whole tour ----
const NAME = { '1am': '1AM', lace: 'Lace' }; const L = (n) => n[0].toUpperCase() + n.slice(1); const flipOf = (n) => (n === 'preview' ? 'preprod' : 'preview'); const NETWORK = { preview: 1, preprod: 1 };
async function tourOnce(n) {
  let seed = n * 7919; const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 9) % k; };
  const did = []; const h = await open('?pretend', { width: [390, 1200, 320][n % 3] }); const { p } = h; const wait = (ms) => p.waitForTimeout(ms);
  const picture = () => p.evaluate(() => ({ windows: window.__pretend.state['1am'].asks + window.__pretend.state.lace.asks, strays: window.__pretend.state['1am'].strays + window.__pretend.state.lace.strays }));
  const YES = { '1am': 'Approve', lace: 'Authorize' }; const NO = { '1am': 'Reject', lace: 'Cancel' };
  const now = () => p.locator('#tour .now').textContent(); const saw = () => p.locator('#tour .saw').innerText();
  const says = async (re, what) => { await h.until(`the tour to say ${re} (${what})`, ([r, f]) => new RegExp(r, f).test(document.querySelector('#tour .now')?.textContent ?? ''), [re.source, re.flags]).catch(async (e) => { throw new Error(`${e.message}; the tour says “${await now().catch(() => '')}”`); }); };
  const nextStep = async (i) => { await h.until(`step ${i} to finish`, () => [...document.querySelectorAll('#tour button')].some((b) => /^(Next step|See your results)$/.test(b.textContent))); await p.locator('#tour .go .primary').click(); };
  const say = async (kind, a) => { // the wallet asks; answer it, sometimes slowly, sometimes after unlocking it
    await h.until(`${kind} to ask`, (k) => ['approve', 'unlock'].includes(window.__pretend.open[k]?.what) || window.__door.state.face !== 'asking', kind);
    if (await p.locator('#hand').getByText(/is locked\./).count()) { did.push('unlock first'); await h.hand('Unlock it'); await h.until(`${kind} to ask after unlocking`, (k) => window.__pretend.open[k]?.what === 'approve' || window.__door.state.face !== 'asking', kind); }
    if ((await p.evaluate((k) => window.__pretend.open[k]?.what, kind)) !== 'approve') return;
    await says(new RegExp(`dashed box is asking you\\. Press “${step === 4 ? NO[kind] : YES[kind]}”`), 'while the wallet asks');
    if (rnd(3) === 0) { did.push('slow answer'); await wait(1500); }
    if (a === 'close') await h.wallet('answer', kind, 'close'); else await h.hand(a === 'yes' ? YES[kind] : NO[kind]);
  };
  const settle = async (kind) => { // get back to a connection by pressing what the tour names
    for (let i = 0; i < 4 && !(await h.st()).connected; i += 1) { const label = await p.locator('.mn-door-acts .mn-door-label').first().textContent(); await says(new RegExp(`press “${label}”`), 'to get back'); await h.door(label); await say(kind, 'yes'); await h.face('connected', 'question', 'away', 'elsewhere', 'failed', 'idle'); }
    await h.face('connected');
  };
  const netOf = (kind) => p.evaluate((k) => window.__pretend.state[k].net, kind); let step = 1;
  try {
    await p.evaluate(() => { window.__pretend.slowMs = 900; window.__pretend.blockMs = 400; });
    const kinds = rnd(2) ? ['1am', 'lace'] : ['lace', '1am']; const rounds = rnd(2) ? 2 : 1;
    for (const kind of kinds.slice(0, rounds)) {
      const W = NAME[kind]; did.push(W); step = 1;
      const start = ['preview', 'preprod', 'preview', 'preprod', 'undeployed', 'mainnet'][rnd(6)]; await h.wallet('flip', kind, start); did.push(`on ${start}`);
      // 1 connect, wherever the wallet is, maybe after a closed window, a locked wallet or a slow one
      await says(/^On this page, press (the button with your wallet’s name|“Connect)/, 'at the start');
      const trouble = NETWORK[start] ? rnd(5) : 0;
      if (trouble === 1) { did.push('closed its window'); await h.door(`Connect ${W}`); await say(kind, 'close'); await h.face('failed'); await wait(450); await says(/press “Try again”/, 'after a closed window'); await h.door('Try again'); }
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
      await nextStep(1); step = 2;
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
        await h.until(`leg ${leg} to count`, (l) => (JSON.parse(sessionStorage.getItem('wallet-door-tour-2')).steps.switch?.legs ?? 0) >= l, leg);
        if (leg === 1 && rnd(4) === 0) { did.push('reload between'); await p.reload(); await p.waitForSelector('.mn-door-btn'); }
      }
      await nextStep(2); step = 3;
      // 3 lock, and ask
      if (!(await h.st()).connected) { await wait(400); await says(/^You’re not connected|^On this page, press “Use/, 'step 3, not connected'); await settle(kind); }
      const ask = `Ask ${W} to sign a note`; const no2 = kind === 'lace' ? 'Deny' : 'Reject';
      if (rnd(3) === 0) { did.push('asked while unlocked'); await h.tour(ask); await h.hand(no2); await p.getByText('so it wasn’t locked').waitFor(); }
      else if (rnd(3) === 0) { did.push('signed while unlocked'); await h.tour(ask); await h.hand(kind === 'lace' ? 'Sign' : 'Approve'); await p.getByText('Was it locked when you pressed the button?').waitFor(); await h.tour('No'); await p.getByText('so it wasn’t locked').waitFor(); }
      await says(/^In the dashed box, .*lock/i, 'to lock it'); const open0 = (await picture()).windows; await h.hand('Lock Wallet'); if (kind === 'lace') { if (rnd(2)) await h.face('locked'); } else await wait(60);
      await h.tour(ask); await p.getByText(`${W} was locked and said no to this page. Nothing was signed.`).waitFor(); if ((await picture()).windows !== open0) throw new Error('a locked wallet opened a window');
      s = await h.st(); if (kind === 'lace' ? s.face !== 'locked' : !/^1AM was locked, so it said no/.test(s.now)) throw new Error(`the door, after a locked wallet said no: ${s.now}`);
      await says(/unlock it/, 'to unlock it');
      if (kind === '1am') { if (rnd(3) === 0) { did.push('asked again too soon'); await h.tour(ask); await p.getByText('is still locked').waitFor(); } await h.hand('Unlock it'); if (rnd(3) === 0) { did.push('said it’s unlocked'); await h.door('I’ve unlocked it'); } await h.tour(ask); await h.hand(rnd(3) ? 'Reject' : 'Approve'); } else { await h.hand('Unlock it'); await h.face('connected'); }
      await nextStep(3); step = 4;
      // 4 say no
      if (kind === 'lace') { await says(/press “Take this page off its list”/, 'to take the page off'); await h.hand('Take this page off its list'); await h.face('ended'); } else { const to = L(flipOf(await netOf(kind))); await says(new RegExp(`in the dashed box, switch to ${to}`), 'to give it a reason'); await h.hand(to); await h.face('question'); }
      const label = await p.locator('.mn-door-acts .mn-door-label').first().textContent(); await says(new RegExp(`^On this page, press “${label}”\\. The dashed box asks you: press “${NO[kind]}” there\\.$`), 'where to say no'); await h.door(label);
      if (rnd(3) === 0) { did.push('said yes instead'); await h.until('it to ask', (k) => window.__pretend.open[k]?.what === 'approve', kind); await h.hand(YES[kind]); await h.face('connected'); await p.locator('#tour .where').waitFor(); if (kind === 'lace') { await h.hand('Take this page off its list'); await h.face('ended'); } else { await h.hand(L(flipOf(await netOf(kind)))); await h.face('question'); } await h.door(await p.locator('.mn-door-acts .mn-door-label').first().textContent()); }
      await say(kind, 'no'); await h.face('failed'); await nextStep(4); step = 5;
      // 5 as a guest
      await h.door('Continue without a wallet'); await nextStep(5);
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
  }),
  () => one('finger, one press', '?pretend&auto', { ctx: { hasTouch: true, isMobile: process.env.BROWSER !== 'firefox' } }, async (h) => {
    const b = h.p.locator('.mn-door-btn').first(); await b.scrollIntoViewIfNeeded(); await h.p.waitForTimeout(900); await b.tap(); await h.face('connected'); check('one tap connects', true);
  }),
  ...['', '?reload'].map((way) => () => one(`the worked example: a page that sends${way && ', the way that reloads'}`, `sends.html${way}`, { width: 390 }, async (h) => {
    const { p } = h; const msg = async (re, what) => { await p.waitForFunction((r) => new RegExp(r).test(document.getElementById('msg').textContent), re.source, { timeout: 9000 }).catch(() => {}); const t = await p.locator('#msg').textContent(); check(`example: ${what}`, re.test(t), t); }; const leave = () => p.locator('#leave').click(); const count = () => p.locator('#count').textContent();
    await leave(); await msg(/^Connect a wallet to do this\. Nothing was sent\.$/, 'no wallet'); await h.wallet('flip', '1am', 'preprod'); await h.door('Connect 1AM'); await h.face('question'); await h.door('Use Preprod'); await h.face('connected'); await msg(/^$/, 'connected: the old line is gone'); check('example: it loaded the other network', await count() === '3' && /Preprod/.test(await p.locator('#where').textContent()));
    await leave(); await msg(/^Your pebble is on the Preprod shore\.$/, 'sent'); await p.waitForTimeout(100); check('example: counted', await count() === '4');
    await h.wallet('lock', '1am'); await leave(); await msg(/^1AM is locked\. Nothing was sent/, 'locked'); await p.getByText('1AM was locked, so it said no.').waitFor(); await h.wallet('unlock', '1am'); await h.door('I’ve unlocked it'); await msg(/^$/, 'unlocked: the page’s own line is gone too');
    await h.wallet('mode', '1am', 'reject'); await leave(); await msg(/didn’t get a yes\. Nothing was sent/, 'a no'); check('example: and the button is on', await p.locator('#leave').isEnabled());
    await h.wallet('mode', '1am', 'closed'); await leave(); await p.waitForFunction(() => /may or may not have been sent/.test(document.getElementById('warn')?.textContent)).catch(() => {}); check('example: its window closed', /may or may not have been sent/.test(await p.locator('#warn').textContent())); check('example: off until they have looked', await p.locator('#leave').isDisabled()); await p.locator('#looked').click(); check('example: and on again', await p.locator('#leave').isEnabled()); await h.wallet('mode', '1am', 'ok');
    await p.evaluate(() => { window.__pretend.auto = false; }); await leave(); await p.waitForFunction(() => window.__pretend.open['1am']?.what === 'sign'); await h.wallet('flip', '1am', 'preview'); await h.wallet('answer', '1am', 'yes'); const warn = () => p.locator('#warn').textContent(); const land = /may still land on Midnight Preprod/;
    await p.waitForFunction(() => /may still land/.test(document.getElementById('warn')?.textContent)).catch(() => {}); check('example: it switched during the send, and that is said', land.test(await warn())); check('example: not offered again', await p.locator('#leave').isDisabled());
    await p.evaluate(() => { window.__pretend.auto = true; }); await h.door('Use Preview'); await p.waitForFunction(() => /Preview/.test(document.getElementById('where').textContent) && window.__door?.state.connected); check('example: on Preview nothing is in the way', await p.locator('#leave').isEnabled() && !(await p.locator('#warn').isVisible()));
    await h.wallet('flip', '1am', 'preprod'); await h.door('Use Preprod'); await p.waitForFunction(() => /Preprod/.test(document.getElementById('where').textContent) && window.__door?.state.connected); check('example: back on Preprod the warning is still there, with its button', land.test(await warn()) && await p.locator('#looked').isVisible() && await p.locator('#leave').isDisabled());
    await p.reload(); await p.waitForFunction(() => window.__door); check('example: also after a reload', land.test(await warn())); await p.locator('#looked').click(); check('example: until they have looked', await p.locator('#leave').isEnabled() && !(await p.locator('#warn').isVisible()));
    check('example: fits a phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  })),
  () => one('a double click is one press', '?pretend&auto', { width: 1200 }, async (h) => {
    await h.wallet('flip', '1am', 'preprod'); const b = h.p.locator('.mn-door-btn').first(); await b.scrollIntoViewIfNeeded(); await h.p.waitForSelector('.mn-door:not([data-held])'); await h.p.waitForTimeout(400); await b.dblclick(); await h.face('question'); await h.p.waitForTimeout(500); check('its second half pressed nothing', (await h.st()).face === 'question');
  }),
  () => one('keyboard only', '?pretend&auto', { width: 1200 }, async (h) => {
    await h.p.waitForTimeout(100); await h.p.waitForSelector('.mn-door:not([data-held])'); await h.p.locator('.mn-door-btn').first().focus(); await h.p.keyboard.press('Enter'); await h.face('connected'); check('focus is on the words after a change', await h.p.evaluate(() => document.activeElement.className === 'mn-door-now'));
  }),
  () => one('less movement', '?pretend&auto', { width: 1200, ctx: { reducedMotion: 'reduce' } }, async (h) => { await h.wallet('mode', '1am', 'slow'); await h.door('Connect 1AM'); check('nothing moves while it asks', await h.p.evaluate(() => document.getAnimations().length === 0)); await h.face('connected'); check('nothing moves', await h.p.evaluate(() => document.getAnimations().length === 0)); }),
  () => one('somebody slow at the wallet', '?pretend', { width: 390 }, async (h) => { // people take longer than a script: nothing on the page may change its mind while they read
    const slow = async (what) => { await h.p.getByText('dashed box is asking you').waitFor(); const was = await h.p.locator('#tour .now').textContent(); await h.p.waitForTimeout(3400); check(`${what}: the same instruction, and no question`, await h.p.locator('#tour .now').textContent() === was && !(await h.p.locator('#tour .ask').count()), await h.p.locator('#tour').innerText()); };
    await h.door('Connect 1AM'); await slow('connecting'); await h.hand('Approve'); await h.face('connected'); await h.p.getByText('It can see what you hold').waitFor(); for (const b of ['Next step', 'Skip this step']) await h.tour(b);
    await h.hand('Lock Wallet'); await h.tour('Ask 1AM to sign a note'); await h.p.getByText('1AM was locked and said no').waitFor(); await h.hand('Unlock it'); await h.tour('Ask 1AM to sign a note'); await slow('asked again, unlocked'); await h.hand('Reject'); await h.p.getByText('That’s how it should be').waitFor(); check('and it still ends well', true);
  }),
  () => one('a wallet that signs while it is locked', '?pretend', { width: 390 }, async (h) => { // it should never happen, so the tour has to stop and say it
    await h.door('Connect 1AM'); await h.hand('Approve'); await h.face('connected'); await h.p.getByText('It can see what you hold').waitFor(); for (const b of ['Next step', 'Skip this step']) await h.tour(b);
    await h.tour('Ask 1AM to sign a note'); await h.hand('Approve'); await h.p.getByText('Was it locked when you pressed the button?').waitFor(); await h.p.locator('#tour .ask').getByRole('button', { name: 'Yes', exact: true }).click();
    const t = await h.p.locator('#tour').innerText(); check('the tour stops, says so, and offers the results', /Stop here, please, and tell us/.test(t) && /STOP AND TELL US: 1AM signed the note while it was locked/.test(t) && /Copy my results/.test(t) && !/Next step/.test(t), t.slice(0, 200)); check('and the results say it', await h.p.evaluate(() => /STOPPED/.test(JSON.stringify(window.__tour.text())) && /STOP AND TELL US/.test(window.__tour.text())));
  }),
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
