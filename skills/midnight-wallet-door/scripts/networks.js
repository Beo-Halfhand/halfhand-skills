// The Midnight networks a page can follow. One table, read by net-follow.js, wallet-door.js and the self-test.
// Public values only: hosts, address prefixes, links. No keys, ever: a provider's key (a project id in a URL) is a server-side secret.
//
// Checked 2026-12-21 against Midnight's docs (https://docs.midnight.network/guides/networks-and-environments and
// https://docs.midnight.network/relnotes/network) and the DApp Connector API 4.1.0 typings. Endpoints move: re-read those two
// pages before you rely on a URL here. Midnight retired its public Preprod and mainnet indexer and node (Oct and Nov 2026), so
// they are null on purpose. Put your own in your list (your own node and indexer, or a keyed provider's behind your own server),
// or take the indexer the wallet gives you. Midnight's page named Blockfrost for Preprod on that day, but Blockfrost takes no new
// accounts and closes its Preprod service on 30 Dec 2026: don't build on it. ../references/deploy-per-network.md has the choices.

export const NETWORKS = Object.freeze({
  preview: Object.freeze({
    id: 'preview',
    label: 'Preview',
    test: true,
    addressPrefix: 'mn_addr_preview1',
    // 1AM's explorer (on Midnight's networks page) opens a Preview transaction by /tx/<hash> (seen 2026-12-09)
    explorerTx: 'https://explorer.1am.xyz/tx/',
    explorerHome: 'https://explorer.1am.xyz/?network=preview',
    faucet: 'https://faucet.preview.midnight.network/',
    indexer: 'https://indexer.preview.midnight.network/api/v4/graphql',
    indexerWs: 'wss://indexer.preview.midnight.network/api/v4/graphql/ws',
    node: 'wss://rpc.preview.midnight.network',
    color: '#5b8def', // the badge: blue
  }),
  preprod: Object.freeze({
    id: 'preprod',
    label: 'Preprod',
    test: true,
    addressPrefix: 'mn_addr_preprod1',
    explorerTx: 'https://preprod.midnightexplorer.com/transactions/',
    explorerHome: 'https://preprod.midnightexplorer.com/',
    faucet: 'https://faucet.preprod.midnight.network/',
    indexer: null, // no keyless public one: your own, or a keyed provider's behind your server
    indexerWs: null,
    node: null,
    color: '#c9a227', // gold
  }),
  // Known so a wallet on mainnet gets a plain sentence instead of a puzzle. Off: net-follow.js ignores it in any list.
  mainnet: Object.freeze({
    id: 'mainnet',
    label: 'Mainnet',
    test: false,
    addressPrefix: 'mn_addr1',
    explorerTx: null,
    explorerHome: null,
    faucet: null,
    indexer: null,
    indexerWs: null,
    node: null,
    color: '#d9534f', // red: real money
  }),
});

/** A wallet's network id as pages spell it: lower case, trimmed. Anything else ('undeployed', 'testnet', 'stagenet') comes back as it is. */
export function normalizeNetworkId(id) {
  const s = String(id ?? '').trim().toLowerCase();
  return s || null;
}

/** The network an address belongs to, from its bech32m prefix, or null. mn_addr1 is mainnet; the test networks add their name. */
export function networkOfAddress(address) {
  const a = String(address ?? '');
  for (const n of Object.values(NETWORKS)) if (n.id !== 'mainnet' && a.startsWith(n.addressPrefix)) return n.id;
  if (a.startsWith(NETWORKS.mainnet.addressPrefix)) return 'mainnet';
  return null;
}

export const labelOf = (id) => NETWORKS[id]?.label ?? (id ? String(id) : 'an unknown network');
