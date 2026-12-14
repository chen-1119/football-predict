"use strict";

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createFileJsonPayload, isFileJsonPayload, fileJsonPayloadChunks, verifyFileJsonPayload,
  MAX_FILE_JSON_BYTES, FILE_JSON_CHUNK_BYTES,
} = require("../scripts/postgresFileJsonPayload.cjs");
const { insertBatches, streamIteratorInsert } = require("../scripts/postgresProjectionSync.cjs");
const { snapshotUpsertConflict } = require("../scripts/postgresSnapshotUpsert.cjs");
const { withPostgresTransaction } = require("../server/postgresStore.cjs");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "football-pg-json-parts-"));
let sequence = 0;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const spool = raw => {
  const filePath = path.join(dir, `${sequence++}.json`);
  fs.writeFileSync(filePath, raw);
  return createFileJsonPayload(filePath, { bytes: Buffer.byteLength(raw), sha256: sha(raw) });
};
const consume = async payload => {
  const chunks = [];
  for await (const piece of fileJsonPayloadChunks(payload)) chunks.push(piece);
  return chunks.join("");
};
const options = (client, rows, extra = {}) => ({
  client, table: "source_snapshots", columns: ["id", "source", "captured_at", "payload"],
  rows, conflict: snapshotUpsertConflict("source_snapshots"), jsonColumns: ["payload"], ...extra,
});
const row = (id, payload) => ({ id, source: "sporttery:public-reference", captured_at: "2026-09-27T00:00:00.000Z", payload });

const fakeDatabase = ({ onParts, onExisting, failAt, statementTimeoutMs = 0, toastOptions = ['pglz', 'lz4'] } = {}) => {
  const state = { calls: [], committed: new Map(), pending: null, parts: new Map(),
    text: new Map(), json: new Map(),
    maxPartBytes: 0, maxBatchBytes: 0, assembled: 0, released: false, normalBatches: [], sessionChanges: [] };
  const client = {
    async query(sql, values = []) {
      const normalized = sql.trim().replace(/\s+/g, " ");
      state.calls.push(normalized);
      if (normalized.startsWith("SELECT current_setting('statement_timeout')")) return { rows: [{ statement_timeout: String(statementTimeoutMs), statement_timeout_ms: statementTimeoutMs, toast_compression: 'pglz', toast_options: toastOptions }] };
      if (normalized.startsWith('SELECT set_config(')) { state.sessionChanges.push({ sql: normalized, value: values[0] }); return { rows: [] }; }
      if (normalized.startsWith("BEGIN")) { state.pending = new Map(state.committed); return { rows: [] }; }
      if (normalized === "ROLLBACK") { state.pending = null; state.parts.clear(); state.text.clear(); state.json.clear(); return { rows: [] }; }
      if (normalized === "COMMIT") { state.committed = state.pending; state.pending = null; state.parts.clear(); state.text.clear(); state.json.clear(); return { rows: [] }; }
      if (normalized.startsWith('SELECT (source IS NOT DISTINCT FROM')) {
        assert.match(normalized, /encode\(sha256\(convert_to\(payload::text, 'UTF8'\)\), 'hex'\) = \$4::text/);
        assert(normalized.endsWith('FROM football.source_snapshots WHERE id=$1 FOR UPDATE'));
        const prior = state.pending?.get(values[0]);
        if (onExisting) onExisting(state);
        return { rows: prior ? [{ unchanged: prior.source === values[1] && prior.captured_at === values[2] && sha(prior.payload) === values[3] }] : [] };
      }
      if (normalized.startsWith("CREATE TEMP TABLE")) {
        const name = normalized.split(' ')[3];
        if (name.endsWith('_text')) { assert.match(normalized, /^CREATE TEMP TABLE projection_json_parts_[a-f0-9]{24}_text \(body text NOT NULL\) ON COMMIT DROP$/); state.text.set(name, null); }
        else if (name.endsWith('_json')) { assert.match(normalized, /^CREATE TEMP TABLE projection_json_parts_[a-f0-9]{24}_json \(body json NOT NULL\) ON COMMIT DROP$/); state.json.set(name, null); }
        else { assert.match(normalized, /^CREATE TEMP TABLE projection_json_parts_[a-f0-9]{24} \(seq integer PRIMARY KEY, piece text NOT NULL\) ON COMMIT DROP$/); state.parts.set(name, new Map()); }
        return { rows: [] };
      }
      if (normalized.startsWith("INSERT INTO projection_json_parts_")) {
        if (normalized.includes('SELECT string_agg(piece')) {
          if (failAt === 'assembly') throw new Error('injected assembly failure');
          assert.match(normalized, /^INSERT INTO projection_json_parts_[a-f0-9]{24}_text SELECT string_agg\(piece, '' ORDER BY seq\) FROM projection_json_parts_[a-f0-9]{24}$/);
          const names = normalized.match(/^INSERT INTO (\w+).* FROM (\w+)$/);
          const ordered = [...state.parts.get(names[2])].sort((a, b) => a[0] - b[0]);
          assert.deepEqual(ordered.map(([seq]) => seq), ordered.map((_, index) => index));
          state.text.set(names[1], ordered.map(([, piece]) => piece).join(''));
          return { rows: [], rowCount: 1 };
        }
        if (normalized.includes('SELECT body::json FROM')) {
          const names = normalized.match(/^INSERT INTO (\w+) SELECT body::json FROM (\w+)$/);
          assert(names && state.text.has(names[2]) && state.json.has(names[1]));
          const value = state.text.get(names[2]); JSON.parse(value); state.json.set(names[1], value);
          return { rows: [], rowCount: 1 };
        }
        if (failAt === "parts") throw new Error("injected parts failure");
        const target = normalized.match(/^INSERT INTO (\w+)/)[1], parts = state.parts.get(target);
        assert.ok(parts);
        let batchBytes = 0;
        for (let index = 0; index < values.length; index += 2) {
          assert.equal(typeof values[index + 1], "string");
          const bytes = Buffer.byteLength(values[index + 1]);
          state.maxPartBytes = Math.max(state.maxPartBytes, bytes);
          batchBytes += bytes + 12;
          assert.ok(!parts.has(values[index]));
          parts.set(values[index], values[index + 1]);
        }
        state.maxBatchBytes = Math.max(state.maxBatchBytes, batchBytes);
        if (onParts) onParts(state);
        return { rows: [], rowCount: values.length / 2 };
      }
      if (normalized.startsWith("INSERT INTO football.source_snapshots")) {
        assert.ok(state.pending, "writer must use caller transaction");
        if (normalized.includes('SELECT $1, $2, $3, body FROM')) {
          assert.match(normalized, /SELECT \$1, \$2, \$3, body FROM projection_json_parts_[a-f0-9]{24}_json/);
          assert.ok(!normalized.includes("::jsonb"));
          assert(!normalized.includes('payload::text'));
          assert(normalized.endsWith('ON CONFLICT (id) DO UPDATE SET source=EXCLUDED.source, captured_at=EXCLUDED.captured_at,payload=EXCLUDED.payload'));
          assert.equal(values.length, 3);
          const target = normalized.match(/FROM (projection_json_parts_\w+)/)[1];
          const payload = state.json.get(target); assert.equal(typeof payload, 'string');
          state.pending.set(values[0], { source: values[1], captured_at: values[2], payload });
          state.assembled++;
          return { rows: [], rowCount: 1 };
        }
        state.normalBatches.push(values.length / 4);
        for (let index = 0; index < values.length; index += 4) {
          state.pending.set(values[index], { source: values[index + 1], captured_at: values[index + 2], payload: values[index + 3] });
        }
        return { rows: [], rowCount: values.length / 4 };
      }
      if (normalized.startsWith("DROP TABLE")) { const name=normalized.split(' ')[2]; state.parts.delete(name); state.text.delete(name); state.json.delete(name); return { rows: [] }; }
      throw new Error(`Unexpected fake query: ${normalized}`);
    },
    release() { state.released = true; },
  };
  return { state, client, pool: { connect: async () => client } };
};

after(() => {
  assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith("football-pg-json-parts-"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('projection writer has a finite response budget separate from ordinary readers', async () => {
  const { createProjectionWritePool } = require('../scripts/postgresProjectionSync.cjs');
  const { createPostgresPool } = require('../server/postgresStore.cjs');
  const prior = process.env.FOOTBALL_POSTGRES_URL;
  process.env.FOOTBALL_POSTGRES_URL = 'postgres://localhost/football_test';
  const writer = createProjectionWritePool('incremental'), reader = createPostgresPool({ queryTimeoutMillis: 30000 });
  try { assert.equal(writer.options.query_timeout, 120000); assert.equal(reader.options.query_timeout, 30000); assert.throws(() => createProjectionWritePool('invalid')); }
  finally { await writer.end(); await reader.end(); if (prior === undefined) delete process.env.FOOTBALL_POSTGRES_URL; else process.env.FOOTBALL_POSTGRES_URL = prior; }
});

for (const [name, statementTimeoutMs, toastOptions, expected] of [
  ['unlimited', 0, ['pglz', 'lz4'], ['90000', 'lz4', 'pglz', '0']],
  ['operator-stricter', 15000, ['pglz', 'lz4'], ['15000', 'lz4', 'pglz', '15000']],
  ['no-lz4-support', 0, ['pglz'], ['90000', '0']],
]) test('source assembly local settings restore after '+name, async () => {
  const { withSourceFileAssemblySession } = require('../scripts/postgresProjectionSync.cjs');
  const db = fakeDatabase({ statementTimeoutMs, toastOptions });
  assert.deepEqual(await withSourceFileAssemblySession(db.client, async () => ({ rowCount: 1 })), { rowCount: 1 });
  assert.deepEqual(db.state.sessionChanges.map(r => r.value), expected);
  assert(db.state.sessionChanges.every(r => r.sql.endsWith(',true)')));
});

test("file descriptors are immutable, internally branded and strictly bounded", async () => {
  const payload = spool('{"ok":true}');
  assert.ok(isFileJsonPayload(payload));
  assert.ok(Object.isFrozen(payload));
  assert.equal(isFileJsonPayload({ ...payload }), false);
  assert.equal(isFileJsonPayload(Object.create(payload)), false);
  assert.equal(isFileJsonPayload(null), false);
  assert.equal(isFileJsonPayload(payload.filePath), false);
  await assert.rejects(consume({ ...payload }), /Unbranded/);
  for (const maxBytes of [0, -1, Infinity, 1.5, MAX_FILE_JSON_BYTES + 1]) {
    assert.throws(() => createFileJsonPayload(payload.filePath, { ...payload, maxBytes }), /Invalid bounded/);
  }
  assert.throws(() => createFileJsonPayload(payload.filePath, { ...payload, bytes: MAX_FILE_JSON_BYTES + 1 }), /Invalid bounded/);
  assert.throws(() => createFileJsonPayload(payload.filePath, { ...payload, bytes: payload.bytes + 1 }), { code: "POSTGRES_FILE_JSON_SIZE_MISMATCH" });
  assert.throws(() => createFileJsonPayload(payload.filePath, { ...payload, sha256: "wrong" }), /Invalid bounded/);
  assert.throws(() => createFileJsonPayload(dir, { bytes: 2, sha256: sha("{}") }), /regular single-link/);
});

test("UTF-8 codepoints crossing read boundaries retain original text and each piece stays bounded", async () => {
  const raw = '{ "z": "' + "x".repeat(FILE_JSON_CHUNK_BYTES - 12) + "汉字⚽😺é".repeat(90000) + '", "a": 1 }\n';
  const payload = spool(raw), chunks = [], rawHash = crypto.createHash("sha256");
  for await (const piece of fileJsonPayloadChunks(payload, { onBytes: bytes => rawHash.update(bytes) })) {
    assert.ok(Buffer.byteLength(piece) <= FILE_JSON_CHUNK_BYTES);
    assert.ok(!piece.includes("\ufffd"));
    chunks.push(piece);
  }
  assert.ok(chunks.length > 3);
  assert.equal(chunks.join(""), raw);
  assert.equal(rawHash.digest("hex"), sha(raw));
});

test("rejects hash mismatch, invalid UTF-8, hardlinks and mutation before or during reads", async () => {
  const initial = spool('{"a":1}');
  const wrongHash = createFileJsonPayload(initial.filePath, { bytes: initial.bytes, sha256: "0".repeat(64) });
  await assert.rejects(consume(wrongHash), { code: "POSTGRES_FILE_JSON_HASH_MISMATCH" });
  const invalid = spool(Buffer.from([0x22, 0xf0, 0x28, 0x8c, 0x28, 0x22]));
  await assert.rejects(consume(invalid), { code: "POSTGRES_FILE_JSON_UTF8_INVALID" });
  fs.writeFileSync(initial.filePath, '{"a":2}');
  await assert.rejects(consume(initial), { code: "POSTGRES_FILE_JSON_CHANGED" });
  const linked = spool("{}");
  fs.linkSync(linked.filePath, path.join(dir, "hardlink.json"));
  assert.throws(() => createFileJsonPayload(linked.filePath, linked), /regular single-link/);
  await assert.rejects(consume(linked), /regular single-link/);
  const during = spool('"' + "a".repeat(FILE_JSON_CHUNK_BYTES * 2) + '"');
  const iterator = fileJsonPayloadChunks(during);
  assert.equal((await iterator.next()).done, false);
  fs.appendFileSync(during.filePath, " ");
  await assert.rejects(async () => { for await (const ignored of iterator) void ignored; }, /byte limit|changed/);
});

test("final component symbolic links are never admitted", t => {
  const original = spool("{}");
  const link = path.join(dir, "symlink.json");
  try { fs.symlinkSync(original.filePath, link, "file"); }
  catch (error) {
    if (process.platform === "win32" && ["EPERM", "EACCES"].includes(error.code)) {
      t.skip("Windows account cannot create file symlinks");
      return;
    }
    throw error;
  }
  assert.throws(() => createFileJsonPayload(link, original), /regular single-link/);
});

const verifyIndexPipeline = async () => {
  for (const failure of [null, "database", "iterator"]) {
    const rows = ["a", "b", "c"].map(letter => ({
      id: "public-reference-index:row:" + letter.repeat(64), source: "sporttery:public-reference-index",
      captured_at: null, payload: JSON.stringify({ letter }),
    }));
    const calls = [];
    let active = 0, prepared = 0;
    const client = { async query(sql, values) {
      assert.match(sql, /INSERT INTO football.source_snapshots/);
      assert.equal(active++, 0);
      calls.push(values[0]);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (failure === "database") throw new Error("database failed");
      return { rowCount: 1 };
    } };
    async function* input() {
      for (const row of rows) {
        if (prepared) assert.equal(active, 1);
        prepared++;
        if (prepared === 2 && failure === "iterator") throw new Error("iterator failed");
        yield row;
      }
    }
    const sourceTimings = { indexBatches: 0, indexElapsedMs: 0, indexWaitMs: 0, otherMs: 0, files: [] };
    const operation = streamIteratorInsert(options(client, [], {
      iterator: input(), mapper: row => row, batchRows: 1, sourceTimings,
    }));
    if (failure) {
      await assert.rejects(operation, new RegExp(failure + " failed"));
      assert.equal(prepared, 2);
      assert.deepEqual(calls, [rows[0].id]);
    } else {
      const result = await operation;
      assert.equal(sourceTimings.indexBatches, rows.length);
      assert.deepEqual(calls, rows.map(row => row.id));
      assert.deepEqual(result.activeIds, calls);
      assert.equal(result.hash, sha(rows.map(row => row.id + "\0" + row.payload + "\n").join("")));
      assert.equal(result.written, rows.length);
    }
    assert.equal(active, 0);
  }
};

test("mixed rows preserve inventory and exact table hash while reading the file once into bounded parts", async () => {
  await verifyIndexPipeline();
  const raw = '{ "version": "public-reference-decisions-v2", "z": "' + "中文⚽😺".repeat(800000) + '", "a": 1 }\n';
  const payload = spool(raw), rows = [row("a", '{"n":1}'), row("archive", payload), row("z", '{"n":2}')];
  const db = fakeDatabase();
  const open = fs.openSync, read = fs.readSync;
  let opens = 0, bytesRead = 0;
  fs.openSync = function (file, ...args) { if (file === payload.filePath) opens++; return open.call(this, file, ...args); };
  fs.readSync = function (...args) { const bytes = read.apply(this, args); bytesRead += bytes; return bytes; };
  let result;
  try {
    result = await withPostgresTransaction(db.pool, client => streamIteratorInsert({
      ...options(client, rows), iterator: rows, mapper: value => value, collectRows: true,
    }));
  } finally { fs.openSync = open; fs.readSync = read; }
  assert.equal(opens, 1);
  assert.equal(bytesRead, payload.bytes);
  assert.deepEqual(result.activeIds, ["a", "archive", "z"]);
  assert.equal(result.written, 3);
  assert.deepEqual(result.rows, rows);
  assert.equal(result.hash, sha('a\0{"n":1}\narchive\0' + raw + '\nz\0{"n":2}\n'));
  assert.equal(db.state.committed.get("archive").payload, raw);
  assert.equal(db.state.committed.get("archive").source, rows[1].source);
  assert.equal(db.state.committed.get("archive").captured_at, rows[1].captured_at);
  assert.ok(db.state.maxPartBytes <= FILE_JSON_CHUNK_BYTES);
  assert.ok(db.state.maxBatchBytes <= 4 * 1024 * 1024);
  assert.ok(db.state.calls.filter(sql => sql.startsWith("INSERT INTO projection_json_parts_")).length >= 3);
  assert.deepEqual(db.state.normalBatches, [1, 1]);
  assert.equal(db.state.parts.size, 0);
  assert.ok(db.state.calls.some(sql => sql.startsWith("DROP TABLE projection_json_parts_")));
  assert.ok(db.state.released);
});

test('unchanged file sources still verify complete bytes and hashes without reassembling PostgreSQL text', async () => {
  const raw = '{ "球队": "中文⚽", "z": 1 }\n', payload = spool(raw), db = fakeDatabase();
  const input = row('archive', payload);
  assert.equal(await withPostgresTransaction(db.pool, client => insertBatches(options(client, [input]))), 1);
  const start = db.state.calls.length;
  const result = await withPostgresTransaction(db.pool, client => streamIteratorInsert({
    ...options(client, [input]), iterator: [input], mapper: value => value,
  }));
  assert.equal(result.written, 1); assert.deepEqual(result.activeIds, ['archive']);
  assert.equal(result.hash, sha('archive\0' + raw + '\n'));
  assert.equal(db.state.assembled, 1);
  assert(!db.state.calls.slice(start).some(sql => sql.startsWith('CREATE TEMP TABLE')));
  const changedText = spool(JSON.stringify(JSON.parse(raw)));
  assert.equal(await withPostgresTransaction(db.pool, client => insertBatches(options(client, [row('archive', changedText)]))), 1);
  assert.equal(db.state.committed.get('archive').payload, JSON.stringify(JSON.parse(raw)));
  assert.equal(db.state.assembled, 2);

  // Locked no-op must also reject invalid UTF-8 around the block boundary.
  const width = FILE_JSON_CHUNK_BYTES - 3;
  for (const offset of [0, 1, 2, 3, 4]) {
    const prefix = Buffer.from('"' + 'a'.repeat(width - offset - 1));
    const raw = Buffer.concat([prefix, Buffer.from('⚽🌏' + 'b'.repeat(width * 2) + '"')]);
    const hash = crypto.createHash("sha256");
    await verifyFileJsonPayload(spool(raw), bytes => hash.update(bytes));
    assert.equal(hash.digest("hex"), sha(raw));
    for (const invalid of [[0xf0, 0x80, 0x80, 0x80], [0xfe], [0xe2, 0x82]]) {
      await assert.rejects(verifyFileJsonPayload(spool(Buffer.concat([prefix, Buffer.from(invalid)]))),
        { code: "POSTGRES_FILE_JSON_UTF8_INVALID" });
    }
  }
});

test('unchanged lookup cannot bypass source mutation or metadata updates', async () => {
  const raw = '{"original":true}\n', payload = spool(raw); let mutate = false;
  const db = fakeDatabase({ onExisting: () => { if (mutate) { mutate = false; fs.appendFileSync(payload.filePath, ' '); } } });
  const input = row('archive', payload);
  await withPostgresTransaction(db.pool, client => insertBatches(options(client, [input])));
  const before = new Map(db.state.committed); mutate = true;
  await assert.rejects(withPostgresTransaction(db.pool, client => insertBatches(options(client, [input]))), /changed/);
  assert.deepEqual(db.state.committed, before);
  const fresh = spool(raw), next = { ...row('archive', fresh), source: 'changed-source' };
  assert.equal(await withPostgresTransaction(db.pool, client => insertBatches(options(client, [next]))), 1);
  assert.equal(db.state.committed.get('archive').source, 'changed-source');
  assert.equal(db.state.committed.get('archive').payload, raw);
  assert.equal(db.state.text.size, 0); assert.equal(db.state.json.size, 0);
});

test("ordinary row batches respect byte and row limits and retain fail-closed affected-row checks", async () => {
  const db = fakeDatabase(), rows = Array.from({ length: 5 }, (_, index) => row(String(index), JSON.stringify({ value: "中".repeat(12) })));
  await withPostgresTransaction(db.pool, client => insertBatches(options(client, rows, { batchBytes: 250, batchRows: 3 })));
  assert.deepEqual(db.state.normalBatches, [2, 2, 1]);
  await assert.rejects(insertBatches(options(db.client, rows, { maxRowBytes: 20 })), { code: "POSTGRES_INLINE_ROW_LIMIT" });
  await assert.rejects(insertBatches(options(db.client, rows, { batchRows: 0 })), /byte\/row bound/);
  await assert.rejects(insertBatches(options(db.client, rows, { table: "source_snapshots; DROP TABLE x" })), /insert target/);
  await assert.rejects(insertBatches(options({ query: async () => ({ rowCount: 0 }) }, rows.slice(0, 1), { requireAffectedRows: true })), { code: "POSTGRES_FAIL_CLOSED_UPSERT_INCOMPLETE" });
});

test("file payloads cannot enter other tables, columns, jsonb, or custom conflict SQL", async () => {
  const payload = spool("{}"), db = fakeDatabase(), rows = [row("archive", payload)];
  for (const extra of [
    { table: "match_snapshots" }, { columns: ["id", "source", "payload", "captured_at"] },
    { jsonbColumns: ["payload"] }, { conflict: "ON CONFLICT DO NOTHING" },
    { rows: [{ ...rows[0], source: payload, payload: "{}" }] },
  ]) await assert.rejects(insertBatches(options(db.client, rows, extra)), /only allowed/);
  assert.equal(db.state.calls.length, 0);
});

test("tamper or database errors roll back all previous rows and never commit partial archive text", async () => {
  for (const failAt of ["parts", "assembly", "tamper", "hash"]) {
    const raw = JSON.stringify({ padding: "x".repeat(9 * 1024 * 1024) });
    let payload = spool(raw), changed = false;
    if (failAt === "hash") payload = createFileJsonPayload(payload.filePath, { ...payload, sha256: "0".repeat(64) });
    const db = fakeDatabase({ failAt, onParts: () => {
      if (failAt === "tamper" && !changed) {
        changed = true;
        fs.appendFileSync(payload.filePath, " ");
      }
    } });
    await assert.rejects(withPostgresTransaction(db.pool, client => insertBatches(options(client, [row("before", "{}"), row("archive", payload)]))), /injected|changed|byte limit|hash does not match/);
    assert.equal(db.state.committed.size, 0);
    assert.equal(db.state.parts.size, 0);
    assert.equal(db.state.pending, null);
    assert.equal(db.state.assembled, 0);
    assert.equal(db.state.calls.at(-1), "ROLLBACK");
    assert.ok(!db.state.calls.includes("COMMIT"));
    assert.ok(db.state.released);
  }
});
