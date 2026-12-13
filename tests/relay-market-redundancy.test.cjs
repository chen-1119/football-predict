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
  verifiedPagedRelayRestored, verifiedRelayMarketCollector,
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
  withOdds = true, url, status = 200, omitHashes = false, twoPools = false,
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
