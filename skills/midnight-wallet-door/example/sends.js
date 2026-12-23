// A whole page that sends: the guard, the send, what to say when it fails, and storage per network (references/wire-it-in.md, 1 to 4).
// Copy the parts between the lines. The wallets and the contract here are pretend. With ?real it asks your own wallet instead, to sign two
// words: that is how references/wallet-checklist.md tests a lock. The contract stays pretend, so nothing is ever sent.
import { inFlight, labelOf, mayStillLandText, netStorage, startNetwork } from '../door/wallet-net.js';
import { walletDoor } from '../door/wallet-door.js';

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
let showing = null; // the network the page's own numbers are for
let busy = false;   // one send at a time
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
function keep(net, note) {
  delete only[net]; const there = stored(net);
  if (there && there.id !== note.id) { only[net] = note; return; } // another tab's: leave it there
  try { storeOn(net).setItem('open', JSON.stringify(note)); } catch { only[net] = note; }
}
function wipe(net, id) { if (only[net]?.id === id) delete only[net]; if (stored(net)?.id === id) storeOn(net).removeItem('open'); } // this one send's, no other
window.addEventListener('storage', () => draw()); // another tab started a send, or heard how it ended

function draw() {
  const note = noteOn(showing);
  const text = busy && note?.id === latest ? '' : note?.text ?? ''; // still waiting for this one's answer: nothing is wrong yet
  $('leave').disabled = busy || !!note; $('open').hidden = !text; $('warn').textContent = text;
}
/** Everything on the page that belongs to one network. Say which one it is: a number without its network misleads. */
async function load(net) {
  showing = net; // not door.here: that changes only when onNetwork has finished
  $('where').textContent = labelOf(net); $('count').textContent = '…'; draw();
  const n = await readCount(contractOn(net));
  if (net === showing) $('count').textContent = String(n); // a slow answer from the network we left is not this one's
}

// Two ways to change network (references/wire-it-in.md, part 2). This page can load the other network's data itself, so it does.
// Open it with ?reload to see the other way: leave onNetwork out, and the door reloads the page on the new network.
const reloads = query.has('reload');
const door = walletDoor($('door'), {
  list, sends, look: 'bare',
  here: startNetwork({ list }),
  onGuest: () => {},                       // reading works without a wallet, so there is nothing to start
  onConnected: () => show(''),             // whatever was wrong with the wallet isn't any more. A send that may be out stays: see draw()
  onUnlocked: () => { if (about === 'locked') show(''); }, // the same, for a 1AM that was locked. It can come right after a send that worked: keep that line
  onNetwork: reloads ? undefined : ({ to }) => { show(''); load(to); },
  ...(real ? {} : { midnight: () => pretend.midnight }), // leave this line out: the door finds the real wallets itself
});

async function leave() {
  if (busy || noteOn(showing)) return;
  const id = `${Date.now()}-${Math.random()}`; const newest = () => id === latest;
  busy = true; latest = id; draw(); show('');
  let from = door.here;
  try {
    const g = await door.guard();          // right before: is the wallet there, unlocked, on this network?
    if (!g.ok) { show(g.text); return; }   // the button stays on for everybody: this says what is missing
    from = door.here;
    if (noteOn(from)) return;              // another tab's send is still out: draw() says so
    show('Answer in your wallet’s window, not on this page.');
    await sends.run('pebble', async () => { // keep how it ended in here: the door waits for this before it moves or reloads the page
      const maybe = { id, text: mayStillLandText({ what: 'Your pebble', from }) };
      keep(from, maybe);
      await leavePebble(door.api, contractOn(from));
      const after = await door.guard();    // one call built and sent it: did the wallet move meanwhile?
      const moved = ['NetworkMoved', 'Disconnected'].includes(after.code);
      if (!moved) wipe(from, id); else if (newest()) keep(from, maybe); // also when the answer came after the five minutes below: now we do know
      if (newest()) show(moved ? '' : `Your pebble is on the ${labelOf(from)} shore.`); // a late answer says nothing over a newer send
      draw();
    }, { forMs: 300_000 });                // a wallet that never answers doesn't hold the page for ever
    load(showing); door.refresh();         // your numbers, and the wallet's
  } catch (e) {
    if (e.leaving) { show(e.message); return; } // the page is changing network: nothing was started
    const said = door.explain(e);          // only for errors that came from the wallet or the send
    if (said.kind === 'unsure') { show(''); keep(from, { id, text: said.text }); } else { wipe(from, id); show(said.text, said.kind); }
  } finally { busy = false; draw(); }
}
$('leave').onclick = leave;
$('looked').onclick = () => { wipe(showing, noteOn(showing)?.id); load(showing); }; // only they can know: ask them
load(door.here);
// ---------------------------------------------------------------- end of your page
window.__door = door;
