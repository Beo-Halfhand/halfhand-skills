// A whole page that sends: the guard, the send, what to say when it fails, and storage per network (references/wire-it-in.md, 1 to 4).
// Copy the parts between the lines. The wallets and the contract here are pretend. With ?real it asks your own wallet instead, to sign two
// words: that is how references/wallet-checklist.md tests a lock. The contract stays pretend, so nothing is ever sent.
import { guardSend, inFlight, labelOf, mayStillLandText, netStorage, startNetwork } from '../door/wallet-net.js';
import { explain, walletDoor } from '../door/wallet-door.js';

const query = new URLSearchParams(location.search);
const real = query.has('real');
const pretend = real ? null : (await import('./pretend-wallet.js')).pretend;
if (real) document.getElementById('about').textContent = 'For builders: your own wallet, a pretend contract. “Leave a pebble” asks your wallet to sign the words “One pebble”. Nothing is sent, and signing costs nothing.';

// Stands in for your contract code: it asks the wallet, and throws whatever the wallet throws.
const pebbles = { ['aa'.repeat(32)]: 12, ['bb'.repeat(32)]: 3 };
const readCount = async (address) => pebbles[address];
async function leavePebble(api, address) { await api.signData('One pebble', { encoding: 'text', keyType: 'unshielded' }); pebbles[address] += 1; }

// ---------------------------------------------------------------- your page
const $ = (id) => document.getElementById(id);
const list = {
  name: 'Tide Table', default: 'preview', play: ['preview', 'preprod'], read: [],
  networks: { preview: { contract: 'aa'.repeat(32) }, preprod: { contract: 'bb'.repeat(32) } },
};
const contractOn = (net) => list.networks[net].contract;
const sends = inFlight();
const costs = query.has('costs'); // yours: `true` if a second send costs people something. Then a browser that can't keep a note sends nothing
let showing = null; // the network the page's own numbers are for
let busy = false;   // one send at a time
let result = null;  // how the last send ended, and on which network ({ net, text }), to take along when the page changes network: they may not have read it yet
let taken = '';     // the send whose warning went along to the other network: if it lands after all, say so
let landed = 0;     // when the last one went through: a wallet can answer before the second half of a double click
let about = '';    // what the line on the page is about, so only the right event clears it
const show = (text, kind = '') => { $('msg').textContent = text; about = kind; }; // text, never HTML: some of it is the wallet's

// A send that may have gone out. It belongs to the network it was sent on, and must still be known after a move or a reload: until
// they have looked in their wallet, no second try there. In the browser's storage, per network, with a copy for a browser that blocks it.
// It is written down BEFORE the wallet is asked, and wiped on a clear answer: a tab that closes halfway can't write anything any more.
// Each send has an id, and only its own answer wipes its note: a wallet can answer an old send after they looked and sent another.
const storeOn = (net) => netStorage({ here: net }); // no `home`: this page never kept anything before it knew two networks
const only = {};  // notes that aren't in storage (blocked, full, or another tab's is there): only this tab knows, while it is open
let latest = '';  // the id of this tab's newest send
function stored(net) { try { return JSON.parse(storeOn(net).getItem('open')); } catch { return null; } } // read again each time: another tab may have written it
const noteOn = (net) => only[net] ?? stored(net);
function keep(net, note) { // true when it is in storage, so that a reload finds it
  delete only[net]; const there = stored(net);
  if (there && there.id !== note.id) { only[net] = note; return false; } // another tab's: leave it there
  try { storeOn(net).setItem('open', JSON.stringify(note)); return true; } catch { only[net] = note; return false; } // blocked or full: this page sends all the same, unless `costs` is true
}
function wipe(net, id) { if (only[net]?.id === id) delete only[net]; if (stored(net)?.id === id) storeOn(net).removeItem('open'); } // this one send's, no other
window.addEventListener('storage', () => { // another tab started a send, or heard how it ended: its warning, and the numbers
  for (const net of Object.keys(only)) keep(net, only[net]); // its note may be gone: then there is room for ours, and a reload finds it
  if (showing) load(showing);
});

function draw() {
  const note = noteOn(showing);
  const text = busy && note?.id === latest ? '' : note?.text ?? ''; // still waiting for this one's answer: nothing is wrong yet
  $('leave').disabled = busy || !!note; $('open').hidden = !text; $('warn').textContent = text;
}
/** Everything on the page that belongs to one network. Say which one it is: a number without its network misleads. */
async function load(net) {
  showing = net; // not door.here: that changes only when onNetwork has finished
  $('where').textContent = labelOf(net); $('count').textContent = '…'; draw();
  const n = await readCount(contractOn(net)).catch(() => 'not known right now');
  if (net === showing) $('count').textContent = String(n); // a slow answer from the network we left is not this one's
}

// Two ways to change network (references/wire-it-in.md, part 2). This page can load the other network's data itself, so it does.
// Open it with ?reload to see the other way: leave onNetwork out, and the door reloads the page on the new network.
const reloads = query.has('reload');
const door = walletDoor($('door'), {
  list, sends, look: 'bare',
  here: startNetwork({ list }),
  onGuest: () => {},                       // reading works without a wallet, so there is nothing to start
  onConnected: () => { if (about) show(''); }, // whatever was wrong with the wallet isn't any more. A line about a send stays, and so does one that may be out: see draw()
  onUnlocked: () => { if (about === 'locked') show(''); }, // the same, for a 1AM that was locked. It can come right after a send that worked: keep that line
  beforeLeave: async ({ from }) => {       // the page on the other network doesn't know what happened here. The door takes this line along
    await new Promise((r) => { setTimeout(r); }); // a send that ended just now: let leave() below finish its line
    const note = noteOn(from); const last = note ? { net: from, text: note.text } : result; if (note) taken = note.id;
    result = null; return last ? { note: `${last.text.includes(labelOf(last.net)) ? '' : `On ${labelOf(last.net)}: `}${last.text}` } : undefined;
  },
  onNetwork: reloads ? undefined : ({ to }) => { show(''); load(to); },
  ...(real ? {} : { midnight: () => pretend.midnight }), // leave this line out: the door finds the real wallets itself
});
// A line about a wallet is old news once they let go of it ("Stop using 1AM", "Use another wallet"). onDisconnected can't do this alone: a
// Lace that is locked has stopped being ready already, so letting go of it tells the page nothing more. "Your pebble is on…" stays: still true.
$('door').addEventListener('click', () => { if (door.state.face === 'idle') { if (about) show(''); result = null; } });

async function leave() {
  if (busy || noteOn(showing)) return;
  if (Date.now() - landed < 1000) { landed = Date.now(); return; } // each press starts the second again
  const id = `${Date.now()}-${Math.random()}`; const newest = () => id === latest;
  busy = true; latest = id; result = null; draw(); show('');
  const from = door.here; const who = door.state.wallet?.id; // what they pressed for
  let asked = null; // the wallet this send goes to: they can let go of it, and take another, before it answers
  try {
    const g = await door.guard();          // right before: is the wallet there, unlocked, on this network?
    if (door.here !== from || door.state.wallet?.id !== who) { show('The wallet or the network changed after you pressed. Nothing was sent. Press again.', 'changed'); return; } // the guard can wait seconds for a slow wallet, and then speaks of the one the door has by now
    if (!g.ok) { show(g.text, g.code); return; } // the button stays on for everybody: this says what is missing
    asked = door.wallet; const api = door.api; // this send's own: the door can have another wallet, on another network, by the time it answers
    if (noteOn(from)) return;              // another tab's send is still out: draw() says so
    show(`Answer in ${asked.name}’s window, not on this page.`); // by name: they can have let go of it, and be looking at another
    await sends.run('pebble', async () => { // keep how it ended in here: the door waits for this before it moves or reloads the page
      const maybe = { id, text: `${mayStillLandText({ what: 'Your pebble', from })} You asked ${asked.name}.` };
      if (!keep(from, maybe) && costs) { delete only[from]; show('Your browser doesn’t let this page keep a note, so nothing was sent.', 'storage'); return; }
      await leavePebble(api, contractOn(from));
      await door.check();                  // the door looks first: a 1AM that moved says so only once, and the door needs to hear it
      const after = await guardSend({ here: from, api, list, wallet: asked.name }); // one call built and sent it: did that wallet move meanwhile?
      const moved = ['NetworkMoved', 'Disconnected'].includes(after.code); landed = Date.now();
      if (!moved) wipe(from, id); else if (newest()) keep(from, maybe); // also when the answer came after the five minutes below: now we do know
      if (newest()) {                      // a late answer says nothing over a newer send
        const text = moved ? '' : after.ok ? `Your pebble is on the ${labelOf(from)} shore${taken === id ? ' after all' : ''}.` : `${asked.name} said yes. Then it didn’t tell this page which network it is on, so look at the number of pebbles on ${labelOf(from)}.`;
        result = text ? { net: from, text } : null; show(text);
      }
      load(showing); door.refresh();       // your numbers, and the wallet's: in here, so a yes that came after the five minutes counts too. Not awaited: if your own numbers fail to load, that says nothing about the send
    }, { forMs: 300_000 });                // a wallet that never answers doesn't hold the page for ever
  } catch (e) {
    if (e.leaving) { show(e.message, 'leaving'); return; } // the page is changing network: nothing was started
    // Only for errors that came from the wallet or the send. door.explain() names the wallet the door has NOW: if that is another one, say which one was asked.
    const other = asked && door.state.wallet?.id !== asked.id;
    const said = other ? explain(e, { wallet: asked.name, walletKind: asked.kind, here: from, doing: 'send' }) : door.explain(e);
    if (said.kind === 'unsure') { show(''); keep(from, { id, text: said.text }); } else { wipe(from, id); show(said.text, said.kind); if (['moving', 'question', 'asking'].includes(door.state.face)) result = { net: from, text: said.text }; } // a no while the page is leaving, or about to: say it there too
  } finally { busy = false; draw(); }
}
$('leave').onclick = leave;
$('leave').addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }); // a held Enter key is one press
$('looked').onclick = () => { wipe(showing, noteOn(showing)?.id); load(showing); }; // only they can know: ask them
load(door.here);
// ---------------------------------------------------------------- end of your page
window.__door = door;
