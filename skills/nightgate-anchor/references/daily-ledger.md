# Daily ledger: anchor an agent's day, unattended

We ran this pattern nightly on preprod from October to early November 2026, on the library path, before ledger 9. It has not run on nightgate-tx 0.28.0. Then, an attest landed about 45 s after its build began and the content root took about 40 s more.

Goal: every night the agent anchors a record of its day. Anyone can later check the whole record, or one field of it, against the chain.

## The record
Whole numbers only, fixed field list. Example (an agent in a game):
`xpTotal, xp_<each skill>, contractsCompleted, rank<Board>...`
Write the list once as `FIELDS` and never reorder it: the order defines the tree.

## Steps
1. **Lock:** take an exclusive lock file (e.g. `ledger.lock`, created with `O_EXCL`; remove it on exit, and treat one older than a few hours as stale). A second run that finds the lock exits at once.
2. **Guard:** read your receipts file (`receipts.jsonl`). If today's date already has `ok: true`, log `already anchored for <date>` and exit 0, one per day.
3. **Build the record** from the agent's own read-only data.
4. **Prepare:** `prepareDocumentProof(record, FIELDS.map(f => ({ field: f, kind: "uint", scale: 1 })))` → `{ payloadHash, contentRoot, schemaId, salts }`. This call sends the whole record to ODATANO's gateway, which computes the salts. Save the full result (with salts) to a private file, mode 600. `DRY=1` stops here: nothing is on chain, but the record has already gone to the gateway.
5. **Already on chain?** Verify `payloadHash` for your attester (free, no key). If it is already attested (an earlier run failed after this step), skip step 6 and go on from step 7. This is what stops a retry after a partial failure from attesting twice.
6. **attest** `{ payloadHash, metadataHash: sha256(JSON.stringify({ v:1, kind:"daily-progress", date })) }` → sponsor → wait for the job. Send an `idempotencyKey` of the date plus the first 16 hex of `payloadHash`, and reuse it on any retry of this day's record. A rebuilt transaction under a key that is taken answers 409 `IDEMPOTENCY_KEY_CONFLICT` and names the job that holds it: wait for that job instead of changing the key.
7. **Wait until the attest is visible** in the indexer (never build the next tx on stale state).
8. **anchorContentRoot** `{ payloadHash, contentRoot, schemaId }` → sponsor → wait (its own `idempotencyKey`, e.g. the step-6 key plus `-root`). Skip it if step 5 already showed the root (`contentRootOk: true` when you pass `contentRoot` + `schemaId`).
9. **Verify with everything:** `verifyAttestation({ contractAddress, attesterId, payloadHash, contentRoot, schemaId, contractName: "attestation-vault-32" })` → expect `attested, verified, contentRootOk, schemaOk` all true.
10. **Receipt:** append `{ date, payloadHash, contentRoot, schemaId, vault, attesterId, client: "<package@version>", steps:[{call, jobId, txId, txHash}], verify, ok }`. Store both ids and the client version: their names changed with gateway 0.47 ([versions.md](versions.md)). On a failed step append `ok: false` and exit non-zero.
11. **Cost:** read usage (`getGrantUsage()`, or the MCP `get_usage`) before step 6 and after step 8; log the difference in both `unitsLeft` and `freeToday` (the gateway spends a daily free allowance first, so `unitsLeft` alone can show 0).

## Scheduling
Run it after the day's activity settles, once a day (launchd, cron, systemd timer). Log to a file. Exit 0 on success **and** on a guard skip (step 1 or 2), 1 on any failure, so the scheduler's last exit code means something. Don't set the job to restart on failure: a failed run waits for the next day's run or for you, and step 5 makes a rerun safe.

## Reading the log
- `already anchored for <date>` at the top of a run is the guard working.
- `RPC-CORE ... disconnected ... 1000:: Normal Closure` (when you use your own node) = a clean socket close, not an error.
- Final line `VERIFY: attested=true verified=true contentRootOk=true schemaOk=true` = done.

## Opening one field later
Hand the verifier the field's value, its salt and its Merkle path from the saved proof file, not the other fields. The MCP's `submit_vault_call` (`proveFieldPredicate`, `proveFieldEquality`, `proveFieldMembership`) and `verify_predicate` cover this: prove a predicate like "xpTotal ≥ N" without showing the public the number (ODATANO's gateway got it in step 4). Not covered by this skill.
