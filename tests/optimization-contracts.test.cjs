"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  persistSemanticRows,
  reviewFromMatch,
  upsertResultOnlyReviews,
} = require("../scripts/postgresProjectionSync.cjs");
const { buildStreamedPublicReferenceArchive } = require("../server/streamedPublicReferenceArchive.cjs");
const { buildPublicReferenceArchive, SOURCE_ID } = require("../server/publicReferenceArchive.cjs");
const { isFileJsonPayload, fileJsonPayloadChunks } = require("../scripts/postgresFileJsonPayload.cjs");
const { fixture, trust, auditAt } = require("../scripts/verifyPublicReferencePairs.cjs");
const { fetchJsonBounded } = require("../scripts/syncCloudflareSportteryEvidence.cjs");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "football-opt-contracts-"));
let seq = 0;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");

after(() => {
  trust.cleanup();
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  fs.rmSync(root, { recursive: true, force: true });
});

test("upsertResultOnlyReviews skips redundant UPDATE when existing row is byte-identical", async () => {
  const match = {
    id: "sporttery_990001",
    sourceMatchId: "990001",
    eventVersion: "2026-09-01T12:00:00.000Z",
    kickoffTime: "2026-09-01T12:00:00.000Z",
    status: "FINISHED",
    scoreHome: 1,
    scoreAway: 1,
    resultSource: "sporttery:official-api",
    postMatchReview: {
      version: "post-match-review-v2",
      generatedAt: "2026-09-01T14:30:00.000Z",
      matchId: "sporttery_990001",
      sourceMatchId: "990001",
      eventVersion: "2026-09-01T12:00:00.000Z",
      settlement: { settledAt: "2026-09-01T14:30:00.000Z" },
      predictionReview: { formalBestStatus: null },
    },
  };
  const observation = {
    observation_id: "result:unchanged-test",
    result_identity: "1:1|sporttery:official-api",
    observed_at: "2026-09-01T14:30:00.000Z",
    is_official_final: true,
    payload: JSON.stringify({
      resultProvenance: { sourceMatchId: "990001", eventVersion: "2026-09-01T12:00:00.000Z" },
    }),
  };
  const review = reviewFromMatch(match, null, observation);
  const columns = [
    "review_id", "match_id", "decision_id", "observation_id", "settlement", "formal_hit",
    "review_reason", "adjustment", "settled_at", "payload",
  ];
  const queries = [];
  const identicalClient = {
    async query(sql, values) {
      queries.push({ sql: String(sql), values });
      if (String(sql).includes("FROM football.post_match_reviews AS existing_review")) {
        return {
          rowCount: 1,
          rows: [{
            review_id: review.review_id,
            match_id: review.match_id,
            decision_id: null,
            observation_id: review.observation_id,
            settlement: review.settlement,
            formal_hit: null,
            review_reason: review.review_reason,
            adjustment: review.adjustment,
            settled_at: new Date(review.settled_at),
            review_payload: review.payload,
            result_identity: observation.result_identity,
            observed_at: new Date(observation.observed_at),
            is_official_final: true,
            observation_payload: observation.payload,
          }],
        };
      }
      throw new Error("Should not execute INSERT when row is completely unchanged");
    },
  };
  const state = await upsertResultOnlyReviews(identicalClient, [review], columns);
  assert.equal(state.rebasedReviews, 0);
  assert.equal(state.unchangedReviewIds.size, 1);
  assert.equal(queries.length, 1);

  let inserted = 0;
  const changedClient = {
    async query(sql) {
      if (String(sql).includes("FROM football.post_match_reviews AS existing_review")) {
        return {
          rowCount: 1,
          rows: [{
            review_id: review.review_id,
            match_id: review.match_id,
            decision_id: null,
            observation_id: review.observation_id,
            settlement: review.settlement,
            formal_hit: null,
            review_reason: "old reason",
            adjustment: review.adjustment,
            settled_at: new Date(review.settled_at),
            review_payload: review.payload,
            result_identity: observation.result_identity,
            observed_at: new Date(observation.observed_at),
            is_official_final: true,
            observation_payload: observation.payload,
          }],
        };
      }
      if (String(sql).includes("INSERT INTO football.post_match_reviews")) {
        inserted += 1;
        return { rowCount: 1, rows: [{ review_id: review.review_id }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const changedState = await upsertResultOnlyReviews(changedClient, [review], columns);
  assert.equal(changedState.unchangedReviewIds.size, 0);
  assert.equal(inserted, 1);
});

test("persistSemanticRows guards semantic upserts with IS DISTINCT FROM", async () => {
  const executed = [];
  const client = {
    async query(sql) {
      executed.push(String(sql));
      return { rowCount: 1, rows: [] };
    },
  };
  const match = {
    id: "sporttery_990002",
    sourceMatchId: "990002",
    status: "FINISHED",
    kickoffTime: "2026-09-14T12:00:00Z",
    eventVersion: "2026-09-14T12:00:00Z",
    scoreHome: 2,
    scoreAway: 1,
    resultSource: "sporttery:official-api",
    resultObservedAt: "2026-09-14T14:00:00Z",
    postMatchReview: { generatedAt: "2026-09-14T14:01:00Z", predictionReview: { formalBestStatus: null } },
    archivedPreMatchPrediction: {
      capturedAt: "2026-09-14T11:00:00Z",
      cutoffTime: "2026-09-14T12:00:00Z",
      prediction: { tipCode: "1", oddsPoolCode: "HAD", recommendationAction: "reference", odds: 1.95 },
    },
  };
  await persistSemanticRows(client, [{ payload: JSON.stringify(match) }], "g-" + "a".repeat(64));
  const frozenInsert = executed.find((sql) => sql.includes("INSERT INTO football.frozen_recommendations"));
  const obsInsert = executed.find((sql) => sql.includes("INSERT INTO football.result_observations"));
  const reviewInsert = executed.find((sql) => sql.includes("INSERT INTO football.post_match_reviews"));
  assert.match(frozenInsert, /IS DISTINCT FROM/);
  assert.match(obsInsert, /IS DISTINCT FROM/);
  assert.match(reviewInsert, /IS DISTINCT FROM/);
});

test("buildStreamedPublicReferenceArchive uses one streaming pass for both decision and evidence orders", async () => {
  const fixtures = [fixture({ id: "990101" }), fixture({ id: "990102" })];
  const normalObj = {
    updatedAt: auditAt,
    retentionDays: 31,
    rows: [],
    publicReferenceDecisions: fixtures.map((f) => f.record),
    publicReferenceEvidence: fixtures.map((f) => f.entry),
  };
  const reversedObj = {
    updatedAt: auditAt,
    retentionDays: 31,
    publicReferenceEvidence: fixtures.map((f) => f.entry),
    publicReferenceDecisions: fixtures.map((f) => f.record),
    rows: [],
  };
  const expectedArchive = JSON.stringify(buildPublicReferenceArchive(normalObj));

  for (const [label, obj] of [["normal", normalObj], ["reversed", reversedObj]]) {
    const dir = path.join(root, `${label}-${seq++}`);
    fs.mkdirSync(dir);
    const text = JSON.stringify(obj);
    const snapPath = path.join(dir, "prediction-snapshots.json");
    fs.writeFileSync(snapPath, text);
    const ctx = {
      generationDir: dir,
      manifest: { files: [{ path: "prediction-snapshots.json", bytes: Buffer.byteLength(text), sha256: sha(text) }] },
    };
    const origOpen = fs.openSync;
    let snapOpens = 0;
    fs.openSync = function (file, ...args) {
      if (path.resolve(String(file)) === path.resolve(snapPath)) snapOpens += 1;
      return origOpen.call(fs, file, ...args);
    };
    let archive;
    try {
      archive = buildStreamedPublicReferenceArchive(ctx, { tempDir: root, inlineBytes: 0 });
    } finally {
      fs.openSync = origOpen;
    }
    try {
      // 1 open for selected metadata + 1 single streaming pass (down from 3 total opens).
      assert.equal(snapOpens, 2, `${label}: expected 2 total file opens (metadata + 1 streaming pass)`);
      let archiveJson = "";
      for (const row of archive.rows()) {
        if (row.id !== SOURCE_ID) continue;
        if (isFileJsonPayload(row.payload)) {
          for await (const chunk of fileJsonPayloadChunks(row.payload)) archiveJson += chunk;
        } else {
          archiveJson = row.payload;
        }
      }
      assert.equal(archiveJson, expectedArchive, `${label}: exact archive bytes preserved`);
    } finally {
      archive.close();
    }
  }
});

test("fetchJsonBounded surfaces network cause code in error message", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const cause = Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" });
    throw Object.assign(new Error("fetch failed"), { cause });
  };
  try {
    await assert.rejects(
      fetchJsonBounded("https://worker.example/api/sporttery-evidence", {}, {
        timeoutMs: 5000,
        maxBytes: 1024,
        label: "Cloudflare evidence pull",
      }),
      /Cloudflare evidence pull failed: fetch failed \(UND_ERR_CONNECT_TIMEOUT: connect timeout\)/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("readRuntimeFastResultInput in postgres-only mode reads receipt-bound finals beyond the legacy 256 cap", async () => {
  const envOverrides = {
    FOOTBALL_STORAGE_MODE: "postgres-only",
    FOOTBALL_POSTGRES_MODE: "primary",
    DATASTORE_READ_SOURCE: "postgres",
    CURRENT_MATCH_SOURCE: "postgres",
    ENABLE_SQLITE_EXPORT: "0",
    PRIVATE_MODEL_ARTIFACT_STORAGE: "postgres",
    POSTGRES_PROJECTION_SOURCE: "native-generation",
    FOOTBALL_POSTGRES_URL: "postgres://fixture@127.0.0.1:5432/football",
  };
  const prevEnv = Object.fromEntries(Object.keys(envOverrides).map((k) => [k, process.env[k]]));
  const sessionPath = require.resolve("../scripts/postgresRuntimeReadSession.cjs");
  const prevSessionCache = require.cache[sessionPath];
  const inputPath = require.resolve("../scripts/runtimeFastResultInput.cjs");
  const prevInputCache = require.cache[inputPath];

  const observations = Array.from({ length: 300 }, (_, i) => ({
    sourceMatchId: String(2040000 + i),
    eventVersion: "2026-10-12T18:45:00.000Z",
    kickoffTime: "2026-10-12T18:45:00.000Z",
    scoreHome: 2,
    scoreAway: 1,
    resultSource: "sporttery:official-api",
    observationSource: "sporttery-relay-endpoint-received-at",
    resultObservedAt: new Date(Date.parse("2026-11-29T00:00:00.000Z") - i * 60_000).toISOString(),
    settledAt: new Date(Date.parse("2026-11-29T00:00:00.000Z") - i * 60_000).toISOString(),
    sourceCycleId: `sporttery-relay:fixture-${i}`,
    datasetRevision: `sqlite-fast-result-r${9500 - i}`,
    promotionEligible: true,
    resultObservationFallback: false,
  }));
  let requestedIds = null;
  let closed = false;
  require.cache[sessionPath] = {
    id: sessionPath,
    filename: sessionPath,
    loaded: true,
    exports: {
      openPostgresRuntimeReadSession: async () => ({
        receipt: async () => ({ version: "sqlite-fast-result-receipt-v2", revision: 9500, observations }),
        historyForSourceIds: async (ids) => {
          requestedIds = ids;
          return ids.includes("2040264") ? [{ id: "sporttery_2040264", sourceMatchId: "2040264" }] : [];
        },
        close: async () => { closed = true; },
      }),
    },
  };
  delete require.cache[inputPath];
  Object.assign(process.env, envOverrides);
  try {
    const { readRuntimeFastResultInput } = require("../scripts/runtimeFastResultInput.cjs");
    const result = await readRuntimeFastResultInput({});
    assert.equal(result.storage, "postgres");
    assert.equal(closed, true);
    assert.equal(requestedIds.length, 300);
    assert.ok(requestedIds.includes("2040264"), "index 264 observation must not be truncated by legacy 256 cap");
    assert.equal(result.finals.length, 1);
    assert.equal(result.finals[0].id, "sporttery_2040264");
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (prevSessionCache) require.cache[sessionPath] = prevSessionCache;
    else delete require.cache[sessionPath];
    if (prevInputCache) require.cache[inputPath] = prevInputCache;
    else delete require.cache[inputPath];
  }
});

test("syncTeamEvidence treats unpublished openfootball history 404 as daily unavailable while keeping 503 and kleague 404 fatal", async () => {
  const { run } = require("../scripts/syncTeamEvidence.cjs");
  const sources = require("../scripts/teamEvidenceSources.cjs");
  const at = "2026-11-29T10:00:00.000Z";
  const makeDb = (matches) => {
    let rows = new Map(), pending = null, now = Date.parse(at);
    const client = {
      release() {},
      async query(sql, args = []) {
        if (sql.startsWith("BEGIN")) { pending = new Map(rows); return { rows: [] }; }
        if (sql === "COMMIT") { rows = pending; pending = null; return { rows: [] }; }
        if (sql === "ROLLBACK") { pending = null; return { rows: [] }; }
        if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
        if (sql.startsWith("SET ") || sql.includes("advisory")) return { rows: [] };
        if (sql.includes("clock_timestamp")) return { rows: [{ now: new Date(++now) }] };
        if (sql.includes("match_snapshots")) return { rows: matches.map((payload) => ({ payload })) };
        const current = pending || rows;
        if (sql.startsWith("INSERT INTO football.private_model_artifacts")) {
          const [key, version, generated, updated, json, sha, bytes] = args;
          current.set(key, {
            artifact_key: key, artifact_version: version, generated_at: generated, updated_at: updated,
            payload_json: json, payload_sha256: sha, payload_bytes: bytes,
          });
          return { rows: [] };
        }
        if (sql.includes("WHERE artifact_key=$1")) return { rows: current.has(args[0]) ? [current.get(args[0])] : [] };
        throw new Error("unexpected query: " + sql);
      },
    };
    return { pool: { connect: async () => client }, rows: () => rows };
  };

  // Monkey-patch sha only for the exact synthetic license text so the test stays 100% offline.
  const origSha = sources.sha;
  const fakeLicense = "synthetic-cc0-license-fixture";
  sources.sha = (buf) => (
    Buffer.from(buf).toString("utf8") === fakeLicense
      ? "36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673"
      : origSha(buf)
  );
  try {
    // 1. OpenFootball history 404 for 2026-27/de.2.json -> unavailable + 24h cooldown + ok: true
    const d1 = makeDb([{ businessDate: "2026-11-29", leagueName: "德国乙级联赛" }]);
    const report1 = await run({
      pool: d1.pool,
      clock: () => at,
      delay: async () => {},
      fetchImpl: async (url) => {
        if (url.endsWith("LICENSE.md")) return new Response(fakeLicense, { status: 200 });
        if (url.endsWith("2026-27/de.2.json")) return new Response("Not Found", { status: 404 });
        return new Response(JSON.stringify({
          name: "2. Bundesliga 2025/26",
          matches: [{ date: "2025-09-10", team1: "A", team2: "B", score: { ft: [1, 0] } }],
        }), { status: 200 });
      },
    });
    assert.equal(report1.ok, true);
    const unavail = report1.sources.find((s) => s.id === "history-de.2-2026-27");
    assert.equal(unavail.status, "unavailable");
    assert.equal(unavail.code, "TEAM_EVIDENCE_HTTP_404");
    const storedAttempt = JSON.parse(d1.rows().get("team-evidence-attempt-history-de.2-2026-27").payload_json);
    assert.equal(storedAttempt.status, "unavailable");
    assert.equal(storedAttempt.code, "TEAM_EVIDENCE_HTTP_404");
    assert.equal(
      Date.parse(storedAttempt.nextAttemptAt) - Date.parse(storedAttempt.createdAt),
      86_400_000,
      "unpublished history 404 must back off to 24h intervalMs",
    );

    // 2. OpenFootball history 503 still fails with 30m retry
    const d2 = makeDb([{ businessDate: "2026-11-29", leagueName: "德国乙级联赛" }]);
    const report2 = await run({
      pool: d2.pool,
      clock: () => at,
      delay: async () => {},
      fetchImpl: async (url) => {
        if (url.endsWith("LICENSE.md")) return new Response(fakeLicense, { status: 200 });
        return new Response("upstream error", { status: 503 });
      },
    });
    assert.equal(report2.ok, false);
    assert.equal(report2.sources.find((s) => s.id === "history-de.2-2026-27").status, "failed");

    // 3. K-League 404 still fails with 30m retry
    const d3 = makeDb([{ businessDate: "2026-11-29", leagueName: "韩国职业联赛" }]);
    const report3 = await run({
      pool: d3.pool,
      clock: () => at,
      delay: async () => {},
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    assert.equal(report3.ok, false);
    assert.ok(report3.sources.every((s) => s.status === "failed" && s.code === "TEAM_EVIDENCE_HTTP_404"));
  } finally {
    sources.sha = origSha;
  }
});

test("upsertResultOnlyReviews accepts same-observation GREATEST observed_at when settled_at is unchanged, and still rejects backward settled_at", async () => {
  const columns = [
    "review_id", "match_id", "decision_id", "observation_id", "settlement", "formal_hit",
    "review_reason", "adjustment", "settled_at", "payload",
  ];
  const reviewId = "review:89108c55d3fd4436163fe9a57fc73c3dbff90364c17f36152ca4743832f11ee1";
  const observationId = "result:c9c814672237a0901ff58d85c0308c2a54ed24ae985b94c85a977cb106a051e0";
  const settledAt = "2026-11-26T21:55:29.651Z";
  const laterObservedAt = "2026-11-27T01:17:06.655Z";
  const payload = JSON.stringify({
    generatedAt: settledAt,
    sourceMatchId: "2043022",
    eventVersion: "2026-11-26T20:00:00.000Z",
    settlement: { settledAt, resultObservedAt: settledAt },
  });
  const obsPayload = JSON.stringify({
    resultProvenance: { sourceMatchId: "2043022", eventVersion: "2026-11-26T20:00:00.000Z" },
  });
  const makeClient = (existingSettledAt) => {
    const queries = [];
    return {
      queries,
      async query(sql) {
        queries.push(sql);
        if (sql.includes("FROM football.post_match_reviews AS existing_review")) {
          return {
            rows: [{
              review_id: reviewId,
              match_id: "sporttery_2043022",
              decision_id: null,
              observation_id: observationId,
              settlement: "result-only",
              formal_hit: null,
              review_reason: "赛果已归档",
              adjustment: "保留样本",
              settled_at: existingSettledAt,
              review_payload: payload,
              result_identity: "1:1|sporttery:official-api",
              observed_at: laterObservedAt,
              is_official_final: true,
              observation_payload: obsPayload,
            }],
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };
  };
  const incoming = {
    review_id: reviewId,
    match_id: "sporttery_2043022",
    decision_id: null,
    observation_id: observationId,
    settlement: "result-only",
    formal_hit: null,
    review_reason: "赛果已归档",
    adjustment: "保留样本",
    settled_at: settledAt,
    payload,
    _result_only_identity: {
      sourceMatchId: "2043022",
      eventVersion: "2026-11-26T20:00:00.000Z",
      resultIdentity: "1:1|sporttery:official-api",
      observedAt: settledAt,
      settledAt,
    },
  };

  // Unchanged settled_at with later GREATEST observed_at succeeds and skips redundant INSERT
  const okClient = makeClient(settledAt);
  const res = await upsertResultOnlyReviews(okClient, [incoming], columns);
  assert.equal(res.rebasedReviews, 0);
  assert.equal(okClient.queries.filter((q) => q.includes("INSERT INTO football.post_match_reviews")).length, 0);

  // Regressing settled_at still fails closed with POSTGRES_RESULT_ONLY_REVIEW_CONFLICT_UNSAFE
  const badClient = makeClient(laterObservedAt);
  await assert.rejects(
    upsertResultOnlyReviews(badClient, [incoming], columns),
    (err) => err?.code === "POSTGRES_RESULT_ONLY_REVIEW_CONFLICT_UNSAFE",
  );
});
