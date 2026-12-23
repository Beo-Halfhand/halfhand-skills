// Three looks, each as three live doors: not connected, connected, and "you switched networks". Every door has its own pretend wallets.
import { setCss, walletDoor } from '../door/wallet-door.js';

setCss('../door/wallet-door.css');
const LIST = { name: 'This page', default: 'preview', play: ['preview', 'preprod'], read: [] };
const SHOWS = [['Not connected', null], ['Connected', '1am'], ['You switched networks', 'lace']];
const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => { setTimeout(r, 30); }); };
const all = [];

async function one(look, host, [title, kind], n) {
  const { pretend } = await import(`./pretend-wallet.js?${n}`);
  pretend.reset(); pretend.auto = true; pretend.flip('lace', 'preview');
  const cell = document.createElement('div'); const h = document.createElement('h3'); h.textContent = title; cell.append(h); host.append(cell);
  const door = walletDoor(cell, { list: LIST, here: 'preview', sends: false, midnight: () => pretend.midnight, storage: box(), onGuest() {}, onNetwork() { document.cookie = 'mn_net=; Max-Age=0; Path=/'; } });
  door.el.dataset.look = look;
  const flip = async () => { const k = door.state.wallet?.kind ?? kind; pretend.flip(k, pretend.state[k].net === 'preview' ? 'preprod' : 'preview'); await door.check(); };
  if (kind) {
    door.connect(kind === 'lace' ? 'io.lace.wallet' : 'com.midnight.1am'); await until(() => door.state.connected);
    if (kind === 'lace') { await until(() => /holds/.test(door.state.sub)); await flip(); }
    const b = document.createElement('button'); b.type = 'button'; b.className = 'try'; b.textContent = 'Switch this wallet’s network'; b.onclick = flip; cell.append(b);
  }
  all.push({ look, title, door, pretend });
}
let n = 0;
for (const s of document.querySelectorAll('.look')) for (const show of SHOWS) await one(s.dataset.of, s.querySelector('.three'), show, n += 1);
window.__looks = all;
document.documentElement.dataset.ready = '1';
