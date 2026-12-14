"use strict";
const crypto = require("node:crypto");
const { externalGenerationRow } = require("./postgresExternalGenerationRow.cjs");
const path = require("node:path");
const fs = require("node:fs"), os = require("node:os");
const {
  resolveActivePublication, readPublicationJson, acquireGenerationReadLease,
  assertActivePublicationPointerUnchanged,
} = require("../server/dataGenerationBundle.cjs");
const { acquirePointerCommitLock, storePaths, readGenerationSelectedObject } = require("../server/dataGenerationStore.cjs");
const { attachArchivedPreMatchPredictions } = require("./syncData.cjs");
const {
  hashPayload, sourceMatchIdFor, canonicalOddsState, canonicalPredictionState,
  mergeCanonicalOddsStates, mergeCanonicalPredictionStates, earliestIso, latestIso,
} = require("./sqliteWarehouse.cjs");
const {
  normalizeLegacyReviewClock, rawOddsRecord, rawPredictionRecord,
  syncMetaDataVersion, fastResultGenerationReconciliationStamp,
} = require("./generationProjectionRows.cjs");
const {
  SOURCE_ID, INDEX_ID, INDEX_PREFIX, VERSION, INDEX_VERSION,
} = require("../server/publicReferenceArchive.cjs");
const { buildStreamedPublicReferenceArchive } = require("../server/streamedPublicReferenceArchive.cjs");
const { streamJsonObjectArrays } = require("../server/streamedJsonObjectArrays.cjs");
const { validateFastResultReceiptMetadata } = require("./fastResultReceiptIntegrity.cjs");
const {
  validateAuthorityHighWaterMetadata, FAST_RESULT_AUTHORITY_HIGH_WATER_KEY: HIGH_WATER,
  FAST_RESULT_AUTHORITY_HIGH_WATER_INITIALIZED_KEY: INITIALIZED,
  FAST_RESULT_AUTHORITY_HIGH_WATER_ROW_PREFIX: ROW_PREFIX,
} = require("./fastResultAuthorityHighWater.cjs");
const { trustedOfficialFinal } = require("./fastResultObservations.cjs");
const { buildFastResultProjectionGuard, guardedFastFinalFor, reconciledGenerationFastFinal } = require("./fastResultProjectionGuard.cjs");

const iso = value => value instanceof Date ? value.toISOString() : value;
const normalizeStoredRow = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, iso(value)]));
const sorted = rows => [...rows].sort((a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)));
const limit = (value, fallback, minimum) => {
  const number = Number(value ?? fallback);
  if (!Number.isSafeInteger(number) || number < minimum || number > 1_000_000) throw new Error("invalid native projection retention limit");
  return number;
};
const rowFromState = (state, kind) => ({
  id: state.id, state_key: state.stateKey, match_id: state.matchId || null,
  source_match_id: state.sourceMatchId || null, captured_at: state.capturedAt || null,
  first_seen_at: state.firstSeenAt || state.capturedAt || null,
  last_seen_at: state.lastSeenAt || state.capturedAt || null,
  seen_count: Math.max(1, Number(state.seenCount || 1)), payload: JSON.stringify(state.payload),
  ...(kind === "odds" ? { pool: state.pool || null, bookmaker: state.bookmaker || null,
    handicap_line: Number.isFinite(Number(state.handicapLine)) ? Number(state.handicapLine) : null } : { phase: state.phase || null }),
});

// Legacy bounded materializer kept for explicit diagnostic callers. The native
// projection below uses the disk-backed builder, not this object-graph API.
const MAX_REFERENCE_RETAINED_CHARS = 320 * 1024 * 1024;
function readPostgresReferenceSnapshot(context, { maxRetainedChars = MAX_REFERENCE_RETAINED_CHARS, maxItems = 100000 } = {}) {
  if (!Number.isSafeInteger(maxRetainedChars) || maxRetainedChars < 1 || maxRetainedChars > MAX_REFERENCE_RETAINED_CHARS
    || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100000) throw new Error("invalid native reference admission bound");
  const name = "prediction-snapshots.json";
  // Reuse context/path admission and retain only tiny top-level metadata.
  const { value: metadata } = readGenerationSelectedObject(context, name, {
    keys: ["updatedAt", "retentionDays", "version", "publicReferenceIntegrity"], maxSelectedChars: 512 * 1024,
  });
  const partition = require("../server/referenceIntegrityPartition.cjs");
  const integrityEntry = context.manifest.files.find(item => item.path === partition.FILE_NAME);
  if (integrityEntry && integrityEntry.bytes > 512 * 1024) throw new Error("REFERENCE_PARTITION_FILE");
  const integrity = integrityEntry
    ? require("../server/dataGenerationStore.cjs").readGenerationFile(context, partition.FILE_NAME, { parseJson: true }) : null;
  partition.validateSnapshotIntegrity(metadata, integrity);
  const entry = context.manifest.files.find(item => item.path === name);
  const arrays = { publicReferenceDecisions: [], publicReferenceEvidence: [] };
  let retainedChars = 0, items = 0;
  const result = require("../server/streamedJsonObjectArrays.cjs").streamJsonObjectArrays(
    path.join(context.generationDir, name), {
      keys: Object.keys(arrays), allowNonArrays: true,
      expectedBytes: entry.bytes, expectedSha256: entry.sha256,
      onItem(key, value) {
        retainedChars += JSON.stringify(value).length;
        if (retainedChars > maxRetainedChars || ++items > maxItems) {
          const error = new Error("native reference object graph exceeds bounded admission");
          error.code = "POSTGRES_REFERENCE_ADMISSION_LIMIT";
          throw error;
        }
        arrays[key].push(value);
      },
    });
  return { ...metadata, ...Object.fromEntries(result.fields.map(key => [key, arrays[key]])) };
}

// The projection only needs the retained tail of rows; reference evidence is
// validated separately. Keep offsets (not payload graphs) while canonical
// states are merged, sorted and compared with PostgreSQL.
const archiveSourceKey = value => String(value?.sourceMatchId || String(value?.id || "").replace(/^sporttery_/, "")).trim();
function spoolGenerationRows(context, name, limitRows, tempDir, complete = false) {
  if (!["prediction-snapshots.json", "odds-history.json"].includes(name)
    || !Number.isSafeInteger(limitRows) || limitRows < 1 || limitRows > 1000000) throw new Error("invalid native row spool options");
  const entry = context?.manifest?.files?.find(item => item.path === name);
  if (!entry || !context.generationDir) throw new Error("native row spool missing immutable manifest");
  const sourcePath = path.join(context.generationDir, name);
  const sourceBefore = fs.lstatSync(sourcePath, { bigint: true });
  const sameSource = stat => stat.isFile() && !stat.isSymbolicLink()
    && stat.dev === sourceBefore.dev && stat.ino === sourceBefore.ino
    && stat.size === sourceBefore.size && stat.mtimeNs === sourceBefore.mtimeNs && stat.ctimeNs === sourceBefore.ctimeNs;
  const base = fs.realpathSync(tempDir || os.tmpdir());
  const directory = fs.mkdtempSync(path.join(base, "football-pg-states-"));
  let fd = null, closed = false, bytes = 0, count = 0;
  const tail = new Array(limitRows);
  const close = () => {
    if (closed) return; closed = true;
    let closeError = null; if (fd !== null) { try { fs.closeSync(fd); } catch (error) { closeError = error; } }
    if (path.dirname(directory) !== base || !path.basename(directory).startsWith("football-pg-states-")) throw new Error("unsafe state scratch cleanup");
    fs.rmSync(directory, { recursive: true, force: true });
    if (closeError) throw closeError;
  };
  const append = value => {
    const buffer = Buffer.from(JSON.stringify(value));
    if (bytes + buffer.length > 2 * 1024 ** 3) throw new Error("native state scratch exceeds bounded bytes");
    const item = { offset: bytes, bytes: buffer.length, sha256: crypto.createHash("sha256").update(buffer).digest("hex") };
    let offset = 0;
    while (offset < buffer.length) { const n = fs.writeSync(fd, buffer, offset, buffer.length - offset); if (!n) throw new Error("native state scratch write stalled"); offset += n; }
    bytes += buffer.length; return item;
  };
  const read = item => {
    if (closed) throw new Error("native state scratch is closed");
    const buffer = Buffer.allocUnsafe(item.bytes); let offset = 0;
    while (offset < buffer.length) { const n = fs.readSync(fd, buffer, offset, buffer.length - offset, item.offset + offset); if (!n) throw new Error("native state scratch truncated"); offset += n; }
    if (crypto.createHash("sha256").update(buffer).digest("hex") !== item.sha256) throw new Error("native state scratch integrity invalid");
    return JSON.parse(buffer.toString("utf8"));
  };
  const assertSourceUnchanged = () => {
    if (closed) throw new Error("native state scratch is closed");
    if (!sameSource(fs.lstatSync(sourcePath, { bigint: true }))) throw new Error("native row spool source changed");
    const sourceFd = fs.openSync(sourcePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      if (!sameSource(fs.fstatSync(sourceFd, { bigint: true }))) throw new Error("native row spool source changed");
      const hash = crypto.createHash("sha256"), buffer = Buffer.allocUnsafe(256 * 1024);
      let total = 0, size;
      while ((size = fs.readSync(sourceFd, buffer, 0, buffer.length, null)) > 0) {
        total += size;
        if (total > entry.bytes) throw new Error("native row spool source changed");
        hash.update(buffer.subarray(0, size));
      }
      if (total !== entry.bytes || hash.digest("hex") !== entry.sha256
        || !sameSource(fs.fstatSync(sourceFd, { bigint: true }))
        || !sameSource(fs.lstatSync(sourcePath, { bigint: true }))) throw new Error("native row spool source changed");
    } finally { fs.closeSync(sourceFd); }
  };
  try {
    fs.chmodSync(directory, 0o700);
    fd = fs.openSync(path.join(directory, "states.json"), "wx+", 0o600);
    const result = streamJsonObjectArrays(sourcePath, { keys: ["rows"], expectedBytes: entry.bytes, expectedSha256: entry.sha256,
      onItem(_key, value) {
        if (complete && count >= limitRows) throw new Error("complete native archive row inventory exceeds bounded count");
        tail[count++ % limitRows] = { ...append(value), sourceKey: archiveSourceKey(value) };
      } });
    if (!result.fields.includes("rows")) throw new Error("native projection missing rows array");
    if (!sameSource(fs.lstatSync(sourcePath, { bigint: true }))) throw new Error("native row spool source changed");
    return { append, read, close, directory, assertSourceUnchanged,
      *rows(tailLimit = limitRows) {
        if (!Number.isSafeInteger(tailLimit) || tailLimit < 1 || tailLimit > limitRows) throw new Error("invalid native row spool tail limit");
        for (let index = Math.max(0, count - tailLimit); index < count; index++) yield read(tail[index % limitRows]);
      },
      *rowsForSource(sourceKey) { for (let index = Math.max(0, count - limitRows); index < count; index++) {
        const item = tail[index % limitRows]; if (item.sourceKey === sourceKey) yield read(item);
      } } };
  } catch (error) { close(); throw error; }
}

// Match the projection writer's byte budget. A single large snapshot is read
// alone, never as part of a page holding many large JSON documents.
const STATE_PAGE_ROWS = 128;
const STATE_PAGE_BYTES = 4 * 1024 * 1024;
const STATE_SINGLE_BYTES = 128 * 1024 * 1024;

function* statePages(descriptors, keep) {
  let page = [], bytes = 0;
  for (const descriptor of descriptors) {
    if (!keep.has(descriptor.id)) continue;
    if (page.length && (page.length === STATE_PAGE_ROWS || bytes + descriptor.item.bytes > STATE_PAGE_BYTES)) {
      yield page;
      page = [];
      bytes = 0;
    }
    page.push(descriptor);
    bytes += descriptor.item.bytes;
  }
  if (page.length) yield page;
}

// Use the caller's SERIALIZABLE transaction and the exact inventory versions.
// CASE keeps large JSON out of the wire response before node-postgres buffers
// it. Explicit columns also avoid parsing a second (JSON-typed) payload.
async function readStoredStates(client, kind, ids, inventory) {
  const stored = new Map();
  if (!ids.length) return stored;
  const table = kind === "odds" ? "odds_snapshots" : "prediction_snapshots";
  const fields = kind === "odds" ? "pool, bookmaker, handicap_line" : "phase";
  const limitBytes = ids.length === 1 ? STATE_SINGLE_BYTES : Math.floor(STATE_PAGE_BYTES / ids.length);
  const { rows } = await client.query(`
    SELECT id, state_key, match_id, source_match_id, ${fields}, captured_at,
      first_seen_at, last_seen_at, seen_count, xmin::text AS row_version,
      CASE WHEN octet_length(payload::text) <= $2::integer THEN payload::text END AS payload
    FROM football.${table} WHERE id = ANY($1::text[])`, [ids, limitBytes]);
  const expected = new Set(ids);
  for (const { row_version, ...row } of rows) {
    const previous = inventory.get(row.id);
    if (!expected.delete(row.id) || !previous || row_version !== previous.row_version || row.state_key !== previous.state_key) {
      throw new Error("native projection state inventory changed");
    }
    if (row.payload === null && ids.length === 1) throw new Error("native projection state exceeds single-row byte limit");
    if (row.payload !== null && (typeof row.payload !== "string" || Buffer.byteLength(row.payload) > limitBytes)) {
      throw new Error("native projection state exceeds page byte limit");
    }
    stored.set(row.id, normalizeStoredRow(row));
  }
  if (expected.size) throw new Error("native projection state inventory changed");
  return stored;
}

// Linux-only evidence for one already-blocked, official incremental writer.
// Neither the worker environment marker nor a PID by itself grants a wait.
function captureHandoffWitness(lockDir, owner, workerPid, timeout) {
  const requireProof = value => { if (!value) throw timeout; };
  const now = Date.now(), issued = Date.parse(owner?.acquiredAt);
  requireProof(owner?.schemaVersion === 1 && owner.hostname === os.hostname()
    && Number.isSafeInteger(owner.pid) && owner.pid > 1 && owner.pid !== process.pid
    && typeof owner.token === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(owner.token)
    && issued <= now && now - issued <= 30_000 && new Date(issued).toISOString() === owner.acquiredAt
    && Object.keys(owner).sort().join(",") === "acquiredAt,hostname,pid,schemaVersion,token");
  const expected = Buffer.from(JSON.stringify(owner, null, 2) + "\n");
  const stamp = (file, directory, fd = null) => {
    const s = fd === null ? fs.lstatSync(file, { bigint: true }) : fs.fstatSync(fd, { bigint: true });
    requireProof(s.uid === BigInt(process.getuid()) && s.ino > 0n && (directory
      ? s.isDirectory() : s.isFile() && s.nlink === 1n && s.size === BigInt(expected.length)));
    return { inode: [s.dev, s.ino].join(":"), modified: s.mtimeNs,
      version: [s.dev, s.ino, s.ctimeNs, s.mtimeNs].join(":") };
  };
  // quarantineExactPointerLock renames the *same* owner file before it
  // moves the lock directory. A claim is still a held lock. Pin its exact
  // name once observed. No restoration or second claim is a handoff.
  let previous;
  function evidence(race = null) {
    const initial = stamp(lockDir, true);
    const entries = fs.readdirSync(lockDir), name = entries[0];
    const dir = stamp(lockDir, true);
    requireProof(entries.length === 1 && initial.inode === dir.inode);
    const claim = /^\.owner\.pointer-claim\.([1-9]\d*)\.([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.json$/.exec(name);
    requireProof(name === "owner.json" || claim?.[1] === String(owner.pid));
    if (race) requireProof(claim && race.dir.inode === dir.inode);
    if (previous) requireProof(previous.dir.inode === dir.inode
      && (previous.name === name || (previous.name === "owner.json" && claim)));
    const ownerFile = path.join(lockDir, name);
    let file;
    try {
      file = stamp(ownerFile, false);
      for (const pinned of [previous?.file, race?.file]) {
        if (pinned) requireProof(pinned.inode === file.inode && pinned.modified === file.modified);
      }
      if (previous?.name === name) requireProof(previous.dir.version === dir.version
        && previous.file.version === file.version);
      const fd = fs.openSync(ownerFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try {
        const bytes = Buffer.alloc(expected.length + 1);
        const opened = stamp(ownerFile, false, fd);
        requireProof(opened.inode === file.inode && opened.modified === file.modified
          && fs.readSync(fd, bytes, 0, bytes.length, 0) === expected.length
          && bytes.subarray(0, expected.length).equals(expected));
      } finally { fs.closeSync(fd); }
      // Check the owner path first. If a rename happened after opening, the
      // inode remains readable but the canonical path now reports ENOENT.
      const afterFile = stamp(ownerFile, false), afterDir = stamp(lockDir, true);
      requireProof(file.version === afterFile.version && dir.inode === afterDir.inode);
      if (!claim && afterDir.version !== dir.version) return evidence({ dir, file });
      requireProof(dir.version === afterDir.version);
      previous = { dir, file, name };
    } catch (error) {
      if (!claim && !race && error?.code === "ENOENT") return evidence({ dir, file });
      throw error;
    }
  }
  evidence();
  function proc(pid) {
    requireProof(Number.isSafeInteger(pid) && pid > 1);
    const dir = "/proc/" + pid;
    const raw = fs.readFileSync(dir + "/stat", "utf8");
    const fields = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
    requireProof(raw.startsWith(pid + " (") && fields[0] !== "Z" && /^[1-9]\d*$/.test(fields[19])
      && fs.statSync(dir).uid === process.getuid());
    return { parent: Number(fields[1]), start: fields[19] };
  }
  function verifyNode(pid, file, flags) {
    const dir = "/proc/" + pid;
    const info = proc(pid);
    requireProof(fs.readlinkSync(dir + "/exe") === process.execPath);
    const cmd = fs.readFileSync(dir + "/cmdline", "utf8");
    requireProof(flags.some(flag => cmd === [process.execPath, path.join(__dirname, file), flag, ""].join("\0")));
    const after = proc(pid);
    requireProof(after.parent === info.parent && after.start === info.start);
    return { ...info, cmd };
  }
  const inspectCapture = () => verifyNode(owner.pid, "captureCandidateProspectiveDeadline.cjs",
    ["--deadline-only", "--benchmark-only"]);
  const capture = inspectCapture();
  const worker = verifyNode(workerPid, "runSyncWorker.cjs", ["--loop"]);
  requireProof(capture.parent === workerPid);
  // The writer is launched by npm, sometimes through a shell. The capture
  // is a direct child of the very same worker.
  function sameWorker() {
    let pid = process.ppid;
    for (let depth = 0; depth < 4 && pid !== workerPid; ++depth) pid = proc(pid).parent;
    requireProof(pid === workerPid && verifyNode(workerPid, "runSyncWorker.cjs", ["--loop"]).start === worker.start);
  }
  function checkCapture() {
    sameWorker();
    const current = inspectCapture();
    requireProof(current.parent === workerPid && current.start === capture.start && current.cmd === capture.cmd);
  }
  checkCapture();
  evidence();
  return {
    sameWorker,
    stillHeld() {
      if (!fs.lstatSync(lockDir, { throwIfNoEntry: false })) return false;
      try {
        checkCapture();
        evidence();
      } catch (error) {
        // The owner may remove its directory between the two observations.
        if (error?.code !== "ENOENT" || fs.lstatSync(lockDir, { throwIfNoEntry: false })) throw error;
        return false;
      }
      return true;
    },
  };
}

// Called only after the unmodified 10s lock acquisition failed, never after
// lock acquisition, a CAS failure, a SQL error or an uncertain COMMIT.
async function waitForCaptureHandoff({ timeout, lockDir, client, fingerprint, lease, assertUnchanged }) {
  const now = () => Number(process.hrtime.bigint() / 1000000n);
  const started = now(), expires = Date.parse(lease.expiresAt);
  const marker = /^([1-9]\d{0,9}):([1-9]\d{0,14})$/.exec(process.env.FOOTBALL_OFFICIAL_PG_HANDOFF || "");
  const script = path.join(__dirname, "syncPostgresProjection.cjs");
  if (!marker || process.platform !== "linux" || require.main?.filename !== script
    || process.argv.length !== 3 || process.argv[1] !== script || process.argv[2] !== "--mode=incremental"
    || process.execArgv.join(" ") !== "--max-old-space-size=2304 --expose-gc"
    || !(timeout instanceof require("../server/dataGenerationStore.cjs").DataGenerationError)
    || timeout.code !== "POINTER_LOCK_TIMEOUT" || timeout.details?.lockDir !== lockDir
    || timeout.details?.timeoutMs !== 10_000) throw timeout;

  // Reserve time for COMMIT. Use one monotonic budget including this proof
  // query. The client's query timeout and idle pool timeout are unrelated.
  let until = Math.min(started + 12_000, Number(marker[2]) - 3_000);
  const checkTime = () => {
    if (now() >= until || !(Date.now() + 3_000 < expires)) throw timeout;
  };
  checkTime();
  let witness;
  try { witness = captureHandoffWitness(lockDir, timeout.details.owner, Number(marker[1]), timeout); }
  catch { throw timeout; }
  assertUnchanged();
  if (now() + 1_000 >= until) throw timeout;
  // The native, non-skipped transaction just inserted this run. Match its
  // actual PostgreSQL backend, isolation and row xmin, not a prior receipt.
  const { rows } = await client.query({
    text: `SELECT run_id, pg_backend_pid() AS pid,
      (SELECT setting FROM pg_settings WHERE name='idle_in_transaction_session_timeout' AND unit='ms') AS idle_ms
      FROM football.projection_runs
      WHERE source_fingerprint=$1 AND mode='incremental'
        AND xmin::text = (pg_current_xact_id_if_assigned()::text::numeric % 4294967296)::text
        AND current_setting('transaction_isolation')='serializable'
        AND current_setting('transaction_read_only')='off'
        AND current_setting('application_name')='football-projection-incremental'
        AND coalesce(current_setting('transaction_timeout', true), '0')='0'
      LIMIT 2`,
    values: [fingerprint], query_timeout: 1_000,
  });
  const row = rows[0];
  if (rows.length !== 1 || !Number.isSafeInteger(row.pid) || row.pid !== client.processID
    || !/^pg-\d{13}-[a-f0-9]{12}$/.test(row.run_id)
    || !/^(0|[1-9]\d*)$/.test(row.idle_ms) || !Number.isSafeInteger(Number(row.idle_ms))) throw timeout;
  if (Number(row.idle_ms)) until = Math.min(until, started + Number(row.idle_ms) - 2_000);
  try {
    while (witness.stillHeld()) {
      checkTime();
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    witness.sameWorker();
  } catch { throw timeout; }
  checkTime();
  assertUnchanged();
  return { checkTime, runId: row.run_id, waitMs: now() - started };
}

// Real immutable generation reader. No node:sqlite, SQLite database, or SQL
// compatibility facade is used. Existing PG state is read under the writer's
// SERIALIZABLE transaction/advisory lock; old states survive input retention.
function createPostgresGenerationSource(options = {}) {
  const root = path.resolve(__dirname, "..");
  const storeDir = path.resolve(options.storeDir || process.env.SERVER_STORE_DIR || process.env.DATA_STORE_DIR || path.join(root, "server-data"));
  const publicDataDir = path.resolve(options.publicDataDir || path.join(root, "public/data"));
  const active = resolveActivePublication({ storeDir, publicDataDir, prepareProjectionRows: true });
  if (active.mode !== "active-generation") throw new Error("native PostgreSQL projection requires a validated immutable generation");
  const partition = require("../server/referenceIntegrityPartition.cjs");
  const hasIntegrity = active.context.manifest.files.some(entry => entry.path === partition.FILE_NAME);
  const publication = Object.fromEntries(["mode", "generationId", "manifestHash", "sourceCycleId", "committedAt"].map(key => [key, active.identity[key]]));
  const oddsLimit = limit(options.oddsLimit ?? process.env.SQLITE_EXPORT_ODDS_LIMIT, 50000, 1000);
  const predictionLimit = limit(options.predictionLimit ?? process.env.SQLITE_EXPORT_PREDICTION_LIMIT, 10000, 500);
  const oddsStateLimit = limit(options.oddsStateLimit ?? process.env.SQLITE_ODDS_STATE_LIMIT, Math.max(50000, oddsLimit), 1000);
  const predictionStateLimit = limit(options.predictionStateLimit ?? process.env.SQLITE_PREDICTION_STATE_LIMIT, Math.max(50000, predictionLimit), 500);
  const policy = { version: "postgres-native-generation-v2-streamed-reference", oddsLimit, predictionLimit, oddsStateLimit, predictionStateLimit,
    publicReferenceArchive: VERSION, publicReferenceIndex: INDEX_VERSION,
    ...(hasIntegrity ? { publicReferenceIntegrity: partition.VERSION } : {}) };
  const now = new Date().toISOString();
  const meta = {};
  const put = (key, value) => { meta[key] = { key, value: String(value ?? ""), updated_at: now }; };
  put("data_publication_mode", publication.mode); put("data_generation_id", publication.generationId);
  put("manifest_hash", publication.manifestHash); put("committed_at", publication.committedAt);
  put("source_cycle_id", publication.sourceCycleId); put("data_generation_source_cycle_id", publication.sourceCycleId);
  put("projection_source_kind", "native-generation"); put("warehouse_policy", JSON.stringify(policy));
  put("exported_at", now); put("prediction_state_identity_version", "prediction-state-v3");
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ publication, policy })).digest("hex");
  const lease = acquireGenerationReadLease({ storeDir, generationId: publication.generationId, context: active.context,
    owner: "postgres-native-projection", ttlMs: 30 * 60 * 1000 });
  let closed = false, client = null, pointerLock = null, guard = null, syncMeta = null, referenceIntegrity = null, archiveRows = null;
  const scratch = new Set();
  const inventories = new Map();
  let handoffStarted = false, handoffReceipt = null;
  const assertOpen = () => { if (closed) throw new Error("native projection source is closed"); };
  const identityKeys = Object.keys(publication);
  let staged = null;
  const assertStagedFile = () => {
    if (!staged) return;
    const current = fs.lstatSync(staged.path, { bigint: true });
    if (!current.isFile() || current.dev !== staged.stat.dev || current.ino !== staged.stat.ino
      || current.size !== staged.stat.size || current.mtimeNs !== staged.stat.mtimeNs || current.ctimeNs !== staged.stat.ctimeNs)
      throw new Error("staged prediction source changed");
  };
  const assertUnchanged = () => {
    assertOpen();
    if (staged && identityKeys.some(key => publication[key] !== active.identity[key]))
      throw new Error("staged publication identity changed");
    if (Date.now() >= Date.parse(lease.expiresAt)) throw new Error("native projection generation read lease expired");
    assertActivePublicationPointerUnchanged({ storeDir, expected: active });
  };
  const read = name => {
    assertUnchanged();
    // readPublicationJson rechecks each file against the validated manifest.
    return readPublicationJson(active, name, null);
  };
  const array = (value, name) => {
    if (!Array.isArray(value)) throw new Error(`native projection missing array: ${name}`);
    return value;
  };
  const prepare = async (pgClient, { mode }) => {
    if (client) throw new Error("native projection source was already prepared");
    if (mode === "fast-result") throw new Error("native base projection cannot impersonate a fast-result publication");
    if (staged) {
      if (mode !== "incremental") throw new Error("staged projection mode changed");
      assertUnchanged();
      assertStagedFile();
      // Rehash the original under the projection lock before using any rows.
      archiveRows.assertSourceUnchanged();
      assertUnchanged();
    }
    client = pgClient;
    syncMeta = read("sync-meta.json");
    if (!syncMeta || typeof syncMeta !== "object" || Array.isArray(syncMeta)) throw new Error("native projection sync metadata missing");
    const previousIntegrity = (await client.query("SELECT payload FROM football.source_snapshots WHERE id=$1", [partition.SOURCE_ID])).rows[0];
    const previousPartitionMeta = new Map((await client.query("SELECT key,value FROM football.projection_meta WHERE key IN ('reference_integrity_content_hash','data_generation_id')")).rows.map(row => [row.key, row.value]));
    const priorIntegrityHash = previousPartitionMeta.get("reference_integrity_content_hash");
    if ((previousIntegrity || priorIntegrityHash) && !hasIntegrity) throw new Error("REFERENCE_PARTITION_DOWNGRADE_FORBIDDEN");
    if (hasIntegrity) {
      referenceIntegrity = partition.validateReferenceIntegrity(read(partition.FILE_NAME));
      if (!previousIntegrity && (priorIntegrityHash || previousPartitionMeta.get("data_generation_id") === publication.generationId)) {
        throw new Error("REFERENCE_PARTITION_DATABASE_MISSING");
      }
      if (previousIntegrity) {
        const previous = partition.validateStoredReferenceIntegrity(typeof previousIntegrity.payload === "string"
          ? JSON.parse(previousIntegrity.payload) : previousIntegrity.payload);
        if (previous.contentHash !== referenceIntegrity.contentHash || (priorIntegrityHash && priorIntegrityHash !== previous.contentHash)) {
          throw new Error("REFERENCE_PARTITION_DATABASE_BYTES");
        }
      }
      put("reference_integrity_content_hash", referenceIntegrity.contentHash);
    }
    put("sync_meta_updated_at", syncMetaDataVersion(syncMeta));
    put("fast_result_generation_reconciliation", fastResultGenerationReconciliationStamp(syncMeta));
    const rows = (await client.query("SELECT key, value, updated_at FROM football.projection_meta WHERE key LIKE 'fast_result_%' ORDER BY key")).rows.map(normalizeStoredRow);
    const byKey = new Map(rows.map(row => [row.key, row]));
    const receiptState = validateFastResultReceiptMetadata(rows);
    const authorityState = validateAuthorityHighWaterMetadata({ manifestRow: byKey.get(HIGH_WATER),
      initializedRow: byKey.get(INITIALIZED), storedRows: rows.filter(row => row.key.startsWith(ROW_PREFIX)) });
    if (!receiptState.valid || !authorityState.valid) throw new Error(`native projection fast-result integrity invalid: ${receiptState.reason || "authority"}`);
    const sources = [...new Set(receiptState.observations.map(row => String(row.sourceMatchId).toLowerCase()))];
    const history = sources.length ? (await client.query(`SELECT id, dataset, match_id, source_match_id, kickoff_time, status, payload::text AS payload
      FROM football.match_snapshots WHERE dataset='history' AND LOWER(source_match_id)=ANY($1::text[])`, [sources])).rows.map(normalizeStoredRow) : [];
    const receiptHistory = history.map(row => ({ ...row, match: JSON.parse(row.payload) })).filter(row => trustedOfficialFinal(row.match));
    guard = buildFastResultProjectionGuard({ receiptState, authorityState, receiptHistory });
    // Preserve receipt bytes/clocks; base generation publication does not invent
    // a fresh result observation or reset an established high-water ledger.
    for (const row of rows) if (row.key !== "fast_result_generation_reconciliation") meta[row.key] = row;
  };
  const prepareArchiveRows = () => {
    archiveRows = spoolGenerationRows(active.context, "prediction-snapshots.json", 1000000, options.referenceTempDir, true);
    scratch.add(archiveRows);
  };
  // Only immutable file work is eligible here. Database state, partition
  // admission, guard construction and publication CAS stay inside the writer.
  const stageImmutableRows = requestFingerprint => {
    assertUnchanged();
    if (client || staged || archiveRows || requestFingerprint !== fingerprint) throw new Error("invalid projection staging request");
    const entry = active.context.manifest.files.find(file => file.path === "prediction-snapshots.json");
    if (!Number.isSafeInteger(entry?.rows) || entry.rows < 0 || entry.rows > 1000000) return false;
    const file = path.join(active.context.generationDir, entry.path);
    staged = { path: file, stat: fs.lstatSync(file, { bigint: true }) };
    assertStagedFile();
    prepareArchiveRows();
    assertStagedFile();
    assertUnchanged();
    return true;
  };
  async function* matchRows() {
    const snapshots = match => {
      assertUnchanged();
      // The selector only looks up this provider match ID. Index every row on
      // disk, then materialize just that match's original complete history.
      if (!archiveRows) prepareArchiveRows();
      return { rows: [...archiveRows.rowsForSource(archiveSourceKey(match))] };
    };
    try {
    const result = new Map(guard.rows.map(row => [row.id, row]));
    const rebased = new Set(), seen = new Set();
    for (const dataset of ["current", "history"]) {
      for (const input of array(read(`matches-${dataset}.json`), dataset)) {
        const original = attachArchivedPreMatchPredictions([input], () => snapshots(input), null, now)[0];
        let match = normalizeLegacyReviewClock(original);
        const sourceId = match.sourceMatchId || sourceMatchIdFor(match.id) || null;
        let id = `${dataset}:${match.id || sourceId || hashPayload(match)}`;
        const protectedRow = guardedFastFinalFor(guard, match);
        if (protectedRow && dataset === "current") continue;
        if (protectedRow) {
          const reconciled = reconciledGenerationFastFinal(guard, protectedRow, match, syncMeta);
          if (!reconciled) continue;
          if (rebased.has(protectedRow.id)) throw new Error("duplicate reconciled native fast final");
          rebased.add(protectedRow.id); result.delete(protectedRow.id); match = reconciled;
          id = `${dataset}:${match.id || sourceId || hashPayload(match)}`;
        } else if (dataset === "history" && result.has(id)) continue;
        if (seen.has(id)) throw new Error("duplicate native match projection id");
        seen.add(id);
        result.set(id, { id, dataset, match_id: match.id || null, source_match_id: sourceId,
          kickoff_time: match.kickoffTime || null, status: match.status || null, payload: JSON.stringify(match) });
      }
    }
    for (const row of sorted(result.values())) yield row;
    } catch (error) {
      if (archiveRows) { archiveRows.close(); scratch.delete(archiveRows); archiveRows = null; }
      throw error;
    }
  }
  async function* sourceRows() {
    assertUnchanged();
    const archive = buildStreamedPublicReferenceArchive(active.context, { tempDir: options.referenceTempDir });
    if (archive) scratch.add(archive);
    try {
    const rows = [{ id: "sync-meta:current", source: syncMeta.source || "sporttery",
      captured_at: syncMeta.updatedAt || syncMeta.capturedAt || null, payload: JSON.stringify(syncMeta) }];
    if (referenceIntegrity) {
      rows.push({ id: partition.SOURCE_ID, source: partition.VERSION,
        captured_at: syncMeta.updatedAt || syncMeta.capturedAt || null,
        payload: JSON.stringify(partition.storedReferenceIntegrity(referenceIntegrity)) });
    }
    rows.push(externalGenerationRow(active.context));
    const old = (await client.query("SELECT id FROM football.source_snapshots ORDER BY id")).rows;
    inventories.set("source_snapshots", [...new Set([...old.map(row => row.id).filter(id =>
      !id.startsWith("sync-meta:") && !id.startsWith("external-signals:") && id !== SOURCE_ID && id !== INDEX_ID && !id.startsWith(INDEX_PREFIX)), ...rows.map(row => row.id), ...(archive?.ids || [])])]);
    const ordinary = sorted(rows), references = archive?.rows(); let next = references?.next();
    for (const row of ordinary) {
      while (next && !next.done && Buffer.compare(Buffer.from(next.value.id), Buffer.from(row.id)) < 0) { yield next.value; next = references.next(); }
      yield row;
    }
    while (next && !next.done) { yield next.value; next = references.next(); }
    } finally { if (archive) { archive.close(); scratch.delete(archive); } }
  }
  async function* stateRows(kind) {
    const table = kind === "odds" ? "odds_snapshots" : "prediction_snapshots";
    const canonical = kind === "odds" ? canonicalOddsState : canonicalPredictionState;
    const merge = kind === "odds" ? mergeCanonicalOddsStates : mergeCanonicalPredictionStates;
    const raw = kind === "odds" ? rawOddsRecord : rawPredictionRecord;
    assertUnchanged();
    const reused = kind === "prediction" && archiveRows;
    const input = reused || spoolGenerationRows(active.context, kind === "odds" ? "odds-history.json" : "prediction-snapshots.json",
      kind === "odds" ? oddsLimit : predictionLimit, options.referenceTempDir);
    scratch.add(input);
    try {
    if (reused) input.assertSourceUnchanged();
    const candidates = new Map();
    for (const row of input.rows(kind === "odds" ? oddsLimit : predictionLimit)) {
      const candidate = canonical(row) || raw(row, "public");
      const previous = candidates.get(candidate.id);
      const merged = merge(previous ? input.read(previous.item) : undefined, candidate);
      candidates.set(candidate.id, { id: candidate.id, lastSeenAt: merged.lastSeenAt, capturedAt: merged.capturedAt, item: input.append(merged) });
    }
    // Small metadata inventory only; do not load the multi-GB warehouse into V8.
    const old = (await client.query(`SELECT id, state_key, captured_at, first_seen_at, last_seen_at, seen_count, xmin::text AS row_version FROM football.${table} ORDER BY id`)).rows.map(normalizeStoredRow);
    const oldById = new Map(old.map(row => [row.id, row]));
    const mergedTimes = new Map(old.map(row => [row.id, row.last_seen_at || row.captured_at]));
    for (const state of candidates.values()) mergedTimes.set(state.id, latestIso(mergedTimes.get(state.id), state.lastSeenAt, state.capturedAt));
    const retained = [...mergedTimes].sort((a, b) => (Date.parse(b[1]) || 0) - (Date.parse(a[1]) || 0)
      || Buffer.compare(Buffer.from(b[0]), Buffer.from(a[0]))).slice(0, kind === "odds" ? oddsStateLimit : predictionStateLimit).map(([id]) => id);
    inventories.set(table, retained); const keep = new Set(retained);
    for (const page of statePages(sorted(candidates.values()), keep)) {
      const pending = [], ids = [];
      for (const descriptor of page) {
        const state = input.read(descriptor.item);
        const previous = oldById.get(state.id);
        if (previous) {
          if (String(previous.state_key || "") !== String(state.stateKey || "")) throw new Error("native projection state id collision");
          // Preserve the metadata-only fast path for unchanged predictions.
          if (kind === "prediction") {
            const first = earliestIso(previous.first_seen_at, previous.captured_at, state.firstSeenAt, state.capturedAt);
            const last = latestIso(previous.last_seen_at, previous.captured_at, state.lastSeenAt, state.capturedAt) || first;
            const count = Math.max(1, Number(previous.seen_count || 1), state.seenCount || 1);
            if (!(Date.parse(state.lastSeenAt || state.capturedAt) > Date.parse(previous.last_seen_at || previous.captured_at))
              && previous.captured_at === first && previous.first_seen_at === first && previous.last_seen_at === last && previous.seen_count === count) continue;
          }
          ids.push(state.id);
        }
        pending.push(state);
      }
      const stored = await readStoredStates(client, kind, ids, oldById);
      assertUnchanged();
      // PostgreSQL need not return ANY results in the canonical byte order.
      for (const state of pending) {
        let prior = stored.get(state.id);
        if (prior?.payload === null) {
          prior = (await readStoredStates(client, kind, [state.id], oldById)).get(state.id);
          assertUnchanged();
        }
        // Legacy noncanonical rows remain noncanonical, as in the exporter.
        yield rowFromState(prior ? merge(canonical(prior), state) : state, kind);
      }
    }
    } finally { input.close(); scratch.delete(input); if (input === archiveRows) archiveRows = null; }
  }
  return {
    kind: "native-generation", path: active.context.generationDir || `generation:${publication.generationId}`,
    bytes: 0, publication, meta, fingerprint, prepare, assertUnchanged, stageImmutableRows,
    tableRows(table) {
      assertOpen(); if (!client) throw new Error("native source requires transaction preparation");
      if (table === "match_snapshots") return matchRows();
      if (table === "source_snapshots") return sourceRows();
      if (table === "odds_snapshots") return stateRows("odds");
      if (table === "prediction_snapshots") return stateRows("prediction");
      throw new Error("unsupported native source table");
    },
    activeIds(table) { if (!inventories.has(table)) throw new Error("native active inventory has not completed"); return inventories.get(table); },
    hasPrivateAudit: () => false,
    beforeCommit() {
      const lockDir = storePaths(storeDir).pointerLockDir;
      try { pointerLock = acquirePointerCommitLock({ lockDir }); }
      catch (timeout) {
        if (handoffStarted || pointerLock || !client || options.mode !== "incremental" || options.force !== false
          || Object.keys(options).sort().join() !== "force,mode" || !inventories.has("prediction_snapshots")
          || !process.env.FOOTBALL_OFFICIAL_PG_HANDOFF) throw timeout;
        handoffStarted = true;
        return waitForCaptureHandoff({ timeout, lockDir, client, fingerprint, lease, assertUnchanged }).then(proof => {
          proof.checkTime();
          pointerLock = acquirePointerCommitLock({ lockDir, timeoutMs: 0 });
          assertUnchanged();
          assertStagedFile();
          proof.checkTime();
          handoffReceipt = { type: "projection-lock-handoff-acquired", runId: proof.runId, waitMs: proof.waitMs };
        });
      }
      assertUnchanged(); // Lock remains held through COMMIT or ROLLBACK.
      assertStagedFile();
    },
    close() {
      if (closed) return; closed = true;
      try {
        let failure;
        for (const resource of scratch) {
          try { resource.close(); } catch (error) { failure ||= error; }
        }
        scratch.clear();
        if (failure) throw failure;
      }
      finally { try { pointerLock?.release(); } finally { lease.release(); } }
      // Diagnostic only. Success still requires a committed run and readback.
      if (handoffReceipt) try { console.warn(JSON.stringify(handoffReceipt)); } catch { /* best effort */ }
    },
  };
}
module.exports = { createPostgresGenerationSource, rowFromState, readPostgresReferenceSnapshot, spoolGenerationRows };
