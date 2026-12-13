"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { writeJson } = require("../scripts/syncData.cjs");
const { reconcileFastResultGeneration } = require("../scripts/reconcileFastResultGeneration.cjs");

function fixture(t, legacy) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "football-generation-json-"));
  const old = process.env.WRITE_LEGACY_STATIC_PAYLOADS;
  t.after(() => {
    if (old == null) delete process.env.WRITE_LEGACY_STATIC_PAYLOADS;
    else process.env.WRITE_LEGACY_STATIC_PAYLOADS = old;
    fs.rmSync(root, { recursive: true, force: true });
  });
  if (legacy == null) delete process.env.WRITE_LEGACY_STATIC_PAYLOADS;
  else process.env.WRITE_LEGACY_STATIC_PAYLOADS = legacy;
  const dataDir = path.join(root, "public", "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const file = name => path.join(dataDir, name + ".json");
  function check(name, compact) {
    const actual = fs.readFileSync(file(name), "utf8");
    const value = JSON.parse(actual);
    assert.equal(actual, JSON.stringify(value, null, compact ? undefined : 2) + "\n");
    return value;
  }
  return { root, dataDir, file, check };
}

for (const legacy of [undefined, "1", "0"]) {
  test(`generation formatting preserves values and atomic replacement, static=${legacy}`, t => {
    const { dataDir, file, check } = fixture(t, legacy);
    const compact = legacy === "0";
    for (const n of [1, 100]) {
      const rows = Array.from({ length: n }, (_, i) => ({
        id: i, name: "球队⚽\n\t", status: "FINISHED", fields: [null, true, i],
      }));
      for (const [name, value] of [
        ["matches-history", rows],
        ["post-match-reviews", { version: 1, rows, meta: { updatedAt: "2026-11-11T00:00:00Z" } }],
      ]) {
        assert.equal(writeJson(file(name), value), true);
        assert.deepEqual(check(name, compact), value);
        assert.equal(writeJson(file(name), value), false);
      }
      writeJson(file("matches-current"), rows);
      assert.deepEqual(check("matches-current", false), rows);
      writeJson(file("prediction-snapshots"), { rows });
      assert.deepEqual(check("prediction-snapshots", true), { rows });
    }
    assert.ok(!fs.readdirSync(dataDir).some(name => name.endsWith(".tmp")));
  });

  test(`reconciliation writes the same format and keeps the receipt separate, static=${legacy}`, t => {
    const { dataDir, file, check } = fixture(t, legacy);
    writeJson(file("matches-current"), []);
    writeJson(file("matches-history"), []);
    writeJson(file("post-match-reviews"), { rows: [], marker: "preserved" });
    writeJson(file("sync-meta"), { fastResultRevision: 3 });
    const run = () => reconcileFastResultGeneration({
      dataDir, quarantinePath: file("quarantine"),
      nativeSource: { receipt: { revision: 3 }, resolution: { finals: [], recoveryRows: [] } },
    });
    assert.equal(run().ok, true);
    assert.equal(check("post-match-reviews", legacy === "0").marker, "preserved");
    assert.equal(check("sync-meta", false).fastResultGenerationRevision, 3);
    assert.equal(run().skipped, true);
  });

  test(`both official-stage signal writers preserve existing external data, static=${legacy}`, t => {
    const { root, file, check } = fixture(t, legacy);
    for (const name of [
      "scripts/syncFreeFootballSignals", "scripts/syncPreMatchSignals", "scripts/footballDataDiscipline",
      "scripts/historicalEventStore", "scripts/freeFootballTeamAliases", "scripts/preMatchEvidenceAvailability",
      "scripts/externalSignalEventIdentity", "src/services/jointGoalFit", "src/services/strictInstant",
      "src/services/prematchEvidenceCoverage", "src/services/prematchV3Clock",
    ]) {
      const target = path.join(root, name + ".cjs");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(__dirname, "..", name + ".cjs"), target);
    }
    const retained = { unknown: ["赛前", null, 4.5] };
    writeJson(file("matches-current"), []);
    writeJson(file("matches-history"), []);
    for (const [script, detail] of [
      ["syncFreeFootballSignals", "free-football-signals"], ["syncPreMatchSignals", "pre-match-signals"],
    ]) {
      writeJson(file("external-signals"), { matches: {}, retained });
      const result = spawnSync(process.execPath, [`scripts/${script}.cjs`], {
        cwd: root, encoding: "utf8", timeout: 15000,
        env: { ...process.env, FOOTBALL_DATA_RESULTS_DIR: path.join(root, "empty") },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(check("external-signals", legacy === "0").retained, retained);
      check(detail, false);
    }
  });
}
