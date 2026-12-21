// The smallest page with a wallet front door. Read it top to bottom: it is references/wire-it-in.md as code.
import { badge, inFlight, labelOf, leftBehindText, notice, playsOn, readOnlyText, startNetwork } from '../scripts/net-follow.js';
import { setCss, walletDoor } from '../scripts/wallet-door.js';

setCss({ door: '../scripts/wallet-door.css', net: '../scripts/net.css' });
const $ = (id) => document.getElementById(id);

// 0. Pretend wallets, only when asked for. They must be in place before the door first looks.
if (new URLSearchParams(location.search).has('pretend')) await import('./pretend-wallet.js');

// 1. Your list: which networks the dapp is on. `play` = it works there, `read` = it only shows that network.
//    Anything else, mainnet included, is "not here": the door says so and nothing is sent.
const LIST = {
  name: 'Example dapp',
  default: 'preview',
  play: ['preview', 'preprod'],
  read: [],
  networks: { preview: { contracts: { counter: null } }, preprod: { contracts: { counter: null } } }, // your contract address per network goes here
};

// 2. Which network is this page load for? (?net=, then the saved choice, then your default)
const here = startNetwork({ list: LIST });
const bd = badge($('badge-host'), { here, list: LIST, pick: false }); // the door's chips are the picker; the badge only says
if (!playsOn(LIST, here)) notice(readOnlyText({ here, list: LIST }), { here });

// 3. The page's own work. It runs for a guest and for a wallet alike: the wallet only adds what needs one.
const sends = inFlight();
let staked = null;
let clicks = 0;
function enter(who) {
  $('card').hidden = false;
  $('who').textContent = who;
  $('stake').hidden = !door.api; // a guest never sees a button that can't work
}
$('count').onclick = () => { clicks += 1; $('count-state').textContent = String(clicks); };

// 4. The door. One call. It never connects until the player presses a wallet's button, and the guest button comes first.
const door = walletDoor($('door-host'), {
  list: LIST, here, place: 'Example dapp',
  onGuest: () => enter('You’re using this page without a wallet. Everything here works except sending.'),
  onConnected: ({ wallet, networkId, contentsText }) => {
    bd.setWalletBound(true);
    enter(`You’re using ${wallet.name} on Midnight ${labelOf(networkId)}.`);
    $('contents').textContent = contentsText ?? '';
  },
  onContents: ({ contentsText }) => { $('contents').textContent = contentsText; }, // it was locked or had no DUST, and that changed
  onDisconnected: () => { bd.setWalletBound(false); $('contents').textContent = ''; $('stake').hidden = true; $('who').textContent = 'The wallet is gone. The page still works without it.'; },
  beforeLeave: async ({ from }) => { // the page is about to move to the wallet's network: finish what is in flight, say what stays behind
    await sends.settled();
    return staked ? { note: leftBehindText({ what: `your ${staked}`, from }) } : undefined;
  },
  onStayed: () => sends.resume(), // the move didn't happen after all: sends may start again
});

// 5. A send, as every send should go: ask the door's guard first, then run it through the tracker.
$('stake').onclick = async () => {
  const g = await door.guard();
  if (!g.ok) return notice(g.text, { here });
  $('stake').disabled = true;
  try {
    // your real transaction goes here. Record its result inside run(), so a network move waits for the record too
    await sends.run('send', async () => { await new Promise((r) => setTimeout(r, 6000)); staked = '1 tNIGHT'; });
    $('stake-state').textContent = `Sent on ${labelOf(here)}.`;
  } catch (e) { notice(e.message, { here }); } finally { $('stake').disabled = false; }
};

// The real-wallet checklist beside the door, only when asked for (not part of the pattern).
if (new URLSearchParams(location.search).has('checklist')) (await import('./checklist.js')).show($('checklist'));

// The pretend wallets' controls (not part of the pattern).
if (window.__pretend) {
  $('pretend').hidden = false;
  const add = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; $('pretend-buttons').appendChild(b); };
  for (const kind of ['1am', 'lace']) {
    for (const mode of ['ok', 'locked', 'hang', 'reject', 'closed', 'pending', 'dead', 'slow']) add(`${kind}: next connect "${mode}"`, () => window.__pretend.mode(kind, mode));
    add(`${kind}: lock it now`, () => window.__pretend.lock(kind));
    add(`${kind}: take this site off its list`, () => window.__pretend.drop(kind));
    add(`${kind}: unlock`, () => window.__pretend.unlock(kind));
    for (const net of ['preview', 'preprod', 'mainnet']) add(`${kind}: flip to ${net}`, () => window.__pretend.flip(kind, net));
  }
  add('1am: end the session', () => window.__pretend.expire('1am'));
}
