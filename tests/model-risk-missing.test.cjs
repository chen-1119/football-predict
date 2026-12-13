'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('missing artifacts report a failed comparison without throwing or treating two absent fields as a match', () => {
  const file = require.resolve('../scripts/verifyModelRiskTiers.cjs');
  let report;
  const process = {env: {}, exitCode: 0};
  const script = new vm.Script(fs.readFileSync(file, 'utf8'), {filename: file});
  script.runInNewContext({
    __dirname: path.dirname(file), process,
    require: id => id === 'node:fs' ? {readFileSync() { throw Error('missing evaluation'); }} : require(id),
    console: {log: line => {report = JSON.parse(line);}},
  });
  assert.equal(process.exitCode, 1);
  assert.equal(report.ok, false);
  assert.equal(report.checks.find(entry => entry.name === 'market comparison risk summary is present').ok, false);
});
