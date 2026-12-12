'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { storePaths } = require('../server/dataGenerationStore.cjs');
const { bundleSemanticHash, commitCurrentDataGeneration, validateGenerationBundle } =
  require('../server/dataGenerationBundle.cjs');

function fixture(t) {
  const base = fs.realpathSync(os.tmpdir());
  const storeDir = fs.mkdtempSync(path.join(base, 'football-stage-reuse-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(storeDir)), base);
    assert(path.basename(storeDir).startsWith('football-stage-reuse-'));
    fs.rmSync(storeDir, { recursive: true });
  });
  const publicDataDir = path.join(storeDir, 'public');
  fs.mkdirSync(publicDataDir);
  const at = '2030-01-01T00:00:00.000Z';
  const payloads = {
    'matches-current.json': [{ id: 'current' }],
    'matches-history.json': [{ id: 'history-1', note: 'escaped " } ]' }],
    'sync-meta.json': { sourceCycleId: 'first', updatedAt: at,
      files: { current: 1, history: 1, predictionSnapshots: 1 } },
    'external-signals.json': { matches: {} },
    'odds-history.json': { nested: { rows: [1, 2] }, rows: [{ odds: 1.75 }, null, [4]] },
    'prediction-snapshots.json': { rows: [{ prediction: 'single' }] },
    'model-calibration.json': { version: 'fixture', generatedAt: at },
  };
  const commit = (raw = {}) => {
    for (const [name, value] of Object.entries(payloads)) {
      fs.writeFileSync(path.join(publicDataDir, name), raw[name] ?? JSON.stringify(value));
    }
    return commitCurrentDataGeneration({ storeDir, publicDataDir });
  };
  return { payloads, commit, paths: storePaths(storeDir) };
}

test('new generations parse history, odds and prediction rows once while checking all staged bytes', t => {
  const { payloads, commit } = fixture(t);
  const [history, odds, prediction] = [
    payloads['matches-history.json'][0],
    payloads['odds-history.json'].rows[0],
    payloads['prediction-snapshots.json'].rows[0],
  ].map(value => JSON.stringify(value));
  const count = new Map([[history, 0], [odds, 0], [prediction, 0]]);
  const parse = JSON.parse;
  const spy = t.mock.method(JSON, 'parse', (text, reviver) => {
    if (count.has(text)) count.set(text, count.get(text) + 1);
    return parse(text, reviver);
  });
  const result = commit();
  spy.mock.restore();
  assert.equal(count.get(history), 1);
  assert.equal(count.get(odds), 1);
  assert.equal(count.get(prediction), 1);
  assert.equal(result.validation.oddsRows, 3);
  assert.equal(result.validation.historyRows, 1);
  assert.equal(result.semanticHash, bundleSemanticHash(new Map(Object.entries(payloads))));
  assert.deepEqual(result.validation, validateGenerationBundle(result.context));
  assert.equal(commit().semanticNoop, true);
});

test('prediction metadata still has the staged 512 KiB admission bound', t => {
  const { payloads, commit, paths } = fixture(t);
  payloads['prediction-snapshots.json'].version = 'x'.repeat(512 * 1024);
  assert.throws(() => commit(), { code: 'SELECTED_JSON_VALUE_LIMIT' });
  assert.equal(fs.existsSync(paths.currentPointer), false);
});

test('incomplete or malformed inputs and declared count mismatches cannot advance the pointer', t => {
  const { payloads, commit, paths } = fixture(t);
  commit();
  const before = fs.readFileSync(paths.currentPointer);
  const history = payloads['matches-history.json'];
  history.push({ ...history[0] });
  assert.throws(() => commit(), /duplicate id/);
  history.pop();
  for (const invalid of ['{}', '{"rows":null}', '{"rows":[],"rows":[]}', '{"rows":[1],"other":[0,]}']) {
    assert.throws(() => commit({ 'odds-history.json': invalid }),
      error => ['GENERATION_SEMANTIC_INVALID', 'FILE_JSON_INVALID'].includes(error.code));
  }
  payloads['sync-meta.json'].files.history = 2;
  assert.throws(() => commit(), /files.history does not match/);
  assert.deepEqual(fs.readFileSync(paths.currentPointer), before);
});

for (const [name, oldValue, newValue, restoreBefore] of [
  ['matches-history.json', 'history-1', 'history-2', 'sync-meta.json'],
  ['odds-history.json', '1.75', '1.76', 'model-calibration.json'],
  ['prediction-snapshots.json', 'single', 'double', 'model-calibration.json'],
]) {
  test('same-size substitution during staged validation is rejected for ' + name, t => {
    const { payloads, commit, paths } = fixture(t);
    const original = JSON.stringify(payloads[name]);
    const changed = original.replace(oldValue, newValue);
    assert.notEqual(original, changed);
    assert.equal(Buffer.byteLength(original), Buffer.byteLength(changed));
    let substituted = false;
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (file, ...args) => {
      // Swap after the store's initial verification and restore before its
      // final pass. Only the in-validator check can detect this substitution.
      if (typeof file === 'string' && file.startsWith(paths.stagingDir + path.sep)) {
        const staged = path.join(path.dirname(file), name);
        if (path.basename(file) === 'matches-current.json') {
          fs.writeFileSync(staged, changed);
          substituted = true;
        } else if (path.basename(file) === restoreBefore) {
          fs.writeFileSync(staged, original);
        }
      }
      return read(file, ...args);
    });
    assert.throws(() => commit(), { code: 'FILE_HASH_MISMATCH' });
    assert.equal(substituted, true);
    assert.equal(fs.existsSync(paths.currentPointer), false);
  });
}
