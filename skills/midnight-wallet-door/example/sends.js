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
const open = {};
const storeOn = (net) => netStorage({ here: net }); // no `home`: this page never kept anything before it knew two networks
function setOpen(net, text) { open[net] = text; try { if (text) storeOn(net).setItem('open', text); else storeOn(net).removeItem('open'); } catch { /* the copy has it */ } draw(); }
function openOn(net) { if (!(net in open)) { try { open[net] = storeOn(net).getItem('open') ?? ''; } catch { open[net] = ''; } } return open[net]; }

const kept = (net) => { try { return storeOn(net).getItem('open') ?? ''; } catch { return ''; } }; // what storage says now: another tab may have written it
const keep = (net, text) => { try { storeOn(net).setItem('open', text); } catch { /* blocked: then only this tab knows, and only while it is open */ } }; // not shown here: this tab is still waiting for the answer
window.addEventListener('storage', () => { if (busy) return; for (const net in open) delete open[net]; draw(); }); // another tab started a send, or heard how it ended

function draw() {
  const text = openOn(showing);
  $('leave').disabled = busy || !!text; $('open').hidden = !text; $('warn').textContent = text;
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
  if (busy || openOn(showing)) return;
  busy = true; draw(); show('');
  let from = door.here; let asked = false;
  try {
    const g = await door.guard();          // right before: is the wallet there, unlocked, on this network?
    if (!g.ok) { show(g.text); return; }   // the button stays on for everybody: this says what is missing
    from = door.here;
    if (kept(from)) { open[from] = kept(from); return; } // another tab's send is still out: draw() says so
    show('Answer in your wallet’s window, not on this page.');
    await sends.run('pebble', async () => { // keep how it ended in here: the door waits for this before it moves or reloads the page
      keep(from, mayStillLandText({ what: 'Your pebble', from })); asked = true;
      await leavePebble(door.api, contractOn(from));
      const after = await door.guard();    // one call built and sent it: did the wallet move meanwhile?
      if (['NetworkMoved', 'Disconnected'].includes(after.code)) { show(''); setOpen(from, mayStillLandText({ what: 'Your pebble', from })); return; }
      setOpen(from, '');                   // also when the answer came after the five minutes below: now we do know
      show(`Your pebble is on the ${labelOf(from)} shore.`);
    }, { forMs: 300_000 });                // a wallet that never answers doesn't hold the page for ever
    load(showing); door.refresh();         // your numbers, and the wallet's
  } catch (e) {
    if (e.leaving) { show(e.message); return; } // the page is changing network: nothing was started
    const said = door.explain(e);          // only for errors that came from the wallet or the send
    if (said.kind === 'unsure') { show(''); setOpen(from, said.text); } else { if (asked) setOpen(from, ''); show(said.text, said.kind); }
  } finally { busy = false; draw(); }
}
$('leave').onclick = leave;
$('looked').onclick = () => { setOpen(showing, ''); load(showing); }; // only they can know: ask them
load(door.here);
// ---------------------------------------------------------------- end of your page
window.__door = door;
