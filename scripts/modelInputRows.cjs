"use strict";

// A rescheduled fixture can reuse the provider ID, signature and capture
// bucket. Keep its rows out of the other event's bounded input window.
const eventInstant = (value) => {
  if (!value) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : "invalid";
};

// Only the two internal aliases can share an official source ID. Unknown
// prefixes must not consume that event's slots before exact event matching.
const distinctMatchId = (matchId, source) => {
  const id = String(matchId || "").trim();
  if (!source || id === `sporttery_${source}` || id === `fivehundred_${source}`) return "";
  return id;
};

const inputEventKey = (row) => {
  const source = String(row?.sourceMatchId || "").trim();
  const id = source || String(row?.matchId || "").trim();
  if (!id) return "";
  const decision = row.decisionSnapshot;
  const kickoff = eventInstant(row.kickoffTime || decision?.kickoffTime);
  const version = eventInstant(row.eventVersion || decision?.eventVersion) ?? kickoff;
  const key = [id, kickoff, version];
  const outerId = distinctMatchId(row.matchId, source);
  const innerId = distinctMatchId(decision?.matchId, source);
  if (outerId || innerId) key.push(outerId, innerId);
  // An envelope can be refreshed while retaining the original decision.
  // Keep a conflicting inner identity separate before either can evict a
  // valid row. Equivalent instants and optional versions share one cap.
  if (decision) {
    const innerKickoff = eventInstant(decision.kickoffTime) ?? kickoff;
    const innerVersion = eventInstant(decision.eventVersion) ?? version;
    const innerSource = String(decision.sourceMatchId || source).trim();
    if (innerKickoff !== kickoff || innerVersion !== version || innerSource !== source) {
      key.push(innerSource, innerKickoff, innerVersion);
    }
  }
  return JSON.stringify(key);
};

const payloadRowKey = (row, label, eventKey = inputEventKey(row)) => label === "predictionSnapshots"
  ? [eventKey, row?.phase || "", row?.signature || "",
    row?.featureSnapshotHash || row?.featureSnapshot?.hash || "legacy", row?.capturedAt || row?.firstSeenAt || ""].join("|")
  : [eventKey, row?.poolCode || row?.oddsPoolCode || "HAD",
    row?.handicapLine ?? 0, row?.stateSignature || row?.captureBucket || row?.capturedAt || ""].join("|");

const createModelInputCollector = (table, options = {}) => {
  if (!["prediction_snapshots", "odds_snapshots"].includes(table)) throw new Error("model input table rejected");
  const label = table === "prediction_snapshots" ? "predictionSnapshots" : "oddsHistory";
  const maxRowsPerMatch = Math.max(0, Number(options.maxRowsPerMatch || 0));
  const rowsByKey = new Map(), retainedKeysByMatch = new Map();
  const audit = { selectedRows: 0, parsedRows: 0, invalidRows: 0, duplicateRows: 0, filteredRows: 0, compactedRows: 0,
    peakHeapUsed: options.observeMemory === true ? process.memoryUsage().heapUsed : null };
  return {
    add(row) {
      audit.selectedRows += 1;
      let payload;
      try { payload = JSON.parse(row.payload); } catch { /* invalid payload counted below */ }
      if (!payload || typeof payload !== "object") { audit.invalidRows += 1; return; }
      audit.parsedRows += 1;
      if (typeof options.acceptPayload === "function" && options.acceptPayload(payload) !== true) {
        audit.filteredRows += 1; return;
      }
      const matchKey = inputEventKey(payload);
      const key = payloadRowKey(payload, label, matchKey);
      if (rowsByKey.has(key)) {
        audit.duplicateRows += 1;
        if (options.preferLatestRows === true) return;
      }
      if (maxRowsPerMatch > 0) {
        if (matchKey && !rowsByKey.has(key)) {
          const retainedKeys = retainedKeysByMatch.get(matchKey) || [];
          if (retainedKeys.length >= maxRowsPerMatch) {
            audit.compactedRows += 1;
            if (options.preferLatestRows === true) return;
            const evictedKey = retainedKeys.shift();
            if (evictedKey) rowsByKey.delete(evictedKey);
          }
          retainedKeys.push(key);
          retainedKeysByMatch.set(matchKey, retainedKeys);
        }
      }
      rowsByKey.set(key, payload);
      if (options.observeMemory === true && audit.selectedRows % 128 === 0) {
        audit.peakHeapUsed = Math.max(audit.peakHeapUsed, process.memoryUsage().heapUsed);
      }
    },
    finish() {
      if (options.observeMemory === true) audit.peakHeapUsed = Math.max(audit.peakHeapUsed, process.memoryUsage().heapUsed);
      const rows = Array.from(rowsByKey.values());
      if (options.preferLatestRows === true) rows.sort((a, b) => Date.parse(a?.capturedAt || a?.firstSeenAt || "")
        - Date.parse(b?.capturedAt || b?.firstSeenAt || ""));
      return { ok: true, rows, limit: options.limit, ...audit, uniqueRows: rows.length };
    },
  };
};

module.exports = { payloadRowKey, createModelInputCollector };
