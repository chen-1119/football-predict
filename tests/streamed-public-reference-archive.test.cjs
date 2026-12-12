"use strict";
const { test, after } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { buildStreamedPublicReferenceArchive: build } = require("../server/streamedPublicReferenceArchive.cjs");
const { buildPublicReferenceArchive, buildPublicReferenceIndex, SOURCE_ID, INDEX_ID, resolveIndexedPublicReferenceEvidence } = require("../server/publicReferenceArchive.cjs");
const { isFileJsonPayload, fileJsonPayloadChunks } = require("../scripts/postgresFileJsonPayload.cjs");
const { spoolGenerationRows, createPostgresGenerationSource } = require("../scripts/postgresGenerationSource.cjs");
const { fixture, trust, auditAt } = require("../scripts/verifyPublicReferencePairs.cjs");
const { buildReferencePerformanceFromSnapshotFile, buildReferencePerformanceWithPairs } = require("../server/referencePairedBaseline.cjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "football-stream-reference-test-")); let sequence = 0;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const payload = fixtures => ({ updatedAt: auditAt, retentionDays: 31, rows: [],
  publicReferenceDecisions: fixtures.map(value => value.record), publicReferenceEvidence: fixtures.map(value => value.entry) });
function context(value) {
  const directory = path.join(root, String(sequence++)); fs.mkdirSync(directory);
  const text = typeof value === "string" ? value : JSON.stringify(value);
  fs.writeFileSync(path.join(directory, "prediction-snapshots.json"), text);
  return { generationDir: directory, manifest: { files: [{ path: "prediction-snapshots.json", bytes: Buffer.byteLength(text), sha256: sha(text) }] } };
}
after(() => { trust.cleanup(); assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir())); fs.rmSync(root, { recursive: true, force: true }); });
test("complete paired history larger than the old 32 MiB JSON index preserves exact totals and rejects missing unrelated evidence", () => {
  const fixtures=Array.from({length:33},(_,index)=>fixture({id:String(887000+index)}));
  for(const value of fixtures)value.record.retainedDiagnosticPadding="x".repeat(1024*1024);
  const input=payload(fixtures),matches=fixtures.map(value=>value.match),options={matches,trustRegistry:trust.registry,generatedAt:auditAt};
  assert.ok(Buffer.byteLength(JSON.stringify(input.publicReferenceDecisions))>32*1024*1024);
  const c=context(input),filePath=path.join(c.generationDir,"prediction-snapshots.json");
  const repair=require('../scripts/releaseWorkerCodeRepair.cjs');
  const indexProof=repair.measureReferenceIndexProof(filePath,require('../server/streamedJsonObjectArrays.cjs').streamJsonObjectArrays,
    require('../src/services/publicReferenceDecision.cjs').attestPublicReferenceDecision);
  const digest=crypto.createHash('sha256');
  for(const record of input.publicReferenceDecisions) {const raw=Buffer.from(JSON.stringify(record));digest.update(String(raw.length)+':');digest.update(raw);}
  assert.equal(indexProof.corpusSha256,digest.digest('hex'));assert.equal(indexProof.sourceSha256,c.manifest.files[0].sha256);
  assert.equal(indexProof.records,33);assert.equal(indexProof.originalIndexBound,32*1024*1024);
  assert.equal(indexProof.originalCountBound,100000);assert.equal(indexProof.originalAttestationAll,true);
  assert(indexProof.serializedChars>indexProof.originalIndexBound&&indexProof.compressedIndexBytes<=indexProof.originalIndexBound);
  const expected=buildReferencePerformanceWithPairs({...options,snapshotPayload:input});
  assert.deepEqual(buildReferencePerformanceFromSnapshotFile({...options,filePath}),expected);
  const missing={...input,publicReferenceEvidence:input.publicReferenceEvidence.slice(1)};
  fs.writeFileSync(filePath,JSON.stringify(missing));
  assert.throws(()=>buildReferencePerformanceFromSnapshotFile({...options,matches:matches.slice(1),filePath}),/PUBLIC_REFERENCE_EVIDENCE_BINDING_MISSING/);
});
test("incompressible reference ledger still fails the unchanged bounded index admission", () => {
  const fixtures=Array.from({length:34},(_,index)=>fixture({id:String(887100+index)}));
  for(const value of fixtures)value.record.retainedDiagnosticPadding=crypto.randomBytes(1024*1024).toString("base64");
  const c=context(payload(fixtures)),filePath=path.join(c.generationDir,"prediction-snapshots.json");
  assert.throws(()=>buildReferencePerformanceFromSnapshotFile({matches:fixtures.map(value=>value.match),filePath,trustRegistry:trust.registry,generatedAt:auditAt}),/REFERENCE_DECISION_INDEX_LIMIT/);
});
test("streamed archive and every odd/even Merkle shard preserve old JSON bytes including evidence order and duplicate retention", async () => {
  for (const fixtures of [[], [fixture({ id: "888001" })], [fixture({ id: "888002" }), fixture({ id: "888003" }), fixture({ id: "888004" })]]) {
    const input = payload(fixtures); input.publicReferenceEvidence.reverse();
    if (fixtures.length) input.publicReferenceEvidence.push(structuredClone(input.publicReferenceEvidence[0]), { referenceHash: "a".repeat(64), evidence: { orphan: true } });
    const archive = buildPublicReferenceArchive(input), index = buildPublicReferenceIndex(archive);
    const actual = build(context(input), { tempDir: root, inlineBytes: 0 }); const scratch = actual.directory;
    try {
      const rows = [];
      for (const row of actual.rows()) {
        let text = row.payload;
        if (isFileJsonPayload(text)) { text = ""; for await (const piece of fileJsonPayloadChunks(row.payload)) text += piece; }
        rows.push({ id: row.id, payload: text });
      }
      assert.deepEqual(rows, [{ id: SOURCE_ID, payload: JSON.stringify(archive) }, { id: INDEX_ID, payload: JSON.stringify(index.manifest) }, ...index.shards.map(row => ({ id: row.id, payload: JSON.stringify(row.payload) }))]);
      assert.equal(actual.archiveSha256, sha(JSON.stringify(archive)));
      for (const shard of index.shards) assert.equal(resolveIndexedPublicReferenceEvidence(actual.manifest, JSON.parse(rows.find(row => row.id === shard.id).payload), shard.payload.record.contentHash).ok, true);
    } finally { actual.close(); }
    assert.equal(fs.existsSync(scratch), false);
  }
});
test("invalid trailing input/binding/missing evidence, bounded scratch, and duplicate records fail without leftover scratch", () => {
  const original = payload([fixture({ id: "888005" })]);
  const cases = [() => { const p = structuredClone(original); p.publicReferenceEvidence[0].evidence.probabilityModel.version = "tampered"; return p; },
    () => ({ ...original, publicReferenceEvidence: [] }), () => ({ ...original, publicReferenceDecisions: [original.publicReferenceDecisions[0], original.publicReferenceDecisions[0]] })];
  for (const make of cases) {
    const c = context(make()); const before = fs.readdirSync(root);
    assert.throws(() => build(c, { tempDir: root }), /BINDING_INVALID|BINDING_MISSING|RECORD_INVALID/);
    assert.deepEqual(fs.readdirSync(root), before);
  }
  for (const options of [{ maxArchiveBytes: 10 }, { maxItems: 1 }]) {
    const c = context(original), before = fs.readdirSync(root); assert.throws(() => build(c, { tempDir: root, ...options }), { code: "POSTGRES_REFERENCE_ARCHIVE_LIMIT" }); assert.deepEqual(fs.readdirSync(root), before);
  }
  const c = context(JSON.stringify(original).slice(0, -1) + ',"rows":[1,]}'), before = fs.readdirSync(root);
  assert.throws(() => build(c, { tempDir: root }), { code: "FILE_JSON_INVALID" }); assert.deepEqual(fs.readdirSync(root), before);
  assert.throws(() => build(context('{"publicReferenceEvidence":[],"publicReferenceEvidence":null}'), { tempDir: root }), { code: "FILE_JSON_INVALID" });
});
test("per-source lookups retain input order, duplicates and only live ring slots", () => {
  const rows = [{ id: "stale" }, { id: "sporttery_7", n: 1 }, { sourceMatchId: "8" },
    { sourceMatchId: " 7 ", n: 2 }, { id: "sporttery_7", n: 1 }, { id: "sporttery_7", n: 3 }];
  const stored = context({ rows });
  for (const [limit, complete] of [[6, true], [5, false], [3, false], [1, false]]) {
    const spool = spoolGenerationRows(stored, "prediction-snapshots.json", limit, root, complete);
    try {
      const retained = rows.slice(-limit);
      for (const key of ["7", "8", "stale", "missing", "7"]) {
        const expected = retained.filter(row => (row.sourceMatchId || row.id.replace(/^sporttery_/, "")).trim() === key);
        assert.deepEqual([...spool.rowsForSource(key)], expected);
      }
      assert.deepEqual([...spool.rows()], retained);
      spool.assertSourceUnchanged();
    } finally { spool.close(); }
  }
});
test("absent legacy reference arrays stay absent; row spooling retains the original tail without retaining reference objects", () => {
  const c = context({ rows: [{ id: "old" }, { id: "middle", unicode: "球队⚽" }, { id: "last" }], publicReferenceEvidence: [{ ignored: true }] });
  assert.equal(build(c, { tempDir: root }), null);
  const spool = spoolGenerationRows(c, "prediction-snapshots.json", 2, root), scratch = spool.directory;
  try {
    assert.deepEqual([...spool.rows()], [{ id: "middle", unicode: "球队⚽" }, { id: "last" }]);
    assert.deepEqual([...spool.rowsForSource("middle")], [{ id: "middle", unicode: "球队⚽" }]);
    const state = { id: "state", firstSeenAt: auditAt, payload: { original: true, direction: "X" } };
    assert.deepEqual(spool.read(spool.append(state)), state);
  } finally { spool.close(); }
  assert.equal(fs.existsSync(scratch), false);
  assert.throws(() => spoolGenerationRows(c, "prediction-snapshots.json", 2, root, true), /complete native archive row inventory/);
});
test("complete row spools retain exact bounded tails and revalidate every original byte before reuse", () => {
  const input = { rows: [{ id: "old" }, { id: "middle", unicode: "球队⚽" }, { id: "last" }], publicReferenceEvidence: [{ original: true }] };
  const stored = context(input), file = path.join(stored.generationDir, "prediction-snapshots.json");
  const spool = spoolGenerationRows(stored, "prediction-snapshots.json", 1000000, root, true);
  try {
    const originalRead = fs.readSync;
    let verifiedBytes = 0;
    fs.readSync = function (...args) { const bytes = originalRead.apply(this, args); verifiedBytes += bytes; return bytes; };
    try { spool.assertSourceUnchanged(); } finally { fs.readSync = originalRead; }
    assert.equal(verifiedBytes, stored.manifest.files[0].bytes);
    assert.deepEqual([...spool.rows(2)], input.rows.slice(-2));
    assert.deepEqual([...spool.rows(1)], input.rows.slice(-1));
    assert.deepEqual([...spool.rows()], input.rows);
    for (const invalid of [0, -1, 1.5, 1000001, NaN]) assert.throws(() => [...spool.rows(invalid)], /tail limit/);
    fs.writeFileSync(file, JSON.stringify(input).replace('"original":true', '"original":null'));
    assert.throws(() => spool.assertSourceUnchanged(), /source changed/);
  } finally { spool.close(); spool.close(); }
  assert.equal(fs.existsSync(spool.directory), false);
  assert.throws(() => spool.assertSourceUnchanged(), /closed/);
});

test("reused original row spool rejects replaced input identity and corrupted retained items", () => {
  const stored = context({ rows: [{ id: "original" }], publicReferenceEvidence: [] });
  const file = path.join(stored.generationDir, "prediction-snapshots.json"), saved = fs.readFileSync(file);
  const spool = spoolGenerationRows(stored, "prediction-snapshots.json", 1000000, root, true);
  try {
    fs.renameSync(file, file + ".original"); fs.writeFileSync(file, saved);
    assert.throws(() => spool.assertSourceUnchanged(), /source changed/);
    const descriptor = fs.openSync(path.join(spool.directory, "states.json"), "r+");
    try { fs.writeSync(descriptor, Buffer.from("!"), 0, 1, 0); } finally { fs.closeSync(descriptor); }
    assert.throws(() => [...spool.rows(1)], /scratch integrity invalid/);
  } finally { spool.close(); }
  assert.equal(fs.existsSync(spool.directory), false);
});

test("native source reuses one disk spool through matches and prediction tails and cleans success, rejection and early close", async () => {
  const { commitCurrentDataGeneration } = require("../server/dataGenerationBundle.cjs");
  const collect = async iterator => { const rows = []; for await (const row of iterator) rows.push(row); return rows; };
  for (const mode of ["success", "changed", "early-close"]) {
    const directory = path.join(root, "reuse-" + mode), publicDataDir = path.join(directory, "public"), storeDir = path.join(directory, "store");
    fs.mkdirSync(publicDataDir, { recursive: true });
    const example = fixture({ id: "888009" });
    delete example.match.archivedPreMatchPrediction;
    const input = payload([example]);
    input.rows = Array.from({ length: 501 }, (_, index) => ({ id: "snapshot-" + index, sourceMatchId: "888009", capturedAt: auditAt, preserved: index }));
    const payloads = { "matches-current.json": [example.match], "matches-history.json": [], "prediction-snapshots.json": input,
      "odds-history.json": { rows: [] }, "sync-meta.json": { sourceCycleId: "spool-reuse-" + mode, updatedAt: auditAt },
      "external-signals.json": { updatedAt: auditAt, matches: {} }, "model-calibration.json": { version: "qa", generatedAt: auditAt } };
    for (const [name, value] of Object.entries(payloads)) fs.writeFileSync(path.join(publicDataDir, name), JSON.stringify(value));
    const committed = commitCurrentDataGeneration({ storeDir, publicDataDir, sourceCycleId: "spool-reuse-" + mode, committedAt: auditAt });
    const source = createPostgresGenerationSource({ storeDir, publicDataDir, predictionLimit: 500, referenceTempDir: directory });
    const originalOpen = fs.openSync, spoolPaths = [];
    fs.openSync = function (file, flags, ...args) {
      if (path.basename(String(file)) === "states.json" && flags === "wx+") spoolPaths.push(path.dirname(file));
      return originalOpen.call(this, file, flags, ...args);
    };
    try {
      await source.prepare({ async query() { return { rows: [] }; } }, { mode: "incremental" });
      assert.equal((await collect(source.tableRows("match_snapshots"))).length, 1);
      assert.equal(spoolPaths.length, 1);
      assert.equal(fs.existsSync(spoolPaths[0]), true);
      if (mode === "early-close") continue;
      if (mode === "changed") {
        const file = path.join(committed.context.generationDir, "prediction-snapshots.json");
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"retentionDays":31', '"retentionDays":32'));
        await assert.rejects(() => collect(source.tableRows("prediction_snapshots")), /source changed/);
      } else {
        const predictions = await collect(source.tableRows("prediction_snapshots"));
        assert.equal(predictions.length, 500);
        assert.deepEqual(predictions.map(row => JSON.parse(row.payload).preserved).sort((left, right) => left - right), Array.from({ length: 500 }, (_, index) => index + 1));
      }
      assert.equal(spoolPaths.length, 1);
      assert.equal(fs.existsSync(spoolPaths[0]), false);
    } finally {
      fs.openSync = originalOpen;
      source.close(); source.close();
      assert(spoolPaths.every(directory => !fs.existsSync(directory)));
    }
  }
});

test("scratch initialization failures leave neither reference nor state directories", () => {
  const c = context(payload([fixture({ id: "888006" })]));
  for (const operation of ["chmodSync", "openSync"]) {
    const original = fs[operation], before = fs.readdirSync(root);
    fs[operation] = function (file, ...args) {
      const name = path.basename(String(file));
      if (name.startsWith("football-pg-") || ["items.jsonl", "states.json"].includes(name)) {
        const error = new Error("injected scratch initialization failure"); error.code = "ENOSPC"; throw error;
      }
      return original.call(fs, file, ...args);
    };
    try {
      assert.throws(() => build(c, { tempDir: root }), { code: "ENOSPC" });
      assert.deepEqual(fs.readdirSync(root), before);
      assert.throws(() => spoolGenerationRows(c, "prediction-snapshots.json", 2, root), { code: "ENOSPC" });
      assert.deepEqual(fs.readdirSync(root), before);
    } finally { fs[operation] = original; }
  }
});
test("more than 320 MiB of unique bound evidence emits full archive and all shards with a 256 MiB JS heap", () => {
  const directory = path.join(root, "large"); fs.mkdirSync(directory); const file = path.join(directory, "prediction-snapshots.json"), fd = fs.openSync(file, "wx");
  const records = [], evidenceHash = crypto.createHash("sha256").update("[");
  try {
    fs.writeSync(fd, '{"updatedAt":' + JSON.stringify(auditAt) + ',"retentionDays":31,"publicReferenceEvidence":[');
    for (let index = 0; index < 161; index++) {
      const value = fixture({ id: String(888100 + index), mutateSource: source => { source.probabilityModel.padding = "x".repeat(2 * 1024 * 1024); } });
      records.push(value.record); const encoded = (index ? "," : "") + JSON.stringify(value.entry);
      evidenceHash.update(encoded); fs.writeSync(fd, encoded);
    }
    evidenceHash.update("]"); fs.writeSync(fd, '],"publicReferenceDecisions":' + JSON.stringify(records) + ',"rows":[]}');
  } finally { fs.closeSync(fd); }
  const inputHash = crypto.createHash("sha256"), readFd = fs.openSync(file, "r"), buffer = Buffer.allocUnsafe(1024 * 1024);
  try { let size; while ((size = fs.readSync(readFd, buffer, 0, buffer.length, null))) inputHash.update(buffer.subarray(0, size)); } finally { fs.closeSync(readFd); }
  const bytes = fs.statSync(file).size; assert.ok(bytes > 320 * 1024 * 1024);
  const c = { generationDir: directory, manifest: { files: [{ path: "prediction-snapshots.json", bytes, sha256: inputHash.digest("hex") }] } }, contextPath = path.join(directory, "context.json"); fs.writeFileSync(contextPath, JSON.stringify(c));
  const program = `const fs=require('node:fs'),crypto=require('node:crypto');const {buildStreamedPublicReferenceArchive:build}=require(${JSON.stringify(require.resolve("../server/streamedPublicReferenceArchive.cjs"))});const {isFileJsonPayload,fileJsonPayloadChunks}=require(${JSON.stringify(require.resolve("../scripts/postgresFileJsonPayload.cjs"))});(async()=>{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),a=build(c,{tempDir:c.generationDir,inlineBytes:0});let shards=0,bytes=0;const h=crypto.createHash('sha256');try{for(const row of a.rows()){if(isFileJsonPayload(row.payload)){for await(const piece of fileJsonPayloadChunks(row.payload)){bytes+=Buffer.byteLength(piece);h.update(piece);}}else if(row.id.includes(':row:'))shards++;}process.stdout.write(JSON.stringify({rows:a.manifest.rowCount,shards,archiveContentHash:a.manifest.archiveContentHash,evidenceContentHash:a.manifest.evidenceContentHash,archiveSha:a.archiveSha256,readSha:h.digest('hex'),bytes,heap:process.memoryUsage().heapUsed,maxRssKiB:process.resourceUsage().maxRSS}));}finally{a.close();}})().catch(e=>{console.error(e);process.exitCode=1});`;
  const child = spawnSync(process.execPath, ["--max-old-space-size=256", "-e", program, contextPath], { encoding: "utf8", timeout: 180000, windowsHide: true, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr); const result = JSON.parse(child.stdout);
  assert.equal(result.rows, 161); assert.equal(result.shards, 161); assert.equal(result.archiveContentHash, sha(JSON.stringify(records))); assert.equal(result.evidenceContentHash, evidenceHash.digest("hex"));
  assert.equal(result.archiveSha, result.readSha); assert.ok(result.bytes > 320 * 1024 * 1024); assert.ok(result.heap < 256 * 1024 * 1024);
  assert.equal(fs.readdirSync(directory).some(name => name.startsWith("football-pg-reference-")), false);
});
