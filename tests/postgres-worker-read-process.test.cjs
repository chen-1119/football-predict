"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const protocol = require("../scripts/postgresWorkerReadProtocol.cjs");
const input = { storeDir: path.resolve("fixture-store"), publicDataDir: path.resolve("fixture-public"),
  phase: "readiness", validationStep: { ok: true }, generationStep: { ok: true }, projectionStep: { ok: true } };
const identity = { mode: "active-generation", generationId: "generation-fixture", manifestHash: "a".repeat(64), sourceCycleId: "cycle-fixture", committedAt: "2026-10-17T00:00:00Z" };
const countResult = { ok: true, storage: "postgres", counts: { oddsSnapshots: 3, predictionSnapshots: 7 }, publicationIdentity: identity };
function fixture(behavior) {
  const children = new Set(), spawned = [], signals = [];
  const owner = { requested: false, register: child => children.add(child), unregister: child => children.delete(child),
    interruptionError: () => Object.assign(Error("interrupted"), { code: "SYNC_WORKER_INTERRUPTED" }) };
  const module = { exports: {} }, file = require.resolve("../scripts/postgresWorkerReadProcess.cjs");
  const nativeRequire = require("node:module").createRequire(file);
  const mockRequire = name => name === "node:child_process" ? { spawn(...args) {
    spawned.push(args);
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stdin = new PassThrough();
    child.kill = signal => { signals.push(signal); behavior.kill?.(child, signal); return true; };
    let buffer = Buffer.alloc(0);
    child.stdin.on("data", b => { buffer = Buffer.concat([buffer, b]); });
    child.stdin.once("finish", () => behavior.run?.(child, JSON.parse(buffer)));
    return child;
  } } : nativeRequire(name);
  mockRequire.resolve = nativeRequire.resolve;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { require: mockRequire, module, Buffer, TextDecoder, process, setTimeout, clearTimeout, Error });
  const run = (action = "counts", overrides = {}) => module.exports.readPostgresWorkerInChild(action, input,
    { timeoutMs: 1000, terminateGraceMs: 20, forceSettleMs: 20, shutdownController: owner, ...overrides });
  return { owner, children, spawned, signals, run };
}
const respond = (child, request, result = countResult) => child.stdout.write(JSON.stringify({ version: protocol.VERSION, id: request.id, action: request.action, result }));
test("fixed owned child keeps inherited environment and only heap CLI flags", async () => {
  let instance;
  const f = fixture({ run(child, request) { instance = child; respond(child, request); child.emit("exit", 0, null); } });
  let resolved = false;
  const pending = f.run().then(result => { resolved = true; return result; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(resolved, false); assert.equal(f.children.size, 1);
  instance.emit("close", 0, null);
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), countResult); assert.equal(f.children.size, 0);
  const [exe, args, options] = f.spawned[0];
  assert.equal(exe, process.execPath); assert.equal(args.at(-1), require.resolve("../scripts/postgresWorkerReadChild.cjs"));
  assert(args.slice(0, -1).every(arg => /^--max-(old|semi)-space-size=\d+$/.test(arg)));
  assert.equal(options.env, process.env); assert.equal(options.shell, undefined); assert.equal(options.detached, false);
});
for (const kind of ["malformed", "wrong-id", "wrong-action", "negative-count", "identity-missing", "utf8", "extra-output"]) {
  test("IPC refuses " + kind, async () => {
    const f = fixture({ run(child, request) {
      if (kind === "malformed") child.stdout.write("{");
      else if (kind === "utf8") child.stdout.write(Buffer.from([0xc0, 0xaf]));
      else {
        const result = JSON.parse(JSON.stringify(countResult));
        if (kind === "negative-count") result.counts.oddsSnapshots = -1;
        if (kind === "identity-missing") delete result.publicationIdentity.manifestHash;
        respond(child, { ...request, ...(kind === "wrong-id" ? { id: "b".repeat(32) } : {}), ...(kind === "wrong-action" ? { action: "observation" } : {}) }, result);
        if (kind === "extra-output") child.stdout.write("another reply");
      }
      child.emit("close", 0, null);
    } });
    await assert.rejects(f.run(), { code: "SYNC_WORKER_READ_PROTOCOL" }); assert.equal(f.children.size, 0);
  });
}
test("oversized output is bounded and waits for owned close after SIGTERM", async () => {
  const f = fixture({ run(child) { child.stdout.write(Buffer.alloc(protocol.MAX_RESPONSE_BYTES + 1)); },
    kill(child) { setImmediate(() => child.emit("close", null, "SIGTERM")); } });
  await assert.rejects(f.run(), { code: "SYNC_WORKER_READ_IPC_LIMIT" }); assert.deepEqual(f.signals, ["SIGTERM"]); assert.equal(f.children.size, 0);
});
test("genuine over-budget completion stays rejected even with exit zero and valid data", async () => {
  const f = fixture({ run(child, request) { setTimeout(() => { respond(child, request); child.emit("close", 0, null); }, 35); } });
  await assert.rejects(f.run("counts", { timeoutMs: 20, terminateGraceMs: 30 }), { code: "SYNC_WORKER_COMMAND_TIMEOUT" });
  assert.equal(f.children.size, 0); assert.deepEqual(f.signals, ["SIGTERM"]);
});
test("unconfirmed close remains owned and cannot be accepted or forgotten", async () => {
  let child;
  const f = fixture({ run(value) { child = value; } });
  await assert.rejects(f.run("counts", { timeoutMs: 10 }), { code: "SYNC_WORKER_READ_CHILD_UNCONFIRMED" });
  assert.deepEqual(f.signals, ["SIGTERM", "SIGKILL"]); assert.equal(f.children.size, 1);
  await assert.rejects(f.run(), { code: "SYNC_WORKER_READ_CHILD_UNCONFIRMED" }); assert.equal(f.spawned.length, 1);
  child.emit("close", null, "SIGKILL"); assert.equal(f.children.size, 0);
});
test("shutdown before spawn refuses and shutdown during read cannot return success", async () => {
  const f = fixture({ run(child, request) { f.owner.requested = true; respond(child, request); child.emit("close", 0, null); } });
  await assert.rejects(f.run(), { code: "SYNC_WORKER_INTERRUPTED" }); assert.equal(f.children.size, 0);
  await assert.rejects(f.run(), { code: "SYNC_WORKER_INTERRUPTED" }); assert.equal(f.spawned.length, 1);
});
test("a failed exit never promotes a syntactically valid reply", async () => {
  const f = fixture({ run(child, request) { respond(child, request); child.emit("close", 1, null); } });
  await assert.rejects(f.run(), { code: "SYNC_WORKER_READ_FAILED" });
});
test("request strips caller pools and arbitrary extra objects and retains skipped gates", () => {
  const request = protocol.createRequest("observation", { ...input, pool: {}, projectionStep: { ok: true, skipped: true } }, "a".repeat(32));
  assert.equal(request.input.pool, undefined); assert.equal(request.input.projectionStep.skipped, true);
  assert.throws(() => protocol.validateRequest({ ...request, action: "query" }));
  assert.throws(() => protocol.validateRequest({ ...request, input: { ...request.input, sql: "SELECT 1" } }));
});

// The runtime session and observation reader run together, using the actual
// worker protocol and generation errors. No persistent PG or data files.
function readinessFixture(fault = "", overrides = {}) {
  const store = require("../server/dataGenerationStore.cjs");
  const main = { filename: require.resolve("../scripts/postgresWorkerReadChild.cjs") };
  const proc = { ppid: 123, env: {} }, trace = [];
  const published = { ...identity, generationId: "g-" + identity.manifestHash, committedAt: new Date(identity.committedAt).toISOString() };
  const source = { sourceCycleId: identity.sourceCycleId };
  const details = { lockDir: store.storePaths(input.storeDir).pointerLockDir, timeoutMs: 10_000 };
  if (fault === "lock") details.lockDir += "-other";
  if (fault === "limit") details.timeoutMs++;
  const timeout = new store.DataGenerationError("POINTER_LOCK_TIMEOUT", "private-path", details);
  let connections = 0, reads = 0;
  function pool() {
    return {
      async connect() {
        const id = ++connections;
        trace.push("connect");
        const meta = id === 2 ? { ...published, ...overrides } : published;
        return {
          async query(sql) {
            if (sql === "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY") return trace.push("begin");
            if (sql === "ROLLBACK") {
              trace.push("rollback");
              if (fault === "rollback") throw Error("private-path");
              return { command: fault === "no-ack" || (fault === "last-no-ack" && id === 2) ? "" : "ROLLBACK" };
            }
            if (sql.includes("FROM football.projection_meta")) {
              trace.push("identity");
              if (fault === "early") throw timeout;
              const rows = { data_publication_mode: meta.mode, data_generation_id: meta.generationId,
                manifest_hash: meta.manifestHash, data_generation_source_cycle_id: meta.sourceCycleId,
                committed_at: meta.committedAt };
              return { rows: Object.entries(rows).map(([key, value]) => ({ key, value })) };
            }
            if (sql.includes("FROM football.source_snapshots")) {
              trace.push("source");
              if (fault === "late") throw timeout;
              if (fault === "parent-after") proc.ppid++;
              return { rows: [{ payload: JSON.stringify(fault === "source" ? {} : source) }] };
            }
            throw Error("unexpected query");
          },
          release(error) {
            trace.push(error ? "discard" : "release");
            if (fault === "release") throw Error("private-path");
          },
        };
      },
      async end() {
        trace.push("end");
        if (fault === "end") throw Error("private-path");
        if (fault === "parent") proc.ppid++;
      },
    };
  }
  const mocks = {
    "node:fs": { readFileSync() { return JSON.stringify((fault === "mutable" && ++reads === 2) || fault === "mutable-first" ? {} : source); } },
    "../server/postgresStore.cjs": { createPostgresPool: pool },
    "../server/dataGenerationBundle.cjs": {
      acquireCommittedPostgresPublicationReadLease({ postgresIdentity }) {
        trace.push("lease");
        if (fault === "lookalike") throw Object.assign(Error("private-path"), { code: timeout.code, details });
        if (fault === "twice" || (connections === 1 && !["clean", "late", "active", "mutable-first", "switch-at-close"].includes(fault))) throw timeout;
        return { publication: { identity: postgresIdentity, context: { manifest: { files: [{ bytes: 10 }] } } },
          lease: { release: () => trace.push("unlease") } };
      },
      resolveActivePublication: () => ({ identity: published }),
      assertActivePublicationPointerUnchanged() {
        trace.push("pointer");
        if (["active", "moved"].includes(fault) || (fault === "switch-at-close" && trace.includes("end"))) throw Error("pointer changed");
      },
    },
  };
  const load = name => {
    const file = require.resolve("../scripts/" + name + ".cjs");
    const local = require("node:module").createRequire(file);
    const resolve = Object.assign(id => mocks[id] || local(id), { main });
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(file, "utf8"),
      { require: resolve, module: mod, __dirname: path.dirname(file), process: proc }, { filename: file });
    return mod.exports;
  };
  mocks["./postgresRuntimeReadSession.cjs"] = load("postgresRuntimeReadSession");
  const worker = load("postgresWorkerObservation");
  const observe = async (options = {}) => {
    const request = protocol.createRequest("observation", { ...input, ...options }, "b".repeat(32));
    const value = await worker.readPostgresWorkerObservation({ ...request.input,
      ...(fault === "borrowed" ? { pool: pool() } : {}) });
    const response = JSON.parse(JSON.stringify({ version: protocol.VERSION, id: request.id, action: "observation", result: value }));
    assert(!JSON.stringify(response).includes("private-path"));
    return protocol.validateResponse(response, request);
  };
  return { trace, observe, main, counts: () => worker.readPostgresWorkerCounts(input) };
}
test("only final readiness reopens a fresh validated read once, after confirmed cleanup", async () => {
  const f = readinessFixture();
  const value = await f.observe();
  assert.equal(value.ready, true);
  assert.deepEqual(value.postgres.readinessRetry, { pointerTimeout: true, attempted: true, opened: true });
  assert.deepEqual(f.trace, ["connect", "begin", "identity", "lease", "rollback", "release", "end",
    "connect", "begin", "identity", "lease", "source", "rollback", "release", "unlease", "end", "pointer"]);
  const plain = readinessFixture("clean"), result = await plain.observe();
  assert.equal(result.ready, true);
  assert.equal(result.postgres.readinessRetry, undefined);
  assert.equal(plain.trace.filter(x => x === "connect").length, 1);
});
test("wrong timeout, uncertain cleanup, changed parent and later failures cannot reopen", async () => {
  for (const fault of ["early", "late", "lookalike", "lock", "limit", "no-ack", "rollback", "release", "end", "parent", "active", "mutable-first", "switch-at-close"]) {
    const f = readinessFixture(fault), value = await f.observe();
    assert.equal(value.ready, false, fault);
    assert.deepEqual(value.blockers, ["postgres-worker-observation-unavailable"], fault);
    assert.equal(f.trace.filter(x => x === "connect").length, 1, fault);
    assert(f.trace.includes("end"), fault);
    if (["rollback", "no-ack"].includes(fault)) assert(f.trace.includes("discard"));
  }
});
test("second attempt cannot adopt a different batch or ignore a second failure", async () => {
  for (const key of Object.keys(identity)) {
    const f = readinessFixture("", { [key]: publishedChange(key) });
    assert.equal((await f.observe()).ready, false, key);
    assert.equal(f.trace.filter(x => x === "identity").length, 2, key);
    assert(!f.trace.includes("source"));
  }
  function publishedChange(key) { return key === "manifestHash" ? "c".repeat(64) : "different"; }
  for (const fault of ["twice", "moved", "parent-after", "source", "mutable"]) {
    const f = readinessFixture(fault), value = await f.observe();
    assert.equal(value.ready, false, fault);
    assert.equal(value.postgres.readinessRetry.attempted, true, fault);
    assert.equal(f.trace.filter(x => x === "connect").length, 2, fault);
    if (fault !== "twice") assert(f.trace.includes("unlease"));
  }
  const failedClose = readinessFixture("last-no-ack");
  assert.equal((await failedClose.observe()).ready, false);
  assert.deepEqual(failedClose.trace.slice(-3), ["discard", "unlease", "end"]);
});
test("no readiness retry for counts, borrowed pool, skipped or failed steps, other phases or external callers", async () => {
  for (const options of [{ phase: "pre-consolidated-publication" }, { validationStep: { ok: false } },
    { projectionStep: { ok: true, skipped: true } }, { generationStep: { ok: false } }]) {
    const f = readinessFixture();
    assert.equal((await f.observe(options)).ready, false);
    assert.equal(f.trace.filter(x => x === "connect").length, 1);
  }
  const external = readinessFixture(), borrowed = readinessFixture("borrowed"), counts = readinessFixture();
  external.main.filename = __filename;
  for (const f of [external, borrowed]) {
    assert.equal((await f.observe()).ready, false);
    assert.equal(f.trace.filter(x => x === "connect").length, 1);
  }
  assert(!borrowed.trace.includes("end"));
  await assert.rejects(counts.counts(), { code: "POINTER_LOCK_TIMEOUT" });
  assert.equal(counts.trace.filter(x => x === "connect").length, 1);
});
