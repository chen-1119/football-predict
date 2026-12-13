"use strict";
const path = require("node:path");
const { createPostgresPool } = require("../server/postgresStore.cjs");
const { publicationIdentityFromMeta } = require("../server/postgresProjectionStore.cjs");
const { acquireCommittedPostgresPublicationReadLease } = require("../server/dataGenerationBundle.cjs");
const { performance } = require("node:perf_hooks");
const { FAST_RESULT_RECEIPT_META_KEYS, validateFastResultReceiptMetadata } = require("./fastResultReceiptIntegrity.cjs");
const { receiptBarrierState, validateReceiptWait, acquireReceiptReadBarrier } = require("./postgresReceiptBarrier.cjs");

// Only the dedicated child can request this mode. No retry flag, injected
// pool, lock or callback crosses the worker protocol or the ordinary API.
function openWorkerReadinessSession(storeDir, publicDataDir, audit) {
  const child = path.join(__dirname, "postgresWorkerReadChild.cjs");
  const eligible = process.platform === "linux" && require.main?.filename === child
    && process.argv.length === 2 && process.argv[1] === child
    && process.execArgv.every(arg => /^--max-(?:old|semi)-space-size=\d+$/.test(arg))
    && (process.env.NODE_OPTIONS || "").split(/\s+/).every(arg => !arg || arg === "--expose-gc" || /^--max-(?:old|semi)-space-size=\d+$/.test(arg))
    && storeDir === path.resolve(process.env.SERVER_STORE_DIR || process.env.DATA_STORE_DIR || path.join(__dirname, "../server-data"))
    && publicDataDir === path.resolve(__dirname, "../public/data");
  return acquireSession({ __proto__: null, storeDir, publicDataDir }, eligible ? { owner: process.ppid, audit } : null);
}

function sameWorker(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || process.ppid !== pid) return false;
  try {
    const fs = require("node:fs"), dir = "/proc/" + pid;
    const expected = [process.execPath, path.join(__dirname, "runSyncWorker.cjs"), "--loop", ""].join("\0");
    return fs.readlinkSync(dir + "/exe") === process.execPath
      && fs.readFileSync(dir + "/cmdline", "utf8") === expected && process.ppid === pid;
  } catch { return false; }
}

function openPostgresRuntimeReadSession(options = {}) {
  return acquireSession(options, null);
}

async function acquireSession(options, readiness) {
  const startedAt = performance.now();
  const mayReopen = readiness !== null && !readiness.reopened;
  const generationStore = mayReopen ? require("../server/dataGenerationStore.cjs") : null;
  const receiptWaitMs = validateReceiptWait(options.receiptWaitMs ?? 0);
  if (receiptWaitMs && options.protectReceipt !== true) throw new Error("receipt wait requires protected read");
  const storeDir = path.resolve(options.storeDir || process.env.SERVER_STORE_DIR || process.env.DATA_STORE_DIR || path.join(__dirname, "../server-data"));
  const publicDataDir = path.resolve(options.publicDataDir || process.env.DATA_GENERATION_PUBLIC_DATA_DIR || path.join(__dirname, "../public/data"));
  const expectedLockDir = mayReopen ? generationStore.storePaths(storeDir).pointerLockDir : null;
  if (mayReopen) options = Object.freeze({ __proto__: null, storeDir, publicDataDir });
  let acquiringLease = false, retryTimeout = null, identity;
  const owned = !options.pool, pool = options.pool || createPostgresPool({ max: 1, applicationName: "football-runtime-reader" });
  let client, lease, closed = false, receiptBarrierWaitMs = 0;
  const barrier = receiptBarrierState();
  const close = async () => {
    if (closed) return;
    closed = true;
    let releaseError = barrier.acquisitionUncertain || barrier.configurationUncertain
      ? new Error("native read lock or session configuration outcome unknown") : undefined;
    try {
      if (client) {
        const result = await client.query("ROLLBACK");
        if (readiness && result?.command !== "ROLLBACK") {
          throw new Error("read rollback was not acknowledged");
        }
      }
    }
    catch (error) {
      releaseError = readiness ? error || new Error("read rollback failed") : error;
    }
    finally {
      if (barrier.held) try { await client.query("SELECT pg_advisory_unlock_shared(hashtext($1))", ["football-postgres-projection-sync-v1"]); }
      catch (error) { releaseError = error; }
      if (readiness) {
        // Confirm cleanup before opening another transaction or accepting the batch.
        try { await client?.release(releaseError); }
        finally {
          try { lease?.release(); }
          finally { await pool.end(); }
        }
        if (releaseError) throw releaseError;
        if (readiness.reopened && !sameWorker(readiness.owner)) throw new Error("readiness worker changed");
      } else {
        client?.release(releaseError); lease?.release(); if (owned) await pool.end();
      }
    }
  };
  try {
    client = await pool.connect();
    // Reconciliation may hold this shared barrier through its local file writes.
    // A result publisher cannot advance the receipt beneath those writes.
    if (options.protectReceipt) {
      // Acquire before BEGIN so a wait cannot pin a snapshot older than the
      // publisher whose exclusive lock just completed.
      // If the network times out after dispatch, discard the connection so a
      // late server response cannot strand a session lock in the pool.
      const barrierStartedAt = performance.now();
      await acquireReceiptReadBarrier(client, barrier, receiptWaitMs);
      receiptBarrierWaitMs = Number((performance.now() - barrierStartedAt).toFixed(3));
    }
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const rows = await client.query("SELECT key,value FROM football.projection_meta WHERE key = ANY($1::text[])",
      [["data_publication_mode", "data_generation_id", "manifest_hash", "data_generation_source_cycle_id", "committed_at"]]);
    identity = publicationIdentityFromMeta(Object.fromEntries(rows.rows.map(row => [row.key, { value: row.value }])), { strictGenerationSource: true });
    if (identity.mode !== "active-generation" || !identity.generationId || !identity.manifestHash || !identity.sourceCycleId || !identity.committedAt) {
      throw new Error("native read requires complete publication identity");
    }
    // Rows come from the repeatable-read PostgreSQL snapshot below. Bind it
    // to the immutable generation and verify every file hash, without parsing
    // unrelated historical JSON payloads that this database reader never uses.
    const validationStartedAt = performance.now();
    acquiringLease = true;
    const paired = acquireCommittedPostgresPublicationReadLease({ storeDir, publicDataDir,
      postgresIdentity: identity, validatePayloadSemantics: false,
      owner: "postgres-runtime-reader", ttlMs: 15 * 60_000,
      pointerLockHandle: options.pointerLockHandle || null });
    acquiringLease = false;
    lease = paired.lease;
    const publication = paired.publication;
    if (!publication.context) throw new Error("native read requires matching immutable generation");
    const readAudit = Object.freeze({ version: "native-read-session-audit-v1",
      receiptBarrierWaitMs, receiptBarrierWaitLimitMs: receiptWaitMs,
      fullPayloadValidationPasses: 1,
      payloadBytesValidated: publication.context.manifest.files.reduce((sum, entry) => sum + entry.bytes, 0),
      validationAndLeaseMs: Number((performance.now() - validationStartedAt).toFixed(3)),
      openDurationMs: Number((performance.now() - startedAt).toFixed(3)) });
    const receiptState = async () => {
        const result = await client.query("SELECT key,value,updated_at FROM football.projection_meta WHERE key=ANY($1::text[])", [FAST_RESULT_RECEIPT_META_KEYS]);
        if (!result.rows.some(row => ["fast_result_receipt", "fast_result_revision"].includes(row.key))) {
          result.rows.push(...(await client.query("SELECT key FROM football.projection_meta WHERE key LIKE 'fast_result_authority_high_water:event:%' LIMIT 1")).rows);
        }
        const state = validateFastResultReceiptMetadata(result.rows.map(row => ({ ...row,
          updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at })));
        if (!state.valid) throw new Error(`native receipt invalid: ${state.reason}`);
        if (state.legacy) throw new Error("native receipt requires explicit legacy migration");
        return state;
    };
    return { client, pool, identity, publication, readAudit, close,
      async receipt() { return (await receiptState()).receipt; },
      async guardedFinals() {
        const state = await receiptState();
        const high = require("./fastResultAuthorityHighWater.cjs");
        const metadata = (await client.query("SELECT key,value,updated_at FROM football.projection_meta WHERE key=$1 OR key=$2 OR starts_with(key,$3)",
          [high.FAST_RESULT_AUTHORITY_HIGH_WATER_KEY, high.FAST_RESULT_AUTHORITY_HIGH_WATER_INITIALIZED_KEY, high.FAST_RESULT_AUTHORITY_HIGH_WATER_ROW_PREFIX]))
          .rows.map(row => ({ ...row, updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at }));
        const byKey = new Map(metadata.map(row => [row.key, row]));
        const authorityState = high.validateAuthorityHighWaterMetadata({
          manifestRow: byKey.get(high.FAST_RESULT_AUTHORITY_HIGH_WATER_KEY),
          initializedRow: byKey.get(high.FAST_RESULT_AUTHORITY_HIGH_WATER_INITIALIZED_KEY),
          storedRows: metadata.filter(row => row.key.startsWith(high.FAST_RESULT_AUTHORITY_HIGH_WATER_ROW_PREFIX)),
        });
        const ids = [...new Set(state.observations.map(row => row.sourceMatchId.toLowerCase()))];
        const rows = ids.length ? (await client.query(`SELECT id,dataset,match_id,source_match_id,kickoff_time,status,payload::text AS payload
          FROM football.match_snapshots WHERE dataset='history' AND lower(source_match_id)=ANY($1::text[]) ORDER BY id`, [ids])).rows : [];
        const receiptHistory = rows.map(row => ({ ...row, kickoff_time: row.kickoff_time instanceof Date ? row.kickoff_time.toISOString() : row.kickoff_time,
          match: JSON.parse(row.payload) }));
        return require("./fastResultProjectionGuard.cjs").buildFastResultProjectionGuard({ receiptState: state, authorityState, receiptHistory });
      },
      async historyForSourceIds(ids) {
        if (!ids.length) return [];
        const result = await client.query("SELECT payload::text AS payload FROM football.match_snapshots WHERE dataset='history' AND lower(source_match_id)=ANY($1::text[])",
          [[...new Set(ids.map(id => String(id).toLowerCase()))]]);
        return result.rows.map(row => JSON.parse(row.payload));
      },
    };
  } catch (error) {
    if (mayReopen && acquiringLease && owned && client && !lease && !closed
      && !barrier.held && !barrier.acquisitionUncertain && !barrier.configurationUncertain
      && error instanceof generationStore.DataGenerationError && error.code === "POINTER_LOCK_TIMEOUT"
      && error.details?.lockDir === expectedLockDir && error.details?.timeoutMs === 10_000) {
      retryTimeout = error;
      if (readiness) readiness.audit.pointerTimeout = true;
    }
    await close();
    if (!retryTimeout || !readiness) throw error;
    if (!sameWorker(readiness.owner)) throw error;
    readiness.audit.attempted = true;
    const fresh = await acquireSession(options, { ...readiness, reopened: true });
    const fields = ["mode", "generationId", "manifestHash", "sourceCycleId", "committedAt"];
    if (!sameWorker(readiness.owner) || fields.some(key => fresh.identity[key] !== identity[key])) {
      await fresh.close();
      throw new Error("worker or publication changed during readiness acquisition");
    }
    return { ...fresh, readinessReopened: true };
  }
}
module.exports = { openPostgresRuntimeReadSession, openWorkerReadinessSession };
