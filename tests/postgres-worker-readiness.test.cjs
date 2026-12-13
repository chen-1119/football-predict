"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const protocol = require("../scripts/postgresWorkerReadProtocol.cjs");
const input = { storeDir: path.resolve("fixture-store"), publicDataDir: path.resolve(__dirname, "../public/data"),
  phase: "readiness", validationStep: { ok: true }, generationStep: { ok: true }, projectionStep: { ok: true } };
const identity = { mode: "active-generation", generationId: "generation-fixture", manifestHash: "a".repeat(64), sourceCycleId: "cycle-fixture", committedAt: "2026-10-17T00:00:00Z" };

// The runtime session and observation reader run together, using the actual
// worker protocol and generation errors. No persistent PG or data files.
function readinessFixture(fault = "", overrides = {}, mutableCycles = null) {
  const store = require("../server/dataGenerationStore.cjs");
  const main = { filename: require.resolve("../scripts/postgresWorkerReadChild.cjs") };
  const parentFile = path.join(path.dirname(main.filename), "runSyncWorker.cjs");
  const proc = { ppid: 123, platform: "linux", execPath: "/usr/bin/node",
    argv: ["/usr/bin/node", main.filename], execArgv: ["--max-old-space-size=256"],
    env: { SERVER_STORE_DIR: input.storeDir, NODE_OPTIONS: "--expose-gc" } }, trace = [];
  if (fault === "not-linux") proc.platform = "win32";
  if (fault === "args") proc.argv.push("--extra");
  if (fault === "exec-args") proc.execArgv.push("--inspect");
  if (fault === "node-options") proc.env.NODE_OPTIONS = "--trace-warnings";
  if (fault === "store") proc.env.SERVER_STORE_DIR += "-other";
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
    "node:fs": {
      readlinkSync(file) {
        assert.equal(file, "/proc/123/exe");
        return fault === "parent-exe" ? "/other/node" : proc.execPath;
      },
      readFileSync(file) {
        if (file === "/proc/123/cmdline") {
          if (fault === "parent-command" || (fault === "parent-close" && trace.includes("unlease"))) return "other";
          return [proc.execPath, parentFile, "--loop", ""].join("\0");
        }
        if (mutableCycles) return JSON.stringify({ sourceCycleId: mutableCycles[reads++] });
        return JSON.stringify((fault === "mutable" && ++reads === 2) || fault === "mutable-first" ? {} : source);
      },
    },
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
    const mod = { exports: {}, parent: fault === "nested" ? {} : main };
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
test("stable requested cycle B may reuse generation A on direct and reopened reads, without accepting drift", async () => {
  for (const fault of ["clean", ""]) {
    const stable = readinessFixture(fault, {}, ["request-B", "request-B"]);
    const result = await stable.observe();
    assert.equal(result.ready, true);
    assert.equal(result.public.mutableSourceCycleId, "request-B");
    for (const part of [result.public, result.generation, result.postgres]) {
      assert.equal(part.sourceCycleId, identity.sourceCycleId);
    }
    assert.equal(stable.trace.filter(x => x === "connect").length, fault ? 1 : 2);
    for (const pair of [["request-B", "request-C"], ["", ""], [null, null], [" ", " "]]) {
      assert.equal((await readinessFixture(fault, {}, pair).observe()).ready, false);
    }
  }
  for (const key of Object.keys(identity)) {
    const drift = readinessFixture("", { [key]: "changed" }, ["request-B", "request-B"]);
    assert.equal((await drift.observe()).ready, false, key);
    assert(!drift.trace.includes("source"));
  }
  for (const fault of ["source", "moved", "active"]) {
    assert.equal((await readinessFixture(fault, {}, ["request-B", "request-B"]).observe()).ready, false);
  }
});
test("only the dedicated Linux worker with its fixed launch parameters and directories can reopen", async () => {
  for (const fault of ["not-linux", "args", "exec-args", "node-options", "store", "nested", "parent-exe", "parent-command", "public"]) {
    const f = readinessFixture(fault);
    const value = await f.observe(fault === "public" ? { publicDataDir: path.resolve("other-public") } : {});
    assert.equal(value.ready, false, fault);
    assert.equal(f.trace.filter(x => x === "connect").length, 1, fault);
  }
  const changed = readinessFixture("parent-close");
  assert.equal((await changed.observe()).ready, false);
  assert(changed.trace.includes("unlease"));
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
