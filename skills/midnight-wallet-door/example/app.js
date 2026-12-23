// The demo: the door, wired the way references/wire-it-in.md says, next to a short tour that watches it.
import { startNetwork } from '../door/wallet-net.js';
import { setCss, walletDoor } from '../door/wallet-door.js';
import { startTour } from './tour.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const pretend = query.has('pretend') ? (await import('./pretend-wallet.js'), window.__pretend) : null;
setCss('../door/wallet-door.css');

// ---- the wiring: this is all a page needs ----
const LIST = { name: 'This page', default: 'preview', play: ['preview', 'preprod'], read: [] };
const door = walletDoor($('door-host'), {
  list: LIST,
  here: startNetwork({ list: LIST }),
  sends: false,                                              // this page only looks. A page that sends leaves this out
  onConnected: ({ api }) => { tour.saw('ready', { api }); },   // your page starts here: door.api is ready to use now
  onDisconnected: ({ reason }) => { tour.saw('gone', { reason }); },
  onHoldings: ({ text }) => { tour.saw('holds', { text }); },
  onGuest: () => { tour.saw('guest'); },                      // your page carries on without a wallet
  onNetwork: ({ to }) => { document.documentElement.dataset.network = to; }, // load that network's data here, no reload needed
  ...(pretend ? { midnight: () => pretend.midnight } : {}),
});
// ---- end of the wiring ----

const tour = startTour($('tour'), { door, pretend });
const looks = $('look').querySelectorAll('button');
for (const b of looks) b.onclick = () => { door.look = b.dataset.look; for (const x of looks) x.setAttribute('aria-pressed', String(x === b)); };
if (pretend) {
  $('practice').hidden = false; $('offer').hidden = true;
  if (!query.has('auto')) (await import('./pretend-hand.js')).show($('hand'), pretend, () => door.state.wallet?.kind ?? tour.wallet()?.kind ?? null);
}
window.__tour = tour;
window.__door = door; // so the page's own checks can ask it what it says
