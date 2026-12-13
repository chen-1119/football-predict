const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  canonicalCollectorJson,
  collectorIndependenceDomain,
  loadCollectorTrustRegistry,
  marketExtractionCommitmentsFromPayload,
  publicKeyFingerprint,
  verifyCollectorAttestation,
} = require("../src/services/collectorAttestation.cjs");
const {
  summarizeTrustedMarketCollectorEvidence,
  expectedCollectorCommitment,
  officialFastEndpointUrl,
  relayPage,
  relayEntries,
  relayMethod,
} = require("./relayCollectorEvidence.cjs");
const { SPORTTERY_BASE } = require("../scripts/sportteryEndpointContract.cjs");

const COLLECTOR_EVIDENCE_UPLOAD_VERSION = "sporttery-collector-evidence-upload-v1";
const COLLECTOR_EVIDENCE_STORE_VERSION = "sporttery-collector-evidence-store-v1";
const COLLECTOR_QUORUM_VERSION = "sporttery-market-collector-quorum-v1";
const MARKET_METHODS = new Set(["current", "calculator"]);
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_RETENTION_MS = 48 * 60 * 60 * 1000;
const DEFAULT_MAX_ROWS = 1024;
const MAX_UPLOAD_ENDPOINTS = 4;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const instantMs = (value) => {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
};

const iso = (value) => {
  const parsed = instantMs(value);
  return parsed === null ? null : new Date(parsed).toISOString();
};

const sha256 = (value) => crypto
  .createHash("sha256")
  .update(canonicalCollectorJson(value))
  .digest("hex");

const readJson = (filePath, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
};

const writeJsonAtomic = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    fs.renameSync(tempPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // Preserve the original write outcome.
    }
  }
};

const normalizedStore = (value) => ({
  version: COLLECTOR_EVIDENCE_STORE_VERSION,
  updatedAt: iso(value?.updatedAt),
  rows: Array.isArray(value?.rows) ? value.rows.filter(Boolean) : [],
});

const summarizeRecentCollectorEvidenceStore = ({
  evidenceStore,
  trustRegistry: trustRegistryInput,
  now = new Date().toISOString(),
  maxAgeMinutes = 20,
} = {}) => {
  const trustRegistry = loadCollectorTrustRegistry(trustRegistryInput);
  const nowMs = instantMs(now) ?? Date.now();
  const ageMs = Math.max(1, Number(maxAgeMinutes || 20)) * 60_000;
  const floorMs = nowMs - ageMs;
  const byDomain = new Map();
  let recentRows = 0;
  let nextExpiryMs = Infinity;
  for (const row of normalizedStore(evidenceStore).rows) {
    const receivedMs = instantMs(row?.receivedAt);
    const acceptedMs = instantMs(row?.acceptedAt);
    const method = String(row?.method || "").trim().toLowerCase();
    const domain = collectorIndependenceDomain(trustRegistry, String(row?.keyId || "").trim());
    if (
      !MARKET_METHODS.has(method)
      || !domain
      || receivedMs === null
      || acceptedMs === null
      || receivedMs < floorMs
      || acceptedMs < floorMs
      || receivedMs > nowMs + MAX_FUTURE_SKEW_MS
      || acceptedMs > nowMs + MAX_FUTURE_SKEW_MS
    ) continue;
    recentRows += 1;
    nextExpiryMs = Math.min(nextExpiryMs, receivedMs + ageMs, acceptedMs + ageMs);
    const current = byDomain.get(domain) || {
      independenceDomain: domain,
      keyIds: new Set(),
      methods: new Set(),
      latestReceivedAt: null,
    };
    current.keyIds.add(row.keyId);
    current.methods.add(method);
    if (!current.latestReceivedAt || receivedMs > instantMs(current.latestReceivedAt)) {
      current.latestReceivedAt = new Date(receivedMs).toISOString();
    }
    byDomain.set(domain, current);
  }
  const domains = [...byDomain.values()]
    .filter((row) => row.methods.has("current") && row.methods.has("calculator"))
    .map((row) => ({
      independenceDomain: row.independenceDomain,
      keyIds: [...row.keyIds].sort(),
      methods: [...row.methods].sort(),
      latestReceivedAt: row.latestReceivedAt,
    }))
    .sort((left, right) => left.independenceDomain.localeCompare(right.independenceDomain));
  return {
    version: "sporttery-recent-collector-evidence-summary-v1",
    trustRegistryAvailable: Boolean(trustRegistry),
    maxAgeMinutes: Number(maxAgeMinutes),
    recentRows,
    nextExpiryAt: Number.isFinite(nextExpiryMs) ? new Date(nextExpiryMs).toISOString() : null,
    trustedCollectorCount: domains.length,
    independenceDomains: domains.map((row) => row.independenceDomain),
    keyIds: [...new Set(domains.flatMap((row) => row.keyIds))].sort(),
    domains,
  };
};

const evidenceRowFromEndpoint = (entry, {
  trustRegistry,
  acceptedAt,
} = {}) => {
  const blockers = [];
  const acceptedMs = instantMs(acceptedAt);
  const method = relayMethod(entry);
  if (!MARKET_METHODS.has(method)) blockers.push("collector-evidence-endpoint-method-not-market-lane");
  if (!entry?.payload || typeof entry.payload !== "object") blockers.push("collector-evidence-payload-missing");
  const audit = verifyCollectorAttestation(
    entry?.collectorAttestation ?? entry?.collectorProvenance?.collectorAttestation,
    {
      trustRegistry,
      payload: entry?.payload,
      expected: expectedCollectorCommitment(entry),
    },
  );
  blockers.push(...audit.blockers);
  if (!audit.independenceDomain) blockers.push("collector-independence-domain-missing");
  const requestedAt = iso(entry?.requestedAt || entry?.collectorProvenance?.requestedAt);
  const receivedAt = iso(entry?.receivedAt || entry?.collectorProvenance?.receivedAt);
  const requestedMs = instantMs(requestedAt);
  const receivedMs = instantMs(receivedAt);
  if (acceptedMs === null) blockers.push("collector-evidence-accepted-at-invalid");
  if (requestedMs === null) blockers.push("collector-evidence-requested-at-invalid");
  if (receivedMs === null) blockers.push("collector-evidence-received-at-invalid");
  if (requestedMs !== null && receivedMs !== null && receivedMs < requestedMs) {
    blockers.push("collector-evidence-received-before-requested");
  }
  if (receivedMs !== null && acceptedMs !== null && receivedMs > acceptedMs + MAX_FUTURE_SKEW_MS) {
    blockers.push("collector-evidence-received-clock-in-future");
  }
  const providerObservedAt = iso(
    entry?.providerObservedAt || entry?.collectorProvenance?.providerObservedAt,
  );
  const extractions = entry?.payload
    ? marketExtractionCommitmentsFromPayload(entry.payload, providerObservedAt)
      .filter((row) => ["HAD", "HHAD"].includes(row?.poolCode) && HASH_PATTERN.test(row?.hash || ""))
    : [];
  if (!extractions.length) blockers.push("collector-evidence-market-extractions-missing");
  const uniqueBlockers = [...new Set(blockers)].sort();
  if (uniqueBlockers.length) {
    return { accepted: false, blockers: uniqueBlockers, audit };
  }
  const commitmentHash = String(audit.commitmentHash || "").toLowerCase();
  const rowCore = {
    version: "sporttery-collector-evidence-row-v1",
    acceptedAt: iso(acceptedAt),
    keyId: audit.keyId,
    independenceDomain: audit.independenceDomain,
    method,
    sourceCycleId: String(
      entry?.sourceCycleId || entry?.collectorProvenance?.sourceCycleId || "",
    ).trim() || null,
    requestedAt,
    receivedAt,
    providerObservedAt,
    commitmentHash,
    canonicalPayloadSha256: String(
      audit?.attestation?.commitment?.canonicalPayloadSha256 || "",
    ).toLowerCase() || null,
    marketExtractions: extractions,
  };
  return {
    accepted: true,
    blockers: [],
    audit,
    row: {
      ...rowCore,
      evidenceId: sha256({
        keyId: rowCore.keyId,
        commitmentHash: rowCore.commitmentHash,
      }),
    },
  };
};

// A selected display lane may hide a second, independently signed file. Admit a
// physical file only as a whole market pair. Never join endpoints across files.
const verifiedRelayMarketCollector = ({ snapshot, validation }, {
  trustRegistry, now, maxAgeMinutes, minCurrentMatches = 1,
}) => {
  const lane = validation?.currentLane;
  if (!validation?.ok || lane?.stale !== false || lane.usableEndpoints !== 2) return null;
  const market = relayEntries(snapshot).filter((entry) => MARKET_METHODS.has(relayMethod(entry)));
  if (market.length !== 2 || new Set(market.map(relayMethod)).size !== 2) return null;

  const nowMs = instantMs(now);
  const ageMs = Math.min(maxAgeMinutes, lane.maxAgeMinutes) * 60_000;
  if (!nowMs || !Number.isFinite(ageMs) || ageMs <= 0) return null;
  let proof = null;
  let rowCount = 0;
  for (const entry of market) {
    const method = relayMethod(entry);
    const days = entry?.payload?.value?.matchInfoList;
    if (entry?.ok !== true || entry.payload?.success === false || !Array.isArray(days)
      || relayPage(entry) !== null || !officialFastEndpointUrl(method, entry.url)) return null;
    const count = days.reduce((n, day) => n + (Array.isArray(day?.subMatchList) ? day.subMatchList.length : 0), 0);
    if (!count) return null;
    rowCount += count;

    const { accepted, row, audit } = evidenceRowFromEndpoint(entry, { trustRegistry, acceptedAt: now });
    if (!accepted || !row.sourceCycleId) return null;
    // The full collector reports matches, the direct collector reports pools.
    if (entry.rows != null && ![count, row.marketExtractions.length].includes(Number(entry.rows))) return null;
    const commitment = audit.attestation.commitment;
    const endpoint = commitment.endpoint;
    if (endpoint.method !== "GET" || endpoint.page !== null || relayMethod({ id: endpoint.role }) !== method
      || !officialFastEndpointUrl(method, endpoint.url) || commitment.response.httpStatus !== 200
      || iso(entry.fetchedAt) !== row.receivedAt
      || !Array.isArray(commitment.marketExtractionHashes)
      || !row.marketExtractions.every(({ hash }) => commitment.marketExtractionHashes.includes(hash))) return null;
    const validUntilMs = instantMs(row.requestedAt) + ageMs;
    if (validUntilMs < nowMs) return null;
    if (proof && (proof.keyId !== row.keyId || proof.sourceCycleId !== row.sourceCycleId)) return null;
    proof = {
      keyId: row.keyId,
      independenceDomain: row.independenceDomain,
      sourceCycleId: row.sourceCycleId,
      validUntilMs: Math.min(proof?.validUntilMs ?? Infinity, validUntilMs),
    };
  }
  return rowCount >= Math.max(1, minCurrentMatches) ? proof : null;
};

// Bound reuse even when files stop changing. Neither a cache hit nor a fresh
// fast heartbeat may extend the other collector's signed evidence.
const sourceHealthEvidenceExpiryMs = (now, store, ...collectors) => Math.min(
  instantMs(now) + 60_000,
  instantMs(store?.nextExpiryAt) ?? Infinity,
  ...collectors.map((collector) => collector?.validUntilMs ?? Infinity),
);

// Only the verified physical lane pair participates in source health. The
// recent evidence index is diagnostic and remains available to per-event audits.
const independentMarketCollectors = (collectors, trustRegistry) => {
  const accepted = [];
  const fingerprints = new Set();
  const domains = new Set();
  for (const collector of collectors) {
    if (!collector?.keyId || !collector.sourceCycleId || !Number.isFinite(collector.validUntilMs)) continue;
    const domain = collectorIndependenceDomain(trustRegistry, collector.keyId);
    if (!domain || domain !== collector.independenceDomain || domains.has(domain)) continue;
    const key = trustRegistry.keys.find((entry) => entry?.enabled !== false && entry?.keyId === collector.keyId);
    let fingerprint;
    try {
      fingerprint = publicKeyFingerprint(key.publicKeyPem);
    } catch {
      continue;
    }
    if (fingerprint !== key.fingerprint?.toLowerCase() || fingerprints.has(fingerprint)) continue;
    fingerprints.add(fingerprint);
    domains.add(domain);
    accepted.push(collector);
  }
  return accepted;
};

const independentMarketDomains = (collectors, trustRegistry) => independentMarketCollectors(collectors, trustRegistry)
  .map(collector => collector.independenceDomain).sort();

// Both physical market pairs are checked independently. The selected lane
// still owns display freshness. A receipt in the diagnostic store cannot
// stand in for either file or extend its validity.
const relayMarketAttestation = (fastFile, fullFile, options) => {
  const { trustRegistry } = options;
  const files = [fastFile, fullFile];
  const verified = files.map(file => file ? verifiedRelayMarketCollector(file, options) : null);
  const accepted = independentMarketCollectors(verified, trustRegistry);
  const keyIds = [];
  const independenceDomains = [];
  let trustedEndpoints = 0;
  for (const collector of accepted) {
    const { snapshot } = files[verified.indexOf(collector)];
    const audit = summarizeTrustedMarketCollectorEvidence(snapshot, { trustRegistry });
    if (!audit.trustRegistryAvailable || audit.eligibleEndpoints !== 2 || audit.trustedEndpoints !== 2
      || audit.trustedKeyCount !== 1 || audit.keyIds[0] !== collector.keyId
      || audit.trustedCollectorCount !== 1 || audit.independenceDomains[0] !== collector.independenceDomain
      || audit.unassignedKeyIds.length || Object.keys(audit.blockerCounts).length) return null;
    trustedEndpoints += audit.trustedEndpoints;
    keyIds.push(collector.keyId);
    independenceDomains.push(collector.independenceDomain);
  }
  return {
    version: "trusted-market-collector-evidence-v1",
    scope: "current-market-lane",
    trustRegistryAvailable: Boolean(trustRegistry),
    eligibleEndpoints: trustedEndpoints,
    trustedEndpoints,
    trustedKeyCount: keyIds.length,
    trustedCollectorCount: independenceDomains.length,
    keyIds: keyIds.sort(),
    independenceDomains: independenceDomains.sort(),
    unassignedKeyIds: [],
    blockerCounts: {},
  };
};


const sourceHealthEvidenceCurrent = (health, nowMs) => {
  const until = instantMs(health?.officialSourceRedundancy?.validUntil);
  return until !== null && nowMs <= until && health.refreshFailed !== true;
};

// Never carry previous nested scores, domains or a 2/2 claim across a failed read.
const unavailableSourceHealth = (checkedAt, reason = "source health refresh failed") => ({
  ok: false, checkedAt, cached: false, refreshFailed: true,
  officialSourceSinglePoint: true,
  officialSourceRedundancy: {
    status: "watch", mode: "unknown", officialSourceSinglePoint: true,
    serverDirectAvailable: false, serverDirectProof: "none", trustedCollectorCount: 0,
    requiredTrustedCollectors: 2, collectorProof: "none", collectorEvidenceScope: "none",
    independenceDomains: [], validUntil: null, reason,
  },
  sourceScores: {}, sources: [], fallbackCoverage: null, warnings: [reason], errors: [reason],
});

// Only a newer, complete, signed archive can supersede an old partial-live
// notice. The fast file and sync metadata cannot attest to paged coverage.
const verifiedPagedRelayRestored = ({ snapshot, validation }, collector, trustRegistry, stateMs) => {
  const history = validation?.historyLane;
  if (!collector || !stateMs || !validation?.ok || validation.lane !== "full"
    || !validation.trust?.fullTrusted || !validation.trust.archiveCoverageComplete
    || history?.stale !== false || !(instantMs(history.capturedAt) > stateMs)) return false;
  const pages = relayEntries(snapshot).filter((entry) => ["all", "result"].includes(relayMethod(entry)));
  if (pages.length !== history.usableEndpoints) return false;
  let resultPages = 0;
  const allPageCount = pages.length - 1; // Exactly one result probe, checked below.
  const allPages = [];
  for (const entry of pages) {
    const method = relayMethod(entry);
    const page = relayPage(entry);
    const days = entry?.payload?.value?.matchInfoList;
    if (entry?.ok !== true || entry.payload?.success === false || !Array.isArray(days)
      || !days.some((day) => Array.isArray(day?.subMatchList) && day.subMatchList.length)) return false;
    const audit = verifyCollectorAttestation(
      entry.collectorAttestation ?? entry.collectorProvenance?.collectorAttestation,
      { trustRegistry, payload: entry.payload, expected: expectedCollectorCommitment(entry) },
    );
    if (!audit.eligible || audit.keyId !== collector.keyId) return false;
    const { endpoint, collectorCycleId, receivedAt, response } = audit.attestation.commitment;
    if (collectorCycleId !== collector.sourceCycleId || response.httpStatus !== 200
      || endpoint.method !== "GET" || relayMethod({ id: endpoint.role }) !== method || endpoint.page !== page
      || endpoint.url !== entry.url || iso(entry.fetchedAt) !== receivedAt
      || !(instantMs(receivedAt) > stateMs)) return false;
    if (method === "result") {
      if (page !== 1 || !officialFastEndpointUrl(method, endpoint.url)) return false;
      resultPages += 1;
    } else {
      if (!URL.canParse(endpoint.url)) return false;
      const url = new URL(endpoint.url);
      if (url.origin !== SPORTTERY_BASE || url.pathname !== "/gateway/uniform/fb/getMatchDataPageListV1.qry"
        || url.searchParams.get("method") !== "all" || Number(url.searchParams.get("pageNo") || 1) !== page) return false;
      // A contiguous prefix can still be truncated. The signed 'all' response
      // advertises more pages with prePage=1 and terminates with prePage=0.
      // The collector's configured pageDepth is only a cap, never a total.
      const value = entry.payload.value;
      const more = page === allPageCount ? 0 : 1;
      if (![page, String(page)].includes(value.pageNo) || ![more, String(more)].includes(value.prePage)) return false;
      for (const total of [value.totalPages, value.totalPage, value.pageCount, value.pageTotal, value.totalPageCount]) {
        if (total != null && ![allPageCount, String(allPageCount)].includes(total)) return false;
      }
      allPages.push(page);
    }
  }
  return resultPages === 1 && allPages.length > 0
    && allPages.sort((a, b) => a - b).every((page, i) => page === i + 1);
};

const validateCollectorEvidenceUpload = (upload, options = {}) => {
  const trustRegistry = loadCollectorTrustRegistry(options.trustRegistry);
  const acceptedAt = iso(options.acceptedAt || new Date().toISOString());
  const blockers = [];
  if (upload?.version !== COLLECTOR_EVIDENCE_UPLOAD_VERSION) {
    blockers.push("collector-evidence-upload-version-invalid");
  }
  const endpoints = relayEntries(upload);
  if (!endpoints.length) blockers.push("collector-evidence-upload-endpoints-missing");
  if (endpoints.length > MAX_UPLOAD_ENDPOINTS) blockers.push("collector-evidence-upload-too-many-endpoints");
  if (!trustRegistry) blockers.push("collector-trust-registry-missing");
  const audits = endpoints.slice(0, MAX_UPLOAD_ENDPOINTS).map((entry) => (
    evidenceRowFromEndpoint(entry, { trustRegistry, acceptedAt })
  ));
  const rows = audits.filter((audit) => audit.accepted).map((audit) => audit.row);
  const endpointBlockers = audits.flatMap((audit) => audit.blockers);
  blockers.push(...endpointBlockers);
  return {
    ok: blockers.length === 0 && rows.length === endpoints.length,
    version: COLLECTOR_EVIDENCE_UPLOAD_VERSION,
    acceptedAt,
    endpoints: endpoints.length,
    acceptedRows: rows.length,
    rows,
    blockers: [...new Set(blockers)].sort(),
  };
};

const mergeCollectorEvidenceStore = (prior, rows, {
  now = new Date().toISOString(),
  retentionMs = DEFAULT_RETENTION_MS,
  maxRows = DEFAULT_MAX_ROWS,
} = {}) => {
  const nowMs = instantMs(now) ?? Date.now();
  const floor = nowMs - Math.max(60_000, Number(retentionMs || DEFAULT_RETENTION_MS));
  const byId = new Map();
  for (const row of [...normalizedStore(prior).rows, ...(Array.isArray(rows) ? rows : [])]) {
    const acceptedMs = instantMs(row?.acceptedAt);
    if (!row?.evidenceId || acceptedMs === null || acceptedMs < floor || acceptedMs > nowMs + MAX_FUTURE_SKEW_MS) {
      continue;
    }
    const current = byId.get(row.evidenceId);
    if (!current || instantMs(current.acceptedAt) < acceptedMs) byId.set(row.evidenceId, row);
  }
  const mergedRows = [...byId.values()]
    .sort((left, right) => (
      instantMs(right.acceptedAt) - instantMs(left.acceptedAt)
      || String(left.evidenceId).localeCompare(String(right.evidenceId))
    ))
    .slice(0, Math.max(1, Number(maxRows || DEFAULT_MAX_ROWS)));
  return {
    version: COLLECTOR_EVIDENCE_STORE_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    rows: mergedRows,
  };
};

const appendCollectorEvidenceUpload = (filePath, upload, options = {}) => {
  const validation = validateCollectorEvidenceUpload(upload, options);
  if (!validation.ok) return { ...validation, stored: false };
  const store = mergeCollectorEvidenceStore(
    readJson(filePath, null),
    validation.rows,
    { now: validation.acceptedAt },
  );
  writeJsonAtomic(filePath, store);
  return {
    ...validation,
    stored: true,
    storeRows: store.rows.length,
    storeRootHash: sha256(store),
  };
};

const decisionMarket = (snapshot, poolCode) => (
  snapshot?.decisionSnapshot?.markets?.[poolCode]
  || snapshot?.decision?.markets?.[poolCode]
  || snapshot?.markets?.[poolCode]
  || null
);

const proofForPrimaryMarket = (market, poolCode, trustRegistry) => {
  const strict = market?.provenance?.strict || {};
  const keyId = String(strict.collectorAttestationKeyId || "").trim();
  const independenceDomain = collectorIndependenceDomain(trustRegistry, keyId);
  const extractionHash = String(market?.provenance?.extraction?.hash || "").toLowerCase();
  const commitmentHash = String(strict.collectorAttestationCommitmentHash || "").toLowerCase();
  if (!keyId || !independenceDomain || !HASH_PATTERN.test(extractionHash) || !HASH_PATTERN.test(commitmentHash)) {
    return null;
  }
  return {
    poolCode,
    keyId,
    independenceDomain,
    extractionHash,
    commitmentHash,
    source: "atomic-decision-snapshot",
  };
};

const COLLECTOR_EVIDENCE_INDEX = Symbol("collectorEvidenceIndex");

const indexCollectorEvidenceStore = (evidenceStore) => {
  if (!evidenceStore || typeof evidenceStore !== "object") return null;
  if (evidenceStore[COLLECTOR_EVIDENCE_INDEX]) return evidenceStore;
  const byPoolAndHash = new Map();
  for (const row of normalizedStore(evidenceStore).rows) {
    const acceptedMs = instantMs(row?.acceptedAt);
    const receivedMs = instantMs(row?.receivedAt);
    if (acceptedMs === null || receivedMs === null || !row?.independenceDomain || !row?.keyId) continue;
    const extractions = Array.isArray(row?.marketExtractions) ? row.marketExtractions : [];
    const seenForRow = new Set();
    for (const item of extractions) {
      if ((item?.poolCode !== "HAD" && item?.poolCode !== "HHAD") || typeof item?.hash !== "string") continue;
      const key = `${item.poolCode}|${item.hash}`;
      if (seenForRow.has(key)) continue;
      seenForRow.add(key);
      const list = byPoolAndHash.get(key);
      const entry = { row, acceptedMs, receivedMs };
      if (list) list.push(entry);
      else byPoolAndHash.set(key, [entry]);
    }
  }
  return {
    ...normalizedStore(evidenceStore),
    [COLLECTOR_EVIDENCE_INDEX]: byPoolAndHash,
  };
};

const collectorQuorumForDecision = ({
  snapshot,
  deadlineAt,
  evidenceStore,
  trustRegistry: trustRegistryInput,
} = {}) => {
  const trustRegistry = loadCollectorTrustRegistry(trustRegistryInput);
  const deadlineMs = instantMs(deadlineAt);
  const preindexed = evidenceStore?.[COLLECTOR_EVIDENCE_INDEX] || null;
  const fallbackRows = preindexed ? null : normalizedStore(evidenceStore).rows;
  const markets = {};
  for (const poolCode of ["HAD", "HHAD"]) {
    const market = decisionMarket(snapshot, poolCode);
    const extractionHash = String(market?.provenance?.extraction?.hash || "").toLowerCase();
    const proofs = [];
    const primary = proofForPrimaryMarket(market, poolCode, trustRegistry);
    if (primary) proofs.push(primary);
    if (preindexed) {
      if (deadlineMs !== null) {
        const candidates = preindexed.get(`${poolCode}|${extractionHash}`) || [];
        for (const { row, acceptedMs, receivedMs } of candidates) {
          if (acceptedMs > deadlineMs || receivedMs > deadlineMs) continue;
          proofs.push({
            poolCode,
            keyId: row.keyId,
            independenceDomain: row.independenceDomain,
            extractionHash,
            commitmentHash: row.commitmentHash,
            acceptedAt: row.acceptedAt,
            receivedAt: row.receivedAt,
            evidenceId: row.evidenceId,
            source: "collector-evidence-store",
          });
        }
      }
    } else {
      for (const row of fallbackRows) {
        const acceptedMs = instantMs(row?.acceptedAt);
        const receivedMs = instantMs(row?.receivedAt);
        if (deadlineMs === null || acceptedMs === null || receivedMs === null) continue;
        if (acceptedMs > deadlineMs || receivedMs > deadlineMs) continue;
        const extraction = (Array.isArray(row?.marketExtractions) ? row.marketExtractions : [])
          .find((item) => item?.poolCode === poolCode && item?.hash === extractionHash);
        if (!extraction || !row?.independenceDomain || !row?.keyId) continue;
        proofs.push({
          poolCode,
          keyId: row.keyId,
          independenceDomain: row.independenceDomain,
          extractionHash,
          commitmentHash: row.commitmentHash,
          acceptedAt: row.acceptedAt,
          receivedAt: row.receivedAt,
          evidenceId: row.evidenceId,
          source: "collector-evidence-store",
        });
      }
    }
    const byDomain = new Map();
    for (const proof of proofs) {
      const current = byDomain.get(proof.independenceDomain);
      if (!current || String(proof.commitmentHash).localeCompare(String(current.commitmentHash)) < 0) {
        byDomain.set(proof.independenceDomain, proof);
      }
    }
    markets[poolCode] = {
      extractionHash: HASH_PATTERN.test(extractionHash) ? extractionHash : null,
      independenceDomains: [...byDomain.keys()].sort(),
      proofs: [...byDomain.values()].sort((left, right) => (
        left.independenceDomain.localeCompare(right.independenceDomain)
      )),
    };
  }
  const hhadDomains = new Set(markets.HHAD.independenceDomains);
  const jointIndependenceDomains = markets.HAD.independenceDomains
    .filter((domain) => hhadDomains.has(domain));
  const core = {
    version: COLLECTOR_QUORUM_VERSION,
    deadlineAt: iso(deadlineAt),
    markets,
    jointIndependenceDomains,
    trustedCollectorCount: jointIndependenceDomains.length,
    singleAttestor: jointIndependenceDomains.length < 2,
  };
  return { ...core, hash: sha256(core) };
};

module.exports = {
  COLLECTOR_EVIDENCE_STORE_VERSION,
  COLLECTOR_EVIDENCE_UPLOAD_VERSION,
  COLLECTOR_QUORUM_VERSION,
  appendCollectorEvidenceUpload,
  collectorQuorumForDecision,
  evidenceRowFromEndpoint,
  indexCollectorEvidenceStore,
  independentMarketDomains,
  relayMarketAttestation,
  sourceHealthEvidenceExpiryMs,
  sourceHealthEvidenceCurrent,
  unavailableSourceHealth,
  verifiedPagedRelayRestored,
  verifiedRelayMarketCollector,
  mergeCollectorEvidenceStore,
  normalizedStore,
  summarizeRecentCollectorEvidenceStore,
  validateCollectorEvidenceUpload,
};
