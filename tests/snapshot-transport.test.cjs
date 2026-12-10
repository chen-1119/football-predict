'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pack, unpack, verify } = require('../scripts/snapshotTransport.cjs');

function fixture(t, data) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-transport-test-'));
  const source = path.join(base, 'source.json');
  const dir = path.join(base, 'shards');
  const output = path.join(base, 'output.json');
  fs.writeFileSync(source, data);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { source, dir, output };
}

test('retains exact ordering, metadata, whitespace, escapes and original legacy row bytes across volumes', t => {
  const text = [
    '{', '  "publicReferenceEvidence": [{"nested":{"rows":[9]},"x":"月 ] } ,"}],',
    '  "\\u0072ows" : [',
    '  {"capturedAt":"2026-09-25T12:34:56Z", "n":1.0e+01, "u":"😀"},',
    '  {"capturedAt":"2026-10-04T17:00:00Z", "n":-0},',
    '  {"capturedAt":"2026-09-28T22:00:00Z","n":0},',
    '  {"legacy":"\\u0061","name":"引号 \\" 和括号 ]"} ],',
    '  "summary": {"total":4}, "retentionDays":365,',
    '  "publicReferenceDecisions":[3,2,1]', '}', '',
  ].join('\r\n');
  const { source, dir, output } = fixture(t, text);
  const m = pack(source, dir, { maxPartBytes: 47 });
  assert.deepEqual(m.parts.map(p => p.bucket).filter((v, i, a) => a[i - 1] !== v),
    ['metadata', '2026-09', '2026-10', '2026-09', 'undated', 'metadata']);
  assert.ok(m.parts.every(p => p.bytes <= 47 && fs.statSync(path.join(dir, p.file)).size === p.bytes));
  assert.equal(m.sha256, crypto.createHash('sha256').update(text).digest('hex'));
  assert.equal(m.rows, 4);
  assert.equal(verify(dir).sha256, m.sha256);
  fs.writeFileSync(output, 'prior contents');
  unpack(dir, output);
  assert.deepEqual(fs.readFileSync(output), fs.readFileSync(source));
  assert.throws(() => pack(source, dir), /new or empty/);
  assert.throws(() => unpack(dir, path.join(dir, 'manifest.json')), /outside/);
  assert.deepEqual(verify(dir), m);
});

test('range offsets remain exact when UTF-8 strings cross input chunks', t => {
  const payload = { rows: [{ capturedAt: '2026-12-01', text: '前⚽😀'.repeat(90000) }, { capturedAt: '2027-01-01' }] };
  const { source, dir, output } = fixture(t, JSON.stringify(payload));
  const m = pack(source, dir);
  assert.deepEqual(m.parts.map(p => p.bucket), ['metadata', '2026-12', '2027-01', 'metadata']);
  unpack(dir, output);
  assert.deepEqual(fs.readFileSync(output), fs.readFileSync(source));
});

test('empty rows preserve the entire document as metadata', t => {
  const { source, dir, output } = fixture(t, '{"x":[true],"rows":[],"rowsHistory":[{"x":1}]}\n');
  fs.mkdirSync(dir);
  const m = pack(source, dir);
  assert.equal(m.rows, 0);
  assert.deepEqual(m.parts.map(p => p.bucket), ['metadata']);
  unpack(dir, output);
  assert.deepEqual(fs.readFileSync(output), fs.readFileSync(source));
});

test('missing, corrupt or mislabeled parts and invalid inventory preserve the output on failure', t => {
  const { source, dir, output } = fixture(t, '{"rows":[{"capturedAt":"2026-09-30T10:00:00Z"}]}');
  const m = pack(source, dir);
  fs.writeFileSync(output, 'retained');
  const manifestFile = path.join(dir, 'manifest.json');
  const save = value => fs.writeFileSync(manifestFile, JSON.stringify(value));
  const reject = () => {
    assert.throws(() => unpack(dir, output));
    assert.equal(fs.readFileSync(output, 'utf8'), 'retained');
    assert.deepEqual(fs.readdirSync(path.dirname(output)).sort(), ['output.json', 'shards', 'source.json']);
  };
  const part = m.parts[1];
  const file = path.join(dir, part.file);
  const original = fs.readFileSync(file);
  fs.unlinkSync(file);
  reject();
  const corrupt = Buffer.from(original);
  corrupt[corrupt.length - 1] ^= 1;
  fs.writeFileSync(file, corrupt);
  reject();
  fs.writeFileSync(file, original);
  save({ ...m, parts: [...m.parts].reverse() }); reject();
  save({ ...m, rows: 2 }); reject();
  save({ ...m, sha256: '0'.repeat(64) }); reject();
  save({ ...m, parts: m.parts.map(p => p === part ? { ...p, file: '../source.json' } : p) }); reject();
  const renamed = part.file.replace('2026-09', '2026-08');
  fs.renameSync(file, path.join(dir, renamed));
  save({ ...m, parts: m.parts.map(p => p === part ? { ...p, file: renamed, bucket: '2026-08' } : p) }); reject();
});

test('rejects ambiguous or malformed snapshots before publishing a transport manifest', t => {
  const { source, dir } = fixture(t, '{}');
  for (const text of ['[]', '{}', '{"rows":null}', '{"rows":[9]}', '{"rows":[],"rows":[]}', '{"rows":[]} trailing']) {
    fs.writeFileSync(source, text);
    assert.throws(() => pack(source, dir));
    assert.ok(!fs.existsSync(path.join(dir, 'manifest.json')));
  }
});
