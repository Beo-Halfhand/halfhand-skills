#!/usr/bin/env node
// sim-test.mjs: registers NIGHT and pays a fee with dust-wallet.mjs's own code, on the wallet SDK's in-memory ledger.
//   node sim-test.mjs          no network, no faucet, no funds; under a minute
// What it shows: the two sending commands build, sign and balance transactions that a Ledger 9 ledger accepts, the dry
// runs send nothing, and the fee comes out of DUST. What it can't show: real proofs (the simulator erases them), the
// node, the indexer, the faucet and real timings. Opening, saving, the lock, the send itself and pending.json are replaced
// here, and every transaction is answered as landed; self-test covers the send guard. After the first send the wallet is
// taken as synced (see below). Wiring after midnight-wallet's packages/facade/test/utils/helpers.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Effect, Either, Scope, Exit } from 'effect';
import { firstValueFrom, filter, map } from 'rxjs';
import * as W from '@midnightntwrk/wallet-sdk';
import * as ledger from '@midnightntwrk/ledger-v9';
import { CustomShieldedWallet } from '@midnightntwrk/wallet-sdk-shielded';
import * as S2 from '@midnightntwrk/wallet-sdk-shielded/v2';
import { CustomDustWallet } from '@midnightntwrk/wallet-sdk-dust-wallet';
import * as D2 from '@midnightntwrk/wallet-sdk-dust-wallet/v2';
import { CustomUnshieldedWallet, createKeystore, PublicKey } from '@midnightntwrk/wallet-sdk-unshielded-wallet';
import * as U2 from '@midnightntwrk/wallet-sdk-unshielded-wallet/v2';
import { NoOpTransactionHistoryStorage, ProtocolVersion, WalletTransaction } from '@midnightntwrk/wallet-sdk-abstractions';
import { makeV9SimulatorSubmissionService } from '@midnightntwrk/wallet-sdk-capabilities/submission';
import { makeV9SimulatorProvingServiceEffect } from '@midnightntwrk/wallet-sdk-capabilities/proving';
import { V9 } from '@midnightntwrk/wallet-sdk-capabilities/simulation';
import { makeV9SimulatorBlockDataFetcher } from '@midnightntwrk/wallet-sdk-capabilities/validation';
import { feeOverhead, feeTest, filesOf, registerDust } from './dust-wallet.mjs';

const run = Effect.runPromise, networkId = 'undeployed', NIGHT = 5_000_000_000n; // one faucet drop: 5,000 tNIGHT
const scope = await run(Scope.make()), scoped = (e) => run(Scope.extend(e, scope));
let ok = 0, failed = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}: ${e?.message ?? e}${e?.cause ? ` (${e.cause?.message ?? e.cause})` : ''}`); } };
const must = (x, m) => { if (!x) throw new Error(m); };

// A throwaway wallet, made here and gone when the test ends.
const seeds = W.WalletSeeds.fromMasterSeed(crypto.getRandomValues(new Uint8Array(32)));
const ks = createKeystore({ kind: 'schnorr', secret: seeds.unshielded }, networkId);
const simulator = await scoped(V9.Simulator.init({
  networkId, genesisTime: new Date(Date.now() - 600_000), blockProducer: V9.immediateBlockProducer(),
  genesisMints: [{ type: 'unshielded', tokenType: ledger.nativeToken().raw, amount: NIGHT, recipient: ledger.addressFromKey(ks.getPublicKey()), verifyingKey: ks.getPublicKey() }],
}));
const config = { simulator, networkId, costParameters: { additionalFeeOverhead: feeOverhead(), feeBlocksMargin: 5 }, txHistoryStorage: new NoOpTransactionHistoryStorage(), indexerClientConnection: { indexerHttpUrl: 'http://127.0.0.1:9' } };
const Shielded = CustomShieldedWallet(config, new S2.V2Builder().withDefaultTransactionType().withSync(S2.Sync.makeSimulatorSyncService, S2.Sync.makeSimulatorSyncCapability).withSerializationDefaults().withTransactingDefaults().withCoinsAndBalancesDefaults().withTransactionHistory(S2.TransactionHistory.makeSimulatorTransactionHistoryService).withKeysDefaults().withStartAuxDefaults().withCoinSelectionDefaults());
const Dust = CustomDustWallet(config, new D2.V2Builder().withDefaultTransactionType().withSync(D2.SyncService.makeSimulatorSyncService, D2.SyncService.makeSimulatorSyncCapability).withSerializationDefaults().withTransactingDefaults().withCoinsAndBalancesDefaults().withTransactionHistory(D2.TransactionHistory.makeSimulatorTransactionHistoryService).withKeysDefaults().withStartAuxDefaults().withCoinSelectionDefaults());
const Unshielded = CustomUnshieldedWallet(config, new U2.V2Builder().withSync(U2.Sync.makeSimulatorSyncService, U2.Sync.makeSimulatorSyncCapability).withSerializationDefaults().withTransactingDefaults().withSigningDefaults().withCoinsAndBalancesDefaults().withKeysDefaults().withCoinSelectionDefaults().withTransactionHistoryDefaults());
const prover = makeV9SimulatorProvingServiceEffect(), sender = makeV9SimulatorSubmissionService('InBlock')({ simulator });
const all = ProtocolVersion.epochOf(ProtocolVersion.MinSupportedVersion, ProtocolVersion.MinSupportedVersion);
let status = 'SUCCESS', sent = 0, spent = 0n; // transactions, and the DUST the last one declared
// There is no indexer here, and the SDK says so on every poll: keep those lines out of the output.
const lines = [], said = (re) => lines.some((l) => re.test(l)), print = console.log; console.log = (...a) => { const l = String(a[0]); lines.push(l); if (!/^timestamp=.*(Could not ask the indexer about a transaction|Failed to record dust tx-history section)/s.test(l)) print(...a); };
const facade = await W.WalletFacade.init({
  configuration: { ...config, forks: { v9: ProtocolVersion.MinSupportedVersion }, relayURL: new URL('ws://unused') },
  shielded: () => Shielded.startWithSecretKeys(ledger.ZswapSecretKeys.fromSeed(seeds.shielded)),
  unshielded: () => Unshielded.startWithPublicKey(PublicKey.fromKeyStore(ks)),
  dust: () => Dust.startWithSecretKey(ledger.DustSecretKey.fromSeed(seeds.dust), ledger.LedgerParameters.initialParameters().dust),
  provingService: () => ({ prove: (tx) => run(prover.prove(tx)) }),
  submissionService: () => ({ submitTransaction: (tx, until) => { sent++; return run(sender.submitTransaction(Either.getOrThrow(WalletTransaction.unwrapWithin(tx, all)), until ?? 'InBlock')); }, close: () => run(sender.close()) }),
  fetchBlockData: () => makeV9SimulatorBlockDataFetcher(simulator),
  clock: () => ({ now: () => Effect.runSync(simulator.query((s) => s.currentTime)) }),
});
await facade.start(seeds);
// The simulator moves the NIGHT side's applied position and not its highest one, so isSynced turns false after the first
// transaction. From then on every state here is the ledger's latest: call it synced.
const wallet = new Proxy(facade, { get: (w, k) => (k === 'state' ? () => w.state().pipe(map((s) => (sent ? Object.create(s, { isSynced: { value: true } }) : s))) : typeof w[k] === 'function' ? w[k].bind(w) : w[k]) });
const state = (when) => firstValueFrom(wallet.state().pipe(filter(when)));

// The simulator's transactions carry no proofs, so they are read back with the markers for that.
const Transaction = { deserialize: (_a, _b, _c, bytes) => ledger.Transaction.deserialize('signature', 'no-proof', 'no-binding', bytes) };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dust-wallet-sim-')), files = filesOf('sim', root); fs.mkdirSync(files.dir, { recursive: true });
const c = { network: networkId };
const io = { submit: async (_c, _w, tx) => { spent = 0n; for (const [, i] of Transaction.deserialize('', '', '', tx.serialize()).intents ?? []) for (const s of i.dustActions?.spends ?? []) spent += s.vFee; await wallet.submitTransaction(tx); return `sim-${sent}`; }, landed: async () => ({ hash: 'simulated', height: await run(simulator.query((s) => Number(s.currentBlock?.number ?? 0))), status, fee: null }) };
const open = async () => ({ wallet, W, L: { ...ledger, unshieldedToken: ledger.unshieldedToken, Transaction }, ks, files, open: null, save: async () => {}, synced: await state((s) => s.isSynced && s.unshielded.availableCoins.length > 0) });

try {
  await t('the wallet sees one faucet drop, not registered', async () => { const s = (await open()).synced; must(s.unshielded.availableCoins.every((x) => !x.meta.registeredForDustGeneration), 'registered already'); });
  await run(simulator.fastForward(600n)); // the coin is ten minutes old
  await t('dust (dry run) sends nothing', async () => { await registerDust(await open(), c, false, io); must(sent === 0, `${sent} sent`); must(said(/registration fee about [\d.]*[1-9]/) && said(/dry run: nothing sent/), 'no fee shown'); });
  await t('fee-test before registering is refused, nothing sent', async () => { let m = ''; await feeTest(await open(), c, true, io).catch((e) => { m = e.message; }); must(/no spendable DUST/.test(m) && sent === 0, m || 'accepted'); });
  await t('dust --send registers the coin in one transaction and DUST shows', async () => { await registerDust(await open(), c, true, io); must(sent === 1, `${sent} sent`); const s = await state((x) => x.dust.balance(new Date()) > 0n); must(s.unshielded.availableCoins.length === 1 && s.unshielded.availableCoins[0].meta.registeredForDustGeneration, 'not registered'); });
  await t('dust --send again: nothing to send', async () => { await registerDust(await open(), c, true, io); must(sent === 1, `${sent} sent`); });
  await t('fee-test (dry run) sends nothing and keeps the NIGHT free', async () => { await feeTest(await open(), c, false, io); must(sent === 1, `${sent} sent`); must(said(/fee about [\d.]*[1-9]/), 'no fee shown'); const s = await state((x) => x.isSynced); must(Array.isArray(s.unshielded.pendingCoins) && !s.unshielded.pendingCoins.length, 'coins left booked'); });
  await t('fee-test --send: one transaction, 1 tNIGHT to itself, NIGHT unchanged, a fee above the overhead paid in DUST', async () => {
    const at = new Date(Date.now() + 60_000), before = (await open()).synced.dust.balance(at);
    await feeTest(await open(), c, true, io); must(sent === 2, `${sent} sent`);
    const s = await state((x) => x.isSynced && !x.unshielded.pendingCoins?.length);
    must(s.unshielded.balances[ledger.unshieldedToken().raw] === NIGHT, 'NIGHT changed'); must(s.unshielded.availableCoins.some((x) => x.utxo.value === 1_000_000n), 'no 1 tNIGHT coin came back'); must(spent > feeOverhead(), `DUST declared: ${spent}`); must(before - s.dust.balance(at) >= spent, 'DUST did not go down by the fee');
  });
  await t('fee-test --send again: nothing sent, the first one is shown', async () => { await feeTest(await open(), c, true, io); must(sent === 2, `${sent} sent`); must(said(/already landed: nothing sent/), 'did not say so'); });
  await t('fee-test --send --again: sends one more', async () => { await feeTest(await open(), c, true, io, true); must(sent === 3, `${sent} sent`); });
  await t('a fee test that lands and fails: no FEE PAID, and the next --send is not blocked by it', async () => {
    fs.rmSync(files.sent); lines.length = 0; status = 'FAILURE'; let m = ''; await feeTest(await open(), c, true, io).catch((e) => { m = e.message; });
    must(/landed as FAILURE/.test(m) && !said(/FEE PAID/) && sent === 4, m || 'counted as paid'); status = 'SUCCESS'; await feeTest(await open(), c, true, io); must(sent === 5 && said(/FEE PAID/), `${sent} sent`);
  });
} finally { await wallet.stop().catch(() => {}); await run(Scope.close(scope, Exit.void)); fs.rmSync(root, { recursive: true, force: true }); }
console.log(`sim-test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
