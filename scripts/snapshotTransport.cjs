'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { streamJsonObjectArrays } = require('../server/streamedJsonObjectArrays.cjs');

const FORMAT = 'prediction-snapshot-transport-v1';
// Include a NUL in the first bytes so Git's text conversion cannot change the
// original CRLF, indentation or bytes split in the middle of UTF-8 characters.
const MAGIC = Buffer.from('FSNP\0\x01', 'ascii');
const MAX_PART_BYTES = 64 * 1024 ** 2;
const MAX_SOURCE_BYTES = 2 * 1024 ** 3;
const MAX_PARTS = 65536;
const MAX_MANIFEST_BYTES = 16 * 1024 ** 2;
const sha = () => createHash('sha256');
const digestPattern = /^[a-f0-9]{64}$/;
const bucketPattern = /^(?:metadata|undated|\d{4}-(?:0[1-9]|1[0-2]))$/;
const partName = (i, bucket) => String(i + 1).padStart(5, '0') + '-' + bucket + '.part';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function checkLimit(limit) {
  check(Number.isSafeInteger(limit) && limit > MAGIC.length && limit <= MAX_PART_BYTES, 'Invalid part size limit');
}

function monthOf(row) {
  const date = row.capturedAt;
  if (typeof date !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])-\d{2}/.test(date)) return 'undated';
  // Sync writes UTC ISO instants. Use the recorded calendar month for legacy
  // timestamps too, independent of the machine time zone during restoration.
  return date.slice(0, 7);
}

function inspectSource(file, maxPartBytes) {
  // This is a transport for the retained snapshot emitted by syncData. Carry
  // the upstream window, old undated records and all evidence verbatim. Runs
  // can repeat the same month when source rows are not in chronological order.
  const runs = [];
  let rows = 0;
  const result = streamJsonObjectArrays(file, {
    keys: ['rows'], inventoryFields: true,
    onItem(_key, row, _index, range) {
      check(row && typeof row === 'object' && !Array.isArray(row) && range, 'Snapshot rows must be objects');
      const bucket = monthOf(row);
      const previous = runs.at(-1);
      if (!previous) runs.push({ bucket: 'metadata', start: 0, end: range.start });
      if (previous?.bucket === bucket) {
        previous.end = range.end;
      } else {
        if (previous) previous.end = range.start; // retain the exact intervening comma and whitespace
        runs.push({ bucket, ...range });
        check(runs.length <= MAX_PARTS, 'Too many snapshot month runs');
      }
      rows++;
    },
  });
  check(result.fields.includes('rows'), 'Snapshot must contain a rows array');
  runs.push({ bucket: 'metadata', start: runs.at(-1)?.end ?? 0, end: result.bytes });
  const parts = [];
  for (const { bucket, start, end } of runs) {
    for (let offset = start; offset < end; offset += maxPartBytes - MAGIC.length) {
      const bytes = Math.min(maxPartBytes - MAGIC.length, end - offset) + MAGIC.length;
      parts.push({ file: partName(parts.length, bucket), bucket, bytes });
      check(parts.length <= MAX_PARTS, 'Too many snapshot parts');
    }
  }
  return { rows, bytes: result.bytes, sha256: result.sha256, parts };
}

function openInput(file) {
  check(fs.lstatSync(file).isFile(), 'Expected a regular file: ' + file);
  return fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
}

function writeAll(fd, data) {
  for (let offset = 0; offset < data.length;) {
    const written = fs.writeSync(fd, data, offset, data.length - offset);
    check(written > 0, 'Short write');
    offset += written;
  }
}

function copyBytes(source, target, bytes, buffer, partHash, fullHash) {
  while (bytes > 0) {
    const read = fs.readSync(source, buffer, 0, Math.min(buffer.length, bytes), null);
    check(read > 0, 'Unexpected end of snapshot data');
    const chunk = buffer.subarray(0, read);
    writeAll(target, chunk);
    partHash.update(chunk);
    fullHash.update(chunk);
    bytes -= read;
  }
}

function pack(source, directory, { maxPartBytes = MAX_PART_BYTES } = {}) {
  checkLimit(maxPartBytes);
  const index = inspectSource(source, maxPartBytes);
  fs.mkdirSync(directory, { recursive: true });
  check(fs.lstatSync(directory).isDirectory(), 'Expected a plain transport directory');
  const lockFile = path.join(directory, '.pack.lock');
  const lock = fs.openSync(lockFile, 'wx');
  const created = [];
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const fullHash = sha();
  try {
    check(fs.readdirSync(directory).length === 1, 'Pack needs a new or empty directory');
    const input = openInput(source);
    try {
      for (const part of index.parts) {
        const output = path.join(directory, part.file);
        const fd = fs.openSync(output, 'wx');
        created.push(output);
        try {
          const partHash = sha().update(MAGIC);
          writeAll(fd, MAGIC);
          copyBytes(input, fd, part.bytes - MAGIC.length, buffer, partHash, fullHash);
          part.sha256 = partHash.digest('hex');
        } finally { fs.closeSync(fd); }
      }
      check(fs.readSync(input, buffer, 0, 1, null) === 0 && fullHash.digest('hex') === index.sha256,
        'Snapshot changed while packing');
    } finally { fs.closeSync(input); }
    const manifest = { format: FORMAT, maxPartBytes, ...index };
    const pending = path.join(directory, '.manifest-' + randomUUID());
    created.push(pending);
    fs.writeFileSync(pending, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(pending, path.join(directory, 'manifest.json'));
    return manifest;
  } catch (error) {
    for (const file of created) fs.rmSync(file, { force: true });
    throw error;
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(lockFile);
  }
}

function readManifest(directory) {
  check(fs.lstatSync(directory).isDirectory(), 'Expected a plain transport directory');
  const fd = openInput(path.join(directory, 'manifest.json'));
  let m;
  try {
    check(fs.fstatSync(fd).size <= MAX_MANIFEST_BYTES, 'Manifest too large');
    m = JSON.parse(fs.readFileSync(fd, 'utf8'));
  } finally { fs.closeSync(fd); }
  check(m?.format === FORMAT && Array.isArray(m.parts) && m.parts.length && m.parts.length <= MAX_PARTS,
    'Invalid snapshot transport manifest');
  checkLimit(m.maxPartBytes);
  check(Number.isSafeInteger(m.rows) && m.rows >= 0 && Number.isSafeInteger(m.bytes)
    && m.bytes > 0 && m.bytes <= MAX_SOURCE_BYTES && digestPattern.test(m.sha256), 'Invalid snapshot inventory');
  let bytes = 0;
  for (const [i, part] of m.parts.entries()) {
    check(part && typeof part.bucket === 'string' && bucketPattern.test(part.bucket)
      && part.file === partName(i, part.bucket) && digestPattern.test(part.sha256)
      && Number.isSafeInteger(part.bytes) && part.bytes > MAGIC.length && part.bytes <= m.maxPartBytes,
      'Invalid snapshot part at index ' + i);
    bytes += part.bytes - MAGIC.length;
  }
  check(bytes === m.bytes, 'Invalid snapshot byte total');
  return m;
}

function unpack(directory, destination) {
  const m = readManifest(directory);
  const parent = path.dirname(path.resolve(destination));
  fs.mkdirSync(parent, { recursive: true });
  const relative = path.relative(fs.realpathSync(directory), path.join(fs.realpathSync(parent), path.basename(destination)));
  check(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep),
    'Unpack destination must be outside the transport directory');
  const temporary = path.join(parent, '.snapshot-' + randomUUID() + '.tmp');
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const fullHash = sha();
  const output = fs.openSync(temporary, 'wx');
  try {
    try {
      for (const part of m.parts) {
        const source = openInput(path.join(directory, part.file));
        try {
          check(fs.fstatSync(source).size === part.bytes, 'Part size mismatch: ' + part.file);
          const header = Buffer.alloc(MAGIC.length);
          check(fs.readSync(source, header, 0, header.length, null) === header.length && header.equals(MAGIC),
            'Invalid part header: ' + part.file);
          const partHash = sha().update(header);
          copyBytes(source, output, part.bytes - header.length, buffer, partHash, fullHash);
          check(fs.readSync(source, buffer, 0, 1, null) === 0 && partHash.digest('hex') === part.sha256,
            'Part digest mismatch: ' + part.file);
        } finally { fs.closeSync(source); }
      }
      check(fullHash.digest('hex') === m.sha256, 'Snapshot digest mismatch');
    } finally { fs.closeSync(output); }
    // Re-derive the month assignments, physical boundaries and row count
    // before publishing. A relabelled part must fail even if its bytes match.
    const actual = inspectSource(temporary, m.maxPartBytes);
    check(actual.sha256 === m.sha256 && actual.rows === m.rows && actual.parts.length === m.parts.length
      && actual.parts.every((part, i) => part.file === m.parts[i].file && part.bytes === m.parts[i].bytes),
      'Snapshot month or row inventory mismatch');
    fs.renameSync(temporary, destination);
    return m;
  } finally { fs.rmSync(temporary, { force: true }); }
}

function verify(directory) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-transport-'));
  const output = path.join(scratch, 'restored.json');
  try { return unpack(directory, output); }
  finally { fs.rmSync(output, { force: true }); fs.rmdirSync(scratch); }
}

if (require.main === module) {
  try {
    const [action, ...args] = process.argv.slice(2);
    check(['pack', 'unpack', 'verify'].includes(action) && args.length === (action === 'verify' ? 1 : 2),
      'Usage: snapshotTransport.cjs pack <fullJSON> <new-or-empty-dir> | unpack <shardDir> <fullJSON> | verify <shardDir>');
    const m = { pack, unpack, verify }[action](...args);
    console.log(JSON.stringify({ action, bytes: m.bytes, rows: m.rows, parts: m.parts.length, sha256: m.sha256 }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { pack, unpack, verify };
