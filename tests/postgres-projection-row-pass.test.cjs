"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bundle = require("../server/dataGenerationBundle.cjs");
const store = require("../server/dataGenerationStore.cjs");
const { createPostgresGenerationSource } = require("../scripts/postgresGenerationSource.cjs");

const odds = "odds-history.json", predictions = "prediction-snapshots.json";
const clock = "2030-01-01T01:02:03.000Z";
const row = { sourceMatchId: "10001", signature: "sig", featureSnapshotHash: "evidence",
  phase: "pre-match", capturedAt: clock, text: "甲".repeat(92000) };
const ledger = { version: 3, updatedAt: clock, rows: [row], extra: [{ proof: "A" }] };

function fixture(t, replacements = {}) {
  const root = fs.realpathSync(os.tmpdir());
  const storeDir = fs.mkdtempSync(path.join(root, "football-row-pass-"));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(storeDir)), root);
    assert.ok(path.basename(storeDir).startsWith("football-row-pass-"));
    fs.rmSync(storeDir, { recursive: true, force: true });
  });
  const options = { storeDir, publicDataDir: path.join(storeDir, "public") };
  fs.mkdirSync(options.publicDataDir);
  const paths = store.storePaths(storeDir);
  function publish(sourceCycleId) {
    const data = {
      "matches-current.json": [], "matches-history.json": [],
      "sync-meta.json": { sourceCycleId, updatedAt: clock, files: { predictionSnapshots: 1 } },
      "model-calibration.json": { version: "fixture", generatedAt: clock },
      "external-signals.json": { matches: {} },
      [odds]: { rows: [{ sourceMatchId: "10001" }], extra: [{ proof: "A" }] },
      [predictions]: ledger, ...replacements,
    };
    // Deliberately use the store directly so that semantic errors can be
    // encoded in a file with a genuine, matching manifest digest.
    const files = Object.fromEntries(Object.entries(data).map(([name, value]) =>
      [name, { bytes: typeof value === "string" ? value : JSON.stringify(value), rows: value?.rows?.length || 0 }]));
    return store.commitDataGeneration({ storeDir, sourceCycleId, committedAt: clock,
      files, coreFiles: Object.keys(files) });
  }
  const first = publish("first");
  const readers = path.join(paths.root, "readers");
  return { options, paths, publish, first, file: name => path.join(first.context.generationDir, name),
    leases: () => fs.existsSync(readers) ? fs.readdirSync(readers).filter(n => n.endsWith(".json")) : [],
    resolve: () => bundle.resolveActivePublication({ ...options, prepareProjectionRows: true }) };
}

// Count actual bytes, including the metadata reader's unselected ranges.
// Do not infer work from elapsed time or a counter supplied by the subject.
function observe(f, run, beforeOpen = () => {}) {
  const open = fs.openSync, read = fs.readSync, close = fs.closeSync;
  const descriptors = new Map(), stats = [];
  const names = new Map([odds, predictions].map(name => [f.file(name), name]));
  try {
    fs.openSync = function (filename, ...rest) {
      const name = names.get(filename);
      if (!name) return open.call(fs, filename, ...rest);
      const entry = { name, bytes: 0, locked: fs.existsSync(f.paths.pointerLockDir) };
      beforeOpen(entry);
      const fd = open.call(fs, filename, ...rest);
      descriptors.set(fd, entry);
      stats.push(entry);
      return fd;
    };
    fs.readSync = function (fd, ...rest) {
      const n = read.call(fs, fd, ...rest);
      const entry = descriptors.get(fd);
      if (entry) entry.bytes += n;
      return n;
    };
    fs.closeSync = function (fd) {
      descriptors.delete(fd);
      return close.call(fs, fd);
    };
    run();
    assert.equal(descriptors.size, 0);
    return stats;
  } finally {
    fs.openSync = open;
    fs.readSync = read;
    fs.closeSync = close;
  }
}

test("native projection removes one scan per rows file and retains the independent locked hash", t => {
  const f = fixture(t);
  const ordinary = observe(f, () => {
    const active = bundle.resolveActivePublication(f.options);
    const lease = bundle.acquireGenerationReadLease({ ...f.options, context: active.context,
      generationId: active.identity.generationId });
    lease.release();
  });
  const projected = observe(f, () => {
    const source = createPostgresGenerationSource(f.options);
    try {
      assert.equal(source.publication.generationId, f.first.pointer.generationId);
      assert.equal(source.publication.manifestHash, f.first.pointer.manifestHash);
      assert.equal(f.leases().length, 1);
      source.assertUnchanged();
    } finally { source.close(); }
  });
  for (const name of [predictions, odds]) {
    const before = ordinary.filter(r => r.name === name);
    const after = projected.filter(r => r.name === name);
    assert.equal(after.length, name === predictions ? 3 : 2);
    assert.equal(before.length, after.length + 1);
    assert.equal(after.filter(r => r.locked).length, 1);
    assert.equal(after.at(-1).locked, true);
    for (const read of [...before, ...after]) assert.equal(read.bytes, fs.statSync(f.file(name)).size);
  }
  assert.deepEqual(f.leases(), []);
});

test("mainline projection preserves UTF-8 row content and rejects disabling semantics", t => {
  const f = fixture(t);
  const active = f.resolve();
  const ordinary = bundle.resolveActivePublication(f.options);
  assert.deepEqual(active.identity, ordinary.identity);
  assert.deepEqual(bundle.readPublicationJson(active, predictions), ledger);
  const stats = bundle.validateGenerationBundle(active.context);
  assert.equal(stats.predictionRows, 1);
  assert.equal(stats.oddsRows, 1);
  assert.throws(() => bundle.resolveActivePublication({ ...f.options, prepareProjectionRows: true,
    validatePayloadSemantics: false }), e => e.code === "ACTIVE_GENERATION_INVALID"
      && e.details.causeCode === "PUBLICATION_OPTION_INVALID");
});

test("a noncompact ledger retains the same original metadata and row bytes", t => {
  const raw = JSON.stringify(ledger, null, 2);
  const f = fixture(t, { [predictions]: raw });
  const active = f.resolve();
  assert.deepEqual(bundle.readPublicationJson(active, predictions), ledger);
  assert.equal(fs.readFileSync(f.file(predictions), "utf8"), raw);
  assert.notEqual(active.context, f.resolve().context);
});

for (const name of [odds, predictions]) {
  test(name + " rejects corruption outside rows before admission and does not trust caller-supplied reads", t => {
    const f = fixture(t);
    const pass = store.resolveCurrentProjectionGeneration(f.options);
    const original = fs.readFileSync(f.file(name), "utf8");
    const changed = original.replace('"proof":"A"', '"proof":"B"');
    assert.notEqual(original, changed);
    fs.writeFileSync(f.file(name), changed);
    assert.throws(() => createPostgresGenerationSource({ ...f.options, reads: pass.reads }),
      err => err.code === "ACTIVE_GENERATION_INVALID" && err.details.causeCode === "FILE_HASH_MISMATCH");
    assert.throws(() => store.validateGenerationDirectory({ generationDir: f.first.context.generationDir,
      reads: pass.reads }, pass), { code: "FILE_HASH_MISMATCH" });
    assert.deepEqual(f.leases(), []);
  });

  test(name + " rejects a same-size edit between admission and locked lease validation", t => {
    const f = fixture(t);
    const changed = fs.readFileSync(f.file(name), "utf8").replace('"proof":"A"', '"proof":"B"');
    let edited = false;
    assert.throws(() => observe(f, () => {
      const source = createPostgresGenerationSource(f.options);
      source.close();
    }, entry => {
      if (edited || !entry.locked || entry.name !== name) return;
      edited = true;
      fs.writeFileSync(f.file(name), changed);
    }), { code: "FILE_HASH_MISMATCH" });
    assert.equal(edited, true);
    assert.equal(fs.existsSync(f.paths.pointerLockDir), false);
    assert.deepEqual(f.leases(), []);
  });
}

test("native projection still rejects invalid row counts, metadata binding and malformed JSON", t => {
  for (const data of [{ ...ledger, rows: [] }, { ...ledger, version: 4 }, '{"rows":[1,]}']) {
    const f = fixture(t, { [predictions]: data });
    assert.throws(() => createPostgresGenerationSource(f.options), { code: "ACTIVE_GENERATION_INVALID" });
    assert.deepEqual(f.leases(), []);
  }
});

test("leased pre-staging rejects replacement, rotation and changed identity and releases scratch", async t => {
  for (const scenario of ["changed", "rotated", "identity", "stable"]) {
    const f = fixture(t), scratch = path.join(f.options.storeDir, "scratch");
    fs.mkdirSync(scratch);
    const source = createPostgresGenerationSource({ ...f.options, referenceTempDir: scratch });
    try {
      assert.throws(() => source.stageImmutableRows("wrong"), /invalid projection staging request/);
      assert.equal(source.stageImmutableRows(source.fingerprint), true);
      assert.equal(f.leases().length, 1);
      assert.ok(fs.readdirSync(scratch).length);
      assert.throws(() => source.stageImmutableRows(source.fingerprint), /invalid projection staging request/);
      if (scenario === "rotated") f.publish("second");
      if (scenario === "identity") source.publication.generationId = "other";
      if (scenario === "changed") {
        const file = f.file(predictions);
        // Windows can refuse a direct overwrite of an open source handle.
        fs.renameSync(file, file + ".previous");
        fs.copyFileSync(file + ".previous", file);
      }
      let queries = 0;
      const client = { query() { queries++; throw new Error("fixture database boundary"); } };
      await assert.rejects(source.prepare(client, { mode: "incremental" }),
        scenario === "stable" ? /fixture database boundary/ : scenario === "rotated"
          ? { code: "DATA_GENERATION_POINTER_CHANGED" } : /staged .* changed/);
      assert.equal(queries, Number(scenario === "stable"));
      if (scenario === "changed") assert.throws(() => source.beforeCommit(), /staged prediction source changed/);
    } finally { source.close(); }
    assert.deepEqual(fs.readdirSync(scratch), []);
    assert.deepEqual(f.leases(), []);
    assert.equal(fs.existsSync(f.paths.pointerLockDir), false);
  }
});

test("a rotated generation cannot commit and the failed caller still releases lock and lease", t => {
  const f = fixture(t);
  const source = createPostgresGenerationSource(f.options);
  try {
    const second = f.publish("second");
    assert.notEqual(second.pointer.generationId, source.publication.generationId);
    assert.throws(() => source.assertUnchanged(), { code: "DATA_GENERATION_POINTER_CHANGED" });
    assert.throws(() => source.beforeCommit(), { code: "DATA_GENERATION_POINTER_CHANGED" });
    assert.equal(fs.existsSync(f.paths.pointerLockDir), true);
  } finally { source.close(); }
  assert.equal(fs.existsSync(f.paths.pointerLockDir), false);
  assert.deepEqual(f.leases(), []);
});

for (const name of [odds, predictions]) {
  test(name + " reports a bad digest before a same-length syntax error", t => {
    const f = fixture(t);
    const original = fs.readFileSync(f.file(name));
    original[0] = 0x21;
    fs.writeFileSync(f.file(name), original);
    for (const resolve of [f.resolve, () => bundle.resolveActivePublication(f.options)]) {
      assert.throws(resolve, err => err.code === "ACTIVE_GENERATION_INVALID"
        && err.details.causeCode === "FILE_HASH_MISMATCH");
    }
    assert.deepEqual(f.leases(), []);
  });
}

test("a correct digest retains the JSON error instead of admitting the failed traversal", t => {
  const f = fixture(t, { [odds]: '{"rows":[1,]}' });
  assert.throws(f.resolve, err => err.code === "ACTIVE_GENERATION_INVALID"
    && err.details.causeCode === "FILE_JSON_INVALID");
  assert.deepEqual(f.leases(), []);
});

test("byte corruption in a later file outranks a correctly hashed earlier syntax error", t => {
  const f = fixture(t, { [odds]: '{"rows":[1,]}' });
  const files = f.first.context.manifest.files.map(item => item.path);
  assert.ok(files.indexOf(odds) < files.indexOf(predictions));
  const valid = fs.readFileSync(f.file(predictions), "utf8");
  fs.writeFileSync(f.file(predictions), valid.replace('"proof":"A"', '"proof":"B"'));
  assert.throws(f.resolve, err => err.code === "ACTIVE_GENERATION_INVALID"
    && err.details.causeCode === "FILE_HASH_MISMATCH");
  assert.deepEqual(f.leases(), []);
});

test("the error path checks the pinned generation even if the current pointer rotates", t => {
  const f = fixture(t, { [odds]: '{"rows":[1,]}' });
  const second = f.publish("second");
  const firstPointer = JSON.stringify(f.first.pointer);
  const secondPointer = JSON.stringify(second.pointer);
  const invalid = path.join(second.context.generationDir, predictions);
  fs.appendFileSync(invalid, " ");
  fs.writeFileSync(f.paths.currentPointer, firstPointer);
  let rotated = false;
  assert.throws(() => observe(f, () => f.resolve(), entry => {
    if (entry.name === odds && !rotated) {
      rotated = true;
      fs.writeFileSync(f.paths.currentPointer, secondPointer);
    }
  }), err => err.code === "ACTIVE_GENERATION_INVALID" && err.details.causeCode === "FILE_JSON_INVALID");
  assert.equal(rotated, true);
  assert.deepEqual(f.leases(), []);
});
