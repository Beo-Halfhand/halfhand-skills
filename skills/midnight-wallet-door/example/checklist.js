// The real-wallet checklist, beside the example's door: open /example/?checklist. For a person with 1AM and Lace installed.
// It only shows lines, and keeps your marks in this browser's localStorage. It never touches a wallet, and it sends nothing
// anywhere: "Copy results" puts text on your clipboard. The same lines, as text: ../references/wallet-checklist.md
const TWICE = 'Press its button, wait a second, press again';
export const STEPS = [
  ['Before you start', [
    ['s1', 'Use test wallets only. Nothing here sends a transaction (the Send button is a 6-second timer), and nothing here ever asks for a recovery phrase. If anything does, stop: it is not this page.', 'You have 1AM and Lace installed, each with a test wallet, both set to Preview'],
    ['s2', 'In 1AM and in Lace, open the list of connected sites and remove 127.0.0.1 if it is there. If this page was used before in this browser, press "Start over" at the end of this list', 'Neither wallet lists 127.0.0.1'],
    ['s3', 'Reload this page', 'Chips: Preview lit, Preprod, "Mainnet · later" greyed. Then "Continue without a wallet", then "Connect a wallet". No wallet window opens'],
  ]],
  ['1AM', [
    ['a1', `Refuse. Press "Connect a wallet", choose 1AM (${TWICE}), and press Reject in 1AM`, '"… didn’t give this page permission …", with Try again'],
    ['a2', 'Close the popup. Wait 10 seconds (1AM turns a site away for a few seconds after a Reject), choose 1AM again and close its window without answering', 'The same sentence, within a few seconds. (If 1AM is also open in a tab or side panel, it may keep waiting: Cancel works)'],
    ['a3', 'Connect on Preview. Choose 1AM and approve', '"Connected: 1AM on Midnight Preview." and a line with what it holds'],
    ['a4', 'Network switched while connected. In 1AM, switch to Preprod', 'Within about 5 seconds: "1AM ended its connection to this page…". No 1AM window opened by itself'],
    ['a5', 'Press "Connect 1AM" (twice, a second apart)', '1AM asks you to approve nothing (its window may open). The page reloads on Preprod and says why'],
    ['a6', 'Connect on Preprod. Press "Connect 1AM" again and approve', '"Connected: 1AM on Midnight Preprod."'],
    ['a7', 'Wrong network. Press "Stop using 1AM", press the Preview chip (the page reloads on Preview), leave 1AM on Preprod, and choose 1AM', 'The page moves to Preprod and says why. It never says "connected" on Preview'],
    ['a8', 'Locked. Reload the page, lock 1AM, and press "Connect 1AM"', 'Either it connects and says "1AM is locked…", or it says "Waiting for 1AM…" with Cancel. Write down which'],
    ['a9', 'Unlock 1AM (and approve if it asks)', 'Connected on Preprod, or one press away from it. If it said "1AM is locked…", that line goes within about 15 seconds'],
  ]],
  ['Lace', [
    ['l0', 'Press "Stop using 1AM" (if it is there), then the Preview chip. Lace is on Preview', 'The page is on Preview, not connected'],
    ['l1', 'Refuse. Press "Use another wallet", choose Lace, and decline in its window', '"… didn’t give this page permission …", with Try again'],
    ['l2', 'Close the popup. Choose Lace again and close its window without answering', 'The same sentence'],
    ['l3', 'Connect on Preview. Choose Lace and approve', '"Connected: lace on Midnight Preview." Write down any warning line, and whether it is true'],
    ['l4', 'Network switched while connected. In Lace, switch to Preprod', 'Within about 5 seconds the page moves to Preprod by itself. No Lace window'],
    ['l5', 'Connect on Preprod. Press "Connect lace" and approve if it asks', '"Connected: lace on Midnight Preprod."'],
    ['l6', 'Wrong network. Press "Stop using lace", then the Preview chip, leave Lace on Preprod, and choose Lace', 'The page asks which network Lace is on, with a "lace is on Preprod" button. Write down whether Lace asked for access first'],
    ['l7', 'Press "lace is on Preprod"', 'The page reloads on Preprod'],
    ['l8', 'Locked. Lock Lace and press "Connect lace"', '"Waiting for lace…" with Cancel. Write down what Lace shows'],
    ['l9', 'Unlock Lace and approve within 90 seconds', '"Connected: lace on Midnight Preprod."'],
    ['l10', 'Locked while connected. Lock Lace, wait 5 seconds, then unlock it', '"lace is locked, so this page can’t tell which network it is on…", then "Connected: lace on Midnight Preprod." again. Write down anything else'],
  ]],
  ['No wallet installed', [
    ['n1', 'Open this same address in a browser profile with no wallet (a Guest window will do), and press "Connect a wallet"', '"No Midnight wallet was found in this browser…" with "Look again". No blank window opens'],
    ['n2', 'There, press "Continue without a wallet"', 'The card opens, the click counter works, and there is no Send button'],
  ]],
];
const KEY = 'wallet-door-checklist';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };

export function show(host) {
  const marks = load();
  const mk = (tag, text, parent) => { const e = document.createElement(tag); if (text) e.textContent = text; parent?.appendChild(e); return e; };
  const all = STEPS.flatMap(([, rows]) => rows);
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(marks)); } catch { /* storage blocked: marks last until a reload */ }
    const did = all.filter(([id]) => marks[id]?.mark).length;
    count.textContent = `${did} of ${all.length} marked, ${all.filter(([id]) => marks[id]?.mark === 'fail').length} failed`;
  };
  host.hidden = false;
  mk('h2', 'Real-wallet checklist', host);
  mk('p', 'About 20 minutes. Do each line with the door above, then mark it. If what you see differs, mark Fail and write the exact words. Your marks stay when the page reloads.', host);
  const count = mk('p', '', host); count.id = 'checklist-count'; count.setAttribute('role', 'status');
  const versions = mk('label', 'Browser, 1AM and Lace versions: ', host);
  const v = mk('input', '', versions); v.value = marks.versions ?? ''; v.oninput = () => { marks.versions = v.value; save(); };
  for (const [title, rows] of STEPS) {
    mk('h3', title, host);
    const list = mk('ol', '', host); list.className = 'checklist';
    for (const [id, doThis, seeThis] of rows) {
      const li = mk('li', '', list); li.dataset.step = id;
      mk('p', doThis, li);
      const see = mk('p', '', li); mk('strong', 'You should see: ', see); see.appendChild(document.createTextNode(seeThis));
      const row = mk('p', '', li); const bs = {};
      const paint = () => { for (const k of Object.keys(bs)) bs[k].setAttribute('aria-pressed', String(marks[id]?.mark === k)); };
      for (const [k, label] of [['pass', 'Pass'], ['fail', 'Fail']]) { bs[k] = mk('button', label, row); bs[k].type = 'button'; bs[k].onclick = () => { marks[id] = { ...marks[id], mark: marks[id]?.mark === k ? null : k }; paint(); save(); }; }
      const note = mk('input', '', row); note.placeholder = 'What you saw'; note.setAttribute('aria-label', `Note for: ${doThis}`); note.value = marks[id]?.note ?? '';
      note.oninput = () => { marks[id] = { ...marks[id], note: note.value }; save(); };
      paint();
    }
  }
  const out = mk('textarea', '', host); out.readOnly = true; out.rows = 6; out.hidden = true; out.setAttribute('aria-label', 'Results as text');
  const copy = mk('button', 'Copy results', host); copy.type = 'button';
  copy.onclick = async () => {
    out.value = [`Wallet door 0.3.0 checklist. ${marks.versions ?? 'versions not written down'}`, ...all.map(([id, d]) => `${id} ${marks[id]?.mark ?? 'not done'}${marks[id]?.note ? ` | ${marks[id].note}` : ''} | ${d.slice(0, 70)}`)].join('\n');
    out.hidden = false;
    try { await navigator.clipboard.writeText(out.value); copy.textContent = 'Copied'; } catch { out.select(); copy.textContent = 'Select and copy the text'; }
  };
  const over = mk('button', 'Start over', host); over.type = 'button';
  over.onclick = () => { // this page's own marks, its remembered wallet and its network. The wallets keep their own list of sites
    for (const k of [KEY, 'mn_wallet']) try { localStorage.removeItem(k); } catch { /* nothing kept */ }
    document.cookie = 'mn_net=; Path=/; Max-Age=0; SameSite=Lax';
    location.assign(`${location.pathname}?checklist`);
  };
  save();
}
