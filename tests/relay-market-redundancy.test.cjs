"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCollectorCommitment, createCollectorKeyPair, sha256CollectorJson, signCollectorCommitment,
} = require("../src/services/collectorAttestation.cjs");
const {
  SPORTTERY_BASE, SPORTTERY_CURRENT_URL, SPORTTERY_CALCULATOR_URL, SPORTTERY_RESULT_URL,
} = require("../scripts/sportteryEndpointContract.cjs");
const {
  independentMarketDomains, sourceHealthEvidenceExpiryMs, summarizeRecentCollectorEvidenceStore,
  verifiedPagedRelayRestored, verifiedRelayMarketCollector, relayMarketAttestation,
} = require("../server/collectorQuorumEvidence.cjs");

const now = "2026-12-13T10:30:00.000Z";
const at = (offset) => new Date(Date.parse(now) + offset).toISOString();
const pair = (keyId, independenceDomain) => createCollectorKeyPair({ keyId, independenceDomain });
const full = pair("full", "runtime-a");
const fast = pair("fast", "runtime-b");
const rotated = pair("rotated", "runtime-b");
const alias = { ...fast, keyId: "alias" };
const trustRegistry = {
  version: full.registry.version,
  keys: [
    ...full.registry.keys, ...fast.registry.keys, ...rotated.registry.keys,
    { ...fast.registry.keys[0], keyId: alias.keyId, independenceDomain: "runtime-c" },
  ],
};
const options = { trustRegistry, now, maxAgeMinutes: 20 };
const endpoint = (method, signer, {
  offset = -60_000, role = method, page = null, cycle = "cycle-1",
  withOdds = true, url, status = 200, omitHashes = false, twoPools = false, pagination = {},
} = {}) => {
  url ||= {
    current: SPORTTERY_CURRENT_URL, calculator: SPORTTERY_CALCULATOR_URL,
    result: SPORTTERY_RESULT_URL,
    all: SPORTTERY_BASE + "/gateway/uniform/fb/getMatchDataPageListV1.qry?method=all&pageSize=80&pageNo=" + page,
  }[method];
  const row = { matchId: "test-1" };
  if (withOdds) row.oddsList = [{ poolCode: "HAD", h: "1.90", d: "3.30", a: "4.10" }];
  if (twoPools) row.oddsList.push({ poolCode: "HHAD", goalLine: "-1", h: "3.20", d: "3.45", a: "1.95" });
  const payload = { value: { matchInfoList: [{ subMatchList: [row] }] } };
  if (method === "all") Object.assign(payload.value, { pageNo: page, prePage: "0" }, pagination);
  const sourceRequest = { url, method: "GET", page, role };
  const response = { httpStatus: status, rawSha256: sha256CollectorJson(payload), rawBytes: 123 };
  const requestedAt = at(offset - 500);
  const receivedAt = at(offset);
  const commitment = buildCollectorCommitment({
    endpoint: sourceRequest, collectorCycleId: cycle, requestedAt, receivedAt, response, payload,
    ...(omitHashes ? { marketExtractions: [] } : {}),
  });
  return {
    method, page, url, sourceRequest, sourceCycleId: cycle, ok: true, rows: 1, payload,
    requestedAt, receivedAt, fetchedAt: receivedAt, ...response,
    canonicalPayloadSha256: sha256CollectorJson(payload),
    collectorAttestation: signCollectorCommitment(commitment, signer),
  };
};
const status = (signer, endpoints = [endpoint("current", signer), endpoint("calculator", signer)]) => ({
  snapshot: { endpoints },
  validation: {
    ok: true, lane: "fast",
    currentLane: { stale: false, usableEndpoints: 2, maxAgeMinutes: 20 },
  },
});
const proof = (signer) => verifiedRelayMarketCollector(status(signer), options);

test("public evidence covers both signed files when the recent store only saw fast", () => {
  const quick = status(fast), archive = status(full);
  const before = JSON.stringify([quick, archive]);
  const summary = relayMarketAttestation(quick, archive, options);
  assert.equal(summary.version, "trusted-market-collector-evidence-v1");
  assert.equal(summary.trustedEndpoints, 4);
  assert.equal(summary.trustedCollectorCount, 2);
  assert.deepEqual(summary.independenceDomains, ["runtime-a", "runtime-b"]);
  assert.deepEqual(summary.keyIds, [fast.keyId, full.keyId].sort());
  assert.deepEqual(summary.unassignedKeyIds, []);
  assert.deepEqual(Object.keys(summary).sort(), [
    "version", "scope", "trustRegistryAvailable", "eligibleEndpoints", "trustedEndpoints",
    "trustedKeyCount", "trustedCollectorCount", "keyIds", "independenceDomains",
    "unassignedKeyIds", "blockerCounts",
  ].sort());
  assert.equal(JSON.stringify([quick, archive]), before);
  // Same domain union as the signed remote readiness check.
  const fromStore = ["runtime-b"];
  assert.deepEqual([...new Set([...summary.independenceDomains, ...fromStore])].sort(),
    independentMarketDomains([proof(fast), proof(full)], trustRegistry));
});

test("combined public evidence excludes stale, unsigned, partial and repeated runtimes", () => {
  const stale = status(full);
  stale.validation.currentLane.stale = true;
  const bad = status(full);
  bad.snapshot.endpoints[1].collectorAttestation.signature = "invalid";
  for (const other of [stale, bad, status(full, [endpoint("calculator", full)]),
    status(rotated), status(alias), status(fast), {}]) {
    const result = relayMarketAttestation(status(fast), other, options);
    assert.deepEqual(result.independenceDomains, ["runtime-b"]);
    assert.equal(result.trustedEndpoints, 2);
    assert.deepEqual(result.keyIds, [fast.keyId]);
  }
  assert.equal(relayMarketAttestation(stale, bad, options).trustedCollectorCount, 0);
  assert.equal(relayMarketAttestation(status(fast, [endpoint("current", fast)]),
    status(full, [endpoint("calculator", full)]), options).trustedCollectorCount, 0);
});


test("full and fast files are independent even when the selected current lane is fast", () => {
  const a = proof(full);
  const b = proof(fast);
  assert.deepEqual(independentMarketDomains([b, a], trustRegistry), ["runtime-a", "runtime-b"]);
  const store = summarizeRecentCollectorEvidenceStore({
    ...options,
    evidenceStore: { rows: ["current", "calculator"].map((method) => ({
      method, keyId: fast.keyId, independenceDomain: "untrusted", receivedAt: at(-60_000), acceptedAt: now,
    })) },
  });
  assert.equal(store.nextExpiryAt, at(19 * 60_000));
  assert.deepEqual(independentMarketDomains([b, proof(rotated), proof(alias), ...store.domains], trustRegistry),
    ["runtime-b"]);
  assert.deepEqual(independentMarketDomains([a, b], { ...trustRegistry, keys: [] }), []);
  assert.equal(verifiedRelayMarketCollector(status(full), {
    ...options, trustRegistry: { ...trustRegistry, keys: [{ ...full.registry.keys[0], enabled: false }] },
  }), null);
});

test("direct collector pool counts and full collector match counts both bind to the actual payload", () => {
  const file = status(fast, ["calculator", "current"].map((method) => endpoint(method, fast, { twoPools: true })));
  assert.ok(verifiedRelayMarketCollector(file, options));
  for (const entry of file.snapshot.endpoints) entry.rows = 2;
  assert.ok(verifiedRelayMarketCollector(file, options));
  file.snapshot.endpoints[0].rows = 50;
  assert.equal(verifiedRelayMarketCollector(file, options), null);
});

test("health caching cannot renew the oldest accepted or signed evidence", () => {
  const expiring = status(full, ["current", "calculator"].map((method) => endpoint(method, full, {
    offset: -20 * 60_000 + 510,
  })));
  const older = verifiedRelayMarketCollector(expiring, options);
  assert.equal(sourceHealthEvidenceExpiryMs(now, null, proof(fast), older), Date.parse(now) + 10);
  const store = summarizeRecentCollectorEvidenceStore({
    ...options, evidenceStore: { rows: ["current", "calculator"].map((method) => ({
      method, keyId: fast.keyId, receivedAt: at(-20 * 60_000 + 5), acceptedAt: now,
    })) },
  });
  assert.equal(sourceHealthEvidenceExpiryMs(now, store, older), Date.parse(now) + 5);
  assert.equal(sourceHealthEvidenceExpiryMs(now, null, null, proof(fast)), Date.parse(now) + 60_000);
});

test("signed endpoint clocks expire at the stricter age limit, independent of a fresh summary", () => {
  const file = status(full);
  const limit = proof(full).validUntilMs;
  assert.equal(limit, Date.parse(at(20 * 60_000 - 60_500)));
  const verifyAt = (ms) => verifiedRelayMarketCollector(file, { ...options, now: new Date(ms).toISOString() });
  assert.ok(verifyAt(limit));
  assert.equal(verifyAt(limit + 1), null);
  assert.equal(verifiedRelayMarketCollector(file, { ...options, maxAgeMinutes: 1 }), null);
  assert.equal(verifiedRelayMarketCollector(file, { ...options, minCurrentMatches: 3 }), null);
  file.validation.currentLane.maxAgeMinutes = 1;
  assert.equal(verifiedRelayMarketCollector(file, options), null);
});

test("summary-only, invalid, incomplete and mixed proofs fail closed", () => {
  const mutations = [
    (f) => { f.snapshot = { collectorAttestation: { trustedEndpoints: 2 } }; },
    (f) => { f.validation.ok = false; },
    (f) => { f.validation.currentLane.stale = true; },
    (_, rows) => rows.pop(),
    (_, rows) => rows.push(rows[0]),
    (_, rows) => { rows[0] = rows[1]; },
    (_, rows) => { rows[1].ok = false; },
    (_, rows) => { rows[1].rows = 0; },
    (_, rows) => { rows[1].fetchedAt = now; },
    (_, rows) => { rows[1].receivedAt = now; },
    (_, rows) => { rows[1].collectorAttestation.signature = "invalid"; },
    (_, rows) => { rows[1].payload.value.matchInfoList[0].subMatchList[0].matchId = "changed"; },
    (_, rows) => { rows[1] = endpoint("calculator", fast); },
    ...[
      { role: "current" }, { status: 567 }, { offset: -21 * 60_000 }, { offset: 6 * 60_000 },
      { withOdds: false }, { omitHashes: true }, { url: SPORTTERY_CURRENT_URL }, { cycle: "other" },
    ].map((opt) => (_, rows) => { rows[1] = endpoint("calculator", full, opt); }),
  ];
  for (const [index, mutate] of mutations.entries()) {
    const file = status(full);
    mutate(file, file.snapshot.endpoints);
    assert.equal(verifiedRelayMarketCollector(file, options), null, "mutation " + index);
  }
});

test("only a complete signed full history newer than the partial upload clears the alert", () => {
  const file = status(full);
  const pages = file.snapshot.endpoints;
  const market = proof(full);
  const olderState = Date.parse(at(-2 * 60_000));
  const restored = (stateMs = olderState) => verifiedPagedRelayRestored(file, market, trustRegistry, stateMs);
  pages.push(endpoint("result", full, { page: 1, role: "method:result" }));
  pages.push(endpoint("all", full, { page: 1, role: "method:all" }));
  Object.assign(file.validation, {
    trust: { fullTrusted: true, archiveCoverageComplete: true },
    historyLane: { stale: false, usableEndpoints: 2, capturedAt: at(-60_000) },
  });
  assert.equal(restored(), false, "a fast file must not clear a history warning");
  file.validation.lane = "full";
  assert.equal(restored(), true);
  assert.equal(restored(0), false);
  assert.equal(restored(Date.parse(now)), false);
  assert.equal(restored(Date.parse(at(-60_000))), false);
  file.validation.historyLane.stale = true;
  assert.equal(restored(), false);
  file.validation.historyLane.stale = false;
  file.validation.trust.fullTrusted = false;
  assert.equal(restored(), false);
  file.validation.trust.fullTrusted = true;
  pages[3].payload.value.matchInfoList[0].subMatchList[0].matchId = "changed";
  assert.equal(restored(), false);
  pages[3] = endpoint("all", full, { page: 2 });
  assert.equal(restored(), false);
  pages[3] = endpoint("all", fast, { page: 1 });
  assert.equal(restored(), false);
  pages.pop();
  assert.equal(restored(), false);
});

test("signed page continuity cannot hide a missing tail or conflicting total", () => {
  const result = endpoint("result", full, { page: 1, role: "method:result" });
  const all = (page, pagination) => endpoint("all", full, { page, role: "method:all", pagination });
  const market = proof(full);
  const restored = (...pages) => {
    const file = status(full);
    file.snapshot.endpoints.push(result, ...pages);
    file.snapshot.summary = { pageDepth: 120 };
    Object.assign(file.validation, {
      lane: "full",
      trust: { fullTrusted: true, archiveCoverageComplete: true },
      historyLane: { stale: false, usableEndpoints: pages.length + 1, capturedAt: at(-60_000) },
    });
    return verifiedPagedRelayRestored(file, market, trustRegistry, Date.parse(at(-2 * 60_000)));
  };
  const first = all(1, { prePage: "1" });
  const second = all(2, { prePage: 1 });
  const last = all(3, { prePage: "0", totalPages: "3" });
  assert.equal(restored(first, second, last), true);
  assert.equal(restored(first, second), false, "truncated prefix still advertises a subsequent page");
  assert.equal(restored(first), false, "the first page is not terminal");
  assert.equal(restored(first, last), false, "missing middle page");
  assert.equal(restored(first, all(2), last), false, "premature terminal marker");
  assert.equal(restored(first, all(2, { prePage: null })), false, "terminal marker missing");
  assert.equal(restored(first, all(2, { pageNo: 1 })), false, "signed page number mismatch");
  assert.equal(restored(first, all(2, { totalPage: 2, pageCount: "2" })), true);
  for (const field of ["totalPages", "totalPage", "pageCount", "pageTotal", "totalPageCount"]) {
    assert.equal(restored(first, all(2, { [field]: 3 })), false, field);
    assert.equal(restored(all(1, { prePage: 1, [field]: 3 }), all(2)), false, field);
  }
});


// Exercise the server's real cache and single-flight functions with a controlled
// clock. Only the expensive disk/database builders are replaced here.
function healthCacheFixture() {
  const server = require("node:fs").readFileSync(require.resolve("../server/index.cjs"), "utf8");
  const section = (start, end) => {
    const a = server.indexOf(start);
    const b = server.indexOf(end, a + start.length);
    assert.ok(a >= 0 && b > a);
    return server.slice(a, b);
  };
  const { sourceHealthEvidenceCurrent, unavailableSourceHealth } = require("../server/collectorQuorumEvidence.cjs");
  const state = { ms: Date.parse(now), reads: 0, fail: false, until: Date.parse(now) + 50 };
  const context = {
    Date: { now: () => state.ms }, nowIso: () => new Date(state.ms).toISOString(), process: { env: {} },
    sourceHealthEvidenceCurrent, unavailableSourceHealth, state,
    buildSourceHealth: async () => {
      state.reads++;
      if (state.fail) throw Error("disk unavailable");
      const valid = state.ms <= state.until;
      return {
        ok: true, officialSourceSinglePoint: !valid, sources: [],
        officialSourceRedundancy: {
          mode: valid ? "multi-collector" : "single-collector",
          validUntil: new Date(valid ? state.until : state.ms + 60_000).toISOString(),
          trustedCollectorCount: valid ? 2 : 1,
        },
      };
    },
  };
  const body = [
    section("let sourceHealthCache = null;", "const relaySnapshotUploadQueue ="),
    section("const getSourceHealth = async", "const compactFastResultIntegrityState ="),
    "const buildPublicV1Health = async () => ({ sources: await getSourceHealth() });",
    section("const getPublicV1Health = async", "const compactMetricSummary ="),
    "({ getSourceHealth, getPublicV1Health })",
  ].join("\n");
  return { ...require("node:vm").runInNewContext(body, context), state };
}

test("the five-second public cache expires with the first signed endpoint and retains single flight", async () => {
  const { getPublicV1Health, state } = healthCacheFixture();
  const count = async () => (await getPublicV1Health()).sources.officialSourceRedundancy.trustedCollectorCount;
  assert.deepEqual(await Promise.all([count(), count(), count()]), [2, 2, 2]);
  state.ms = state.until;
  assert.equal(await count(), 2);
  assert.equal(state.reads, 1);
  state.ms++;
  assert.deepEqual(await Promise.all([count(), count(), count()]), [1, 1, 1]);
  assert.equal(state.reads, 2);
});

test("a failed source refresh invalidates a previously redundant outer health cache", async () => {
  const { getSourceHealth, getPublicV1Health, state } = healthCacheFixture();
  assert.equal((await getPublicV1Health()).sources.officialSourceRedundancy.trustedCollectorCount, 2);
  state.fail = true;
  for (const value of [await getSourceHealth(), (await getPublicV1Health()).sources]) {
    assert.equal(value.refreshFailed, true);
    assert.equal(value.officialSourceSinglePoint, true);
    assert.equal(value.officialSourceRedundancy.mode, "unknown");
    assert.equal(value.officialSourceRedundancy.trustedCollectorCount, 0);
    assert.equal(value.officialSourceRedundancy.collectorProof, "none");
    assert.equal(value.officialSourceRedundancy.validUntil, null);
  }
  assert.equal(state.reads, 2);
  state.fail = false;
  state.ms += 5001;
  assert.equal((await getPublicV1Health()).sources.officialSourceRedundancy.trustedCollectorCount, 1);
});
