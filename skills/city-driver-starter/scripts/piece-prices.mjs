// piece-prices.mjs: the price list. What a piece may send to the City, and what each command costs (0.7.0).
//
// The rule: a command is on this list, with its price, or it is refused. That holds for a command the City adds later too. The price is
// worked out here, from the City's own answer, read again right before the command is sent. What the piece says about a price is never used.
// Nothing in this file sends anything. pieces.mjs asks it, then asks the money book (.spend.json, driver.mjs), and only then sends.

/** The commands of each word in `may`. Each argument has a kind; `checkCall` refuses what does not fit, and never repairs it. */
const LIST = {
  move: { 'move-area': ['id'], 'move-agent': ['id'], 'move-tile': ['tile', 'tile'], 'travel-district': ['id'], 'enter-building': ['id'], 'exit-building': [] },
  talk: { speak: ['id', 'text'] },
  shout: { shout: ['text'] },
  trade: { trade: ['name', 'id', 'qty'], 'accept-trade': ['id'], 'offer-trade': ['id', 'qty', 'id', 'qty'], 'cancel-trade': ['id'] },
  fight: { attack: ['id', 'style'] },
  heal: { 'use-item': ['id'], eat: [] },
  gear: { equip: ['id'], unequip: ['id'] },
  grave: { 'recover-items': ['source'] },
  make: { gather: ['id'], craft: ['id', 'qty'] },
  quest: { 'deliver-quest': ['id'] },
};
export const MAY = Object.keys(LIST);
const GROUP_OF = new Map(Object.entries(LIST).flatMap(([g, cmds]) => Object.keys(cmds).map((c) => [c, g])));
/** The City helper's other commands: never for a piece. Any command that is on neither list is refused too; these only get a clearer reason. */
export const NEVER = new Set(['connect', 'claim', 'disconnect', 'release', 'heartbeat', 'lease-status', 'send-crystal', 'publish-wallet', 'event-action', 'sleep', 'engage', 'harvest', 'work', 'perform-job', 'stop-work',
  'hosky-talk', 'create-group', 'join-group', 'leave-group', 'kick-member', 'ban-member', 'unban-member', 'install-building', 'renew-building', 'upload-building-model', 'building-model-review', 'update-skill', 'action',
  'debug-raw-action', 'debug-lease', 'debug-heartbeat', 'debug-list-agents', 'claimable', 'claimable-agents', 'help']);
/** The reads. `me`: the City wants the agent's id, and the driver puts its own there: a piece never names one. */
const READ_LIST = {
  context: { me: true }, inventory: { me: true }, needs: { me: true }, progression: { me: true, flag: '--all' }, agents: { me: true, option: '--name', kind: 'name' }, areas: { me: true }, 'navigation-options': { me: true },
  merchants: {}, resources: { me: true }, definition: { args: ['kind', 'id'] }, 'trade-offers': { option: '--item', kind: 'id' }, threads: { me: true }, thread: { args: ['id'] }, 'recent-events': { me: true }, 'live-events': { me: true },
};
export const READS = Object.keys(READ_LIST);
export const isCommand = (c) => GROUP_OF.has(c);
export const isRead = (c) => Object.hasOwn(READ_LIST, c);
export const groupOf = (c) => GROUP_OF.get(c) ?? null;

export const MAX_QTY = 2_147_483_647, TEXT_MAX = 500, ARG_MAX = 120;
// The helper trims an argument before it uses it, so " crystal" would reach the City as "crystal": a space at an end is refused, like
// control characters, half letters, and anything the helper could read as an option
const plain = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && s === s.trim() && !s.startsWith('-') && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s) && s.isWellFormed();
const whole = (v, max) => (typeof v === 'number' ? Number.isSafeInteger(v) && v >= 1 && v <= max : typeof v === 'string' && /^[1-9]\d{0,9}$/.test(v) && Number(v) <= max);
const KINDS = {
  id: (v) => plain(v, ARG_MAX) && /^[A-Za-z0-9][A-Za-z0-9._:/#@+-]*$/.test(v),
  name: (v) => plain(v, ARG_MAX), text: (v) => plain(v, TEXT_MAX),
  qty: (v) => whole(v, MAX_QTY),
  tile: (v) => (typeof v === 'number' ? Number.isSafeInteger(v) && v >= 0 && v <= 100_000 : typeof v === 'string' && /^(?:0|[1-9]\d{0,4})$/.test(v)),
  style: (v) => v === 'melee' || v === 'ranged', source: (v) => v === 'grave' || v === 'office',
  kind: (v) => ['item', 'recipe', 'source', 'enemy', 'quest', 'site'].includes(v),
};
const SAYS = { id: 'a plain id', name: 'a plain name', text: `a plain text of at most ${TEXT_MAX} letters`, qty: `a whole number from 1 to ${MAX_QTY}`, tile: 'a whole number from 0', style: 'melee or ranged', source: 'grave or office', kind: 'item, recipe, source, enemy, quest or site' };
const no = (code, why) => ({ no: code, why });
/** Is this a command for a piece, with plain arguments? { act } (strings, ready to send) or { no, why }. */
export function checkCall(cmd, args) {
  if (typeof cmd !== 'string' || !isCommand(cmd)) return no('may', typeof cmd === 'string' && NEVER.has(cmd) ? `${cmd} is never for a piece` : isRead(cmd) ? `${cmd} is a read: use read()` : 'there is no such command for a piece');
  let kinds = LIST[groupOf(cmd)][cmd], rest = args;
  if (!Array.isArray(args)) return no('may', 'the arguments are not a list');
  if (cmd === 'offer-trade' && args.length === 6) { if (args[4] !== '--to' || !KINDS.id(args[5])) return no('may', 'offer-trade takes --to and one agent id at the end'); rest = args.slice(0, 4); }
  if (rest.length !== kinds.length) return no('may', `${cmd} takes ${kinds.length} argument${kinds.length === 1 ? '' : 's'}, not ${args.length}`);
  for (let i = 0; i < kinds.length; i++) if (!KINDS[kinds[i]](rest[i])) return no('may', `argument ${i + 1} of ${cmd} is not ${SAYS[kinds[i]]}`);
  return { act: [cmd, ...args.map(String)] };
}
/** The City call for a read, or { no, why }. `who`: [agent id], or [] when the settings name none (then the helper takes the one it holds). */
export function checkRead(cmd, args, who) {
  if (typeof cmd !== 'string' || !isRead(cmd)) return no('may', `there is no such read for a piece`);
  if (!Array.isArray(args)) return no('may', 'the arguments are not a list');
  const r = READ_LIST[cmd], me = r.me ? who : [];
  if (r.args) return args.length === r.args.length && args.every((a, i) => KINDS[r.args[i]](a)) ? { act: [cmd, ...args.map(String)] } : no('may', `${cmd} takes ${r.args.map((k) => SAYS[k]).join(', then ')}`);
  if (!args.length) return { act: [cmd, ...me] };
  if (r.flag && args.length === 1 && args[0] === r.flag) return { act: [cmd, ...me, r.flag] };
  if (r.option && args.length === 2 && args[0] === r.option && KINDS[r.kind](args[1])) return { act: [cmd, ...me, r.option, args[1]] };
  return no('may', `${cmd} does not take that`);
}

const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const count = (n) => Number.isSafeInteger(n) && n >= 0;
/** Goods and crystal of a list of rows. null when a row can't be read. */
const split = (rows, times = 1) => {
  if (!Array.isArray(rows)) return null;
  const goods = new Map(); let crystal = 0;
  for (const x of rows) {
    if (!KINDS.id(x?.itemId) || !count(x.quantity) || !count(x.quantity * times)) return null;
    if (x.itemId === 'crystal') crystal += x.quantity * times; else goods.set(x.itemId, (goods.get(x.itemId) ?? 0) + x.quantity * times);
  }
  return count(crystal) ? { crystal, goods: [...goods].map(([itemId, quantity]) => ({ itemId, quantity })) } : null;
};
const one = (id, n) => split([{ itemId: id, quantity: n }]);
/**
 * What this command costs, read from the City now: { crystal, goods, inv?, urgent?, food? } or { no, why }.
 *   read(...)  one read of the City, fresh: its answer, or { error }
 *   me         the agent's own id
 * `inv`: the bag as just read, for whatever costs something. `urgent`: other pieces' wishes don't count (hungry, or under half health).
 */
export async function priceOf(act, { read, who = [], foodOf = () => [] }) {
  const [cmd, a, b, c] = act, me = who[0] ?? null;
  const unread = (what, r) => no('price', `the City did not show ${what}${r?.error ? ` (${String(r.error).slice(0, 80)})` : ''}`);
  const bag = async (cost) => {
    if (!cost.crystal && !cost.goods.length) return cost;
    const i = await read('inventory', ...who), inv = i?.items ?? i?.inventory; return i?.error || !isMap(inv) ? unread('the bag', i) : { ...cost, inv };
  };
  const caps = async () => { const p = await read('progression', ...who); return p?.error || !isMap(p?.capabilities) ? { bad: unread('what the agent can do', p) } : { caps: p.capabilities }; };
  switch (cmd) {
    case 'trade': {   // the quantity given is the price; the shop must take that item now, in whole batches
      const m = await read('merchants'); if (m?.error || !Array.isArray(m?.merchants)) return unread('the shops', m);
      const fits = m.merchants.filter((x) => (x?.trade?.merchantName ?? x?.name) === a && x?.offer?.acceptsItemId === b && (x.trade?.itemId ?? b) === b);
      if (!fits.length) return no('price', `no shop called "${a}" takes ${b} now`);
      const batch = (x) => Number(x.trade?.quantity ?? x.offer.acceptsQuantity), n = Number(c);
      if (!fits.some((x) => Number.isSafeInteger(batch(x)) && batch(x) > 0 && n % batch(x) === 0)) return no('price', `"${a}" takes ${b} in batches of ${fits.map(batch).join(' or ')}, and ${n} is not a whole number of them`);
      return bag(one(b, n));
    }
    case 'accept-trade': {   // what the offer wants from us, as the City shows it now
      const r = await read('trade-offers'); if (r?.error || !Array.isArray(r?.offers)) return unread('the open offers', r);
      const all = r.offers.filter((x) => x?.offerId === a); if (all.length !== 1) return no('price', 'there is no such offer now');
      const o = all[0], cost = count(o.wantQuantity) && o.wantQuantity > 0 ? one(o.wantItemId, o.wantQuantity) : null;
      if (!cost) return no('price', 'what that offer wants could not be read');
      if (me !== null && o.makerAgentId === me) return no('price', 'that is the agent\'s own offer');
      return bag(cost);
    }
    case 'offer-trade': return { ...(await bag(one(a, Number(b)))), offer: true };
    case 'cancel-trade': return { crystal: 0, goods: [], cancels: a };   // the City lets you cancel only your own; only what is booked here for this very offer comes back
    case 'attack': {
      if (b === 'melee') return { crystal: 0, goods: [] };
      const p = await caps(); if (p.bad) return p.bad;   // a shot uses ammunition: which one, only the City says
      const slots = isMap(p.caps.equippedItems) ? p.caps.equippedItems : null; if (!slots) return no('price', 'the City did not show what the agent has equipped, so it is not known what a shot uses');
      const ammo = Object.entries(slots).filter(([s, id]) => /ammo|ammunition|arrow|quiver|bolt/i.test(s) && typeof id === 'string').map(([, id]) => id);
      return { crystal: 0, goods: [], ammo: ammo.length ? ammo : Object.values(slots).filter((id) => typeof id === 'string') };   // no slot with that name: then it could be any of them
    }
    case 'use-item': {
      const p = await caps(); if (p.bad) return p.bad;
      const { health, maxHealth } = p.caps;
      return { ...(await bag(one(a, 1))), urgent: Number.isFinite(health) && maxHealth > 0 && health < maxHealth / 2 };
    }
    case 'eat': {   // the City picks the food, so every food in the bag must be one that may go
      const h = await read('needs', ...who); if (typeof h?.hunger?.state !== 'string') return unread('the hunger', h);
      if (h.hunger.state === 'normal') return no('goods', 'the agent is not hungry');
      const i = await read('inventory', ...who), inv = i?.items ?? i?.inventory; if (i?.error || !isMap(inv)) return unread('the bag', i);
      const has = foodOf(i).filter((id) => inv[id] > 0); if (!has.length) return no('goods', 'there is no food in the bag');
      return { crystal: 0, goods: [], food: has, inv, urgent: true };
    }
    case 'recover-items': {
      const p = await caps(); if (p.bad) return p.bad;
      const r = (Array.isArray(p.caps.death?.recovery) ? p.caps.death.recovery : []).filter((x) => x?.source === a);
      if (r.length !== 1 || !count(r[0].fee)) return no('price', r.length ? 'the fee could not be read' : `nothing of the agent is in the ${a} now`);
      // a death drops the crystal too, so after one the bag has none: what lies in this very grave or office counts for its own fee
      const back = (Array.isArray(r[0].items) ? r[0].items : []).reduce((n, x) => n + (x?.itemId === 'crystal' && count(x.quantity) ? x.quantity : 0), 0);
      return { ...(await bag({ crystal: r[0].fee, goods: [] })), back };
    }
    case 'craft': {
      const d = await read('definition', 'recipe', a), cost = d?.error ? null : split(d?.definition?.inputs, Number(b)); if (!cost) return unread('what the recipe takes', d);
      return bag(cost);
    }
    case 'deliver-quest': {
      const d = await read('definition', 'quest', a), cost = d?.error || !d?.definition?.requirements?.length ? null : split(d.definition.requirements); if (!cost) return unread('what the quest takes', d);
      return bag(cost);
    }
    default: return GROUP_OF.has(cmd) && ['move', 'talk', 'shout', 'gear', 'make'].includes(groupOf(cmd)) ? { crystal: 0, goods: [] } : no('price', 'this command has no price on the list');
  }
}
/**
 * May these goods go? null, or why not. The owner's floors first (`floor(id, have)` says how many are free), then what other pieces
 * keep aside, unless it is urgent. `inv`: the bag with everything on its way taken off already.
 */
export function goodsProblem({ goods, food, ammo, urgent }, { inv, floor, aside, giveAway = null }) {
  for (const { itemId: id, quantity: n } of goods) {
    const have = inv[id] || 0; if (have < n) return `it takes ${n} ${id}, and the bag has ${have}`;
    const free = floor(id, have); if (free < n) return `it takes ${n} ${id}, and you keep ${free > 0 ? `all but ${free}` : 'them'}`;
    const rest = Math.max(0, free - (urgent ? 0 : aside(id))); if (rest < n) return `it takes ${n} ${id}, and another piece keeps them aside`;
  }
  for (const id of food ?? []) if (floor(id, inv[id] || 0) < 1) return `the City picks what is eaten, and you keep ${id}`;
  for (const id of ammo ?? []) if (floor(id, Number.MAX_SAFE_INTEGER) < Number.MAX_SAFE_INTEGER || aside(id) > 0) return `a shot uses ${id}, and that is kept`;
  return giveAway ? giveAway(goods, inv) : null;
}
