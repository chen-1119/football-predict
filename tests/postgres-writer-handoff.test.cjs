"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Isolate the real private witness. No pg import, live /proc, lock files,
// PostgreSQL connection or new production test hook is needed.
const scripts = path.resolve(__dirname, "../scripts");
const source = fs.readFileSync(path.join(scripts, "postgresGenerationSource.cjs"), "utf8");
const start = source.indexOf("function captureHandoffWitness(");
const end = source.indexOf("async function waitForCaptureHandoff(", start);
assert.ok(start >= 0 && end > start && start === source.lastIndexOf("function captureHandoffWitness("));
const body = new vm.Script('"use strict";\n' + source.slice(start, end) + "\ncaptureHandoffWitness");

function fixture(flag = "--deadline-only") {
  const workerPid = 101, ownerPid = 203, uid = 701;
  const exe = "/node", dir = path.join(scripts, "proof-lock");
  const process = { pid: 407, ppid: 306, execPath: exe, getuid: () => uid };
  const token = "12345678-1234-4123-a567-123456781234";
  const owner = { schemaVersion: 1, token, pid: ownerPid, hostname: "fixture", acquiredAt: new Date().toISOString() };
  const raw = entry => Buffer.from(JSON.stringify(entry, null, 2) + "\n");
  const command = (file, arg) => [exe, path.join(scripts, file), arg, ""].join("\0");
  const capture = { parent: workerPid, start: 31, exe, uid,
    cmd: command("captureCandidateProspectiveDeadline.cjs", flag) };
  const worker = { parent: 1, start: 6, exe, uid, cmd: command("runSyncWorker.cjs", "--loop") };
  const nodes = new Map([[ownerPid, capture], [workerPid, worker], [306, { parent: workerPid, start: 25, uid }]]);
  const missing = () => { throw Object.assign(new Error("fixture missing"), { code: "ENOENT" }); };
  const node = file => nodes.get(Number(file.split("/")[2])) || missing();
  const lock = { name: "owner.json", data: raw(owner), present: true, dirIno: 90n, fileIno: 91n,
    dirClock: 3n, fileClock: 3n, modified: 1n, extra: false };
  const claimName = ".owner.pointer-claim.203.33333333-3333-4333-a333-333333333333.json";
  const rename = (name = claimName) => { lock.name = name; lock.dirClock++; lock.fileClock++; };
  const move = () => { lock.present = false; };
  let event;
  const hit = point => {
    if (event?.point === point) {
      const action = event.action;
      event = undefined;
      action();
    }
  };
  function stat(directory) {
    return { uid: BigInt(uid), dev: 42n, ino: directory ? lock.dirIno : lock.fileIno,
      size: BigInt(lock.data.length), nlink: 1n,
      ctimeNs: directory ? lock.dirClock : lock.fileClock, mtimeNs: directory ? lock.dirClock : lock.modified,
      isDirectory: () => directory, isFile: () => !directory };
  }
  const io = {
    constants: { O_RDONLY: 0, O_NOFOLLOW: 1 },
    lstatSync(file, options) {
      if (!lock.present || (file !== dir && file !== path.join(dir, lock.name))) {
        if (options?.throwIfNoEntry === false) return undefined;
        return missing();
      }
      const s = stat(file === dir);
      if (file !== dir) hit("after-owner-stat");
      return s;
    },
    readdirSync(file) {
      assert.equal(file, dir);
      if (!lock.present) return missing();
      const names = [lock.name];
      if (lock.extra) names.push("unrelated");
      hit("after-list");
      return names;
    },
    openSync(file) {
      if (!lock.present || file !== path.join(dir, lock.name)) return missing();
      hit("after-open");
      return 11;
    },
    fstatSync(fd) { assert.equal(fd, 11); return stat(false); },
    readSync(fd, bytes) {
      assert.equal(fd, 11);
      const size = lock.data.copy(bytes);
      hit("after-owner-read");
      return size;
    },
    closeSync(fd) { assert.equal(fd, 11); },
    statSync(file) { return { uid: node(file).uid }; },
    readlinkSync(file) { return node(file).exe; },
    readFileSync(file) {
      const p = node(file);
      if (file.endsWith("/cmdline")) return p.cmd;
      const fields = ["S", String(p.parent), ...Array(17).fill("0"), String(p.start), "0"];
      return file.split("/")[2] + " (node) " + fields.join(" ");
    },
  };
  const make = body.runInNewContext({ __dirname: scripts, path, Buffer, process, fs: io, os: { hostname: () => "fixture" } });
  const timeout = new Error("original lock timeout");
  const watch = make(dir, owner, workerPid, timeout);
  return { watch, timeout, worker, capture, lock, rename, move, owner, raw, nodes, claimName,
    hook(point, action) { event = { point, action }; } };
}
function denied(f) {
  assert.throws(() => f.watch.stillHeld(), error => error === f.timeout || error?.code === "ENOENT");
}

for (const flag of ["--deadline-only", "--benchmark-only"]) {
  test(flag + " keeps waiting for the original claim and stops only after the directory moves", () => {
    const f = fixture(flag);
    assert.equal(f.watch.stillHeld(), true);
    f.rename();
    assert.equal(f.watch.stillHeld(), true);
    assert.equal(f.watch.stillHeld(), true);
    f.move();
    assert.equal(f.watch.stillHeld(), false);
    f.watch.sameWorker();
  });
}
for (const point of ["after-list", "after-owner-stat", "after-open", "after-owner-read"]) {
  test("owner claim during " + point + " is rechecked with the same inode and bytes", () => {
    const f = fixture();
    f.hook(point, f.rename);
    assert.equal(f.watch.stillHeld(), true);
    assert.equal(f.lock.name, f.claimName);
    f.move();
    assert.equal(f.watch.stillHeld(), false);
  });
}
test("directory migration after opening the owner file completes a normal handoff", () => {
  const f = fixture();
  f.hook("after-owner-read", () => { f.rename(); f.move(); });
  assert.equal(f.watch.stillHeld(), false);
});
for (const [reason, change] of [
  ["PID reuse", f => f.capture.start++],
  ["capture disappeared", f => f.nodes.delete(f.owner.pid)],
  ["capture parent changed", f => f.capture.parent++],
  ["same PID and ticks, other executable", f => { f.capture.exe = "/other"; }],
  ["same PID and ticks, added argument", f => { f.capture.cmd += "--extra\0"; }],
  ["same PID and ticks, different allowed lane", f => { f.capture.cmd = f.capture.cmd.replace("--deadline-only", "--benchmark-only"); }],
  ["capture UID changed", f => f.capture.uid++],
  ["worker PID reuse", f => f.worker.start++],
  ["worker command changed", f => { f.worker.cmd = f.worker.cmd.replace("--loop", "--once"); }],
  ["worker executable changed", f => { f.worker.exe = "/other"; }],
  ["successor owner PID", f => { f.lock.data = f.raw({ ...f.owner, pid: 204 }); }],
  ["replaced owner token", f => { f.lock.data = f.raw({ ...f.owner, token: f.owner.token.replace("1234", "2345") }); }],
  ["extra directory entry", f => { f.lock.extra = true; }],
  ["same owner bytes on new file", f => f.lock.fileIno++],
  ["same owner bytes in new directory", f => f.lock.dirIno++],
  ["unrelated claim PID", f => f.rename(f.claimName.replace(".203.", ".204."))],
  ["noncanonical claim UUID", f => f.rename(f.claimName.replace("4333", "5333"))],
  ["renamed file rewritten", f => { f.rename(); f.lock.modified++; }],
  ["owner restored from a claim", f => { f.rename(); assert.equal(f.watch.stillHeld(), true); f.rename("owner.json"); }],
  ["second claim", f => { f.rename(); assert.equal(f.watch.stillHeld(), true); f.rename(f.claimName.replace("33333333-", "44444444-")); }],
  ["new file races a real claim", f => f.hook("after-owner-read", () => { f.rename(); f.lock.fileIno++; })],
  ["successor pid races a real claim", f => f.hook("after-list", () => { f.rename(); f.lock.data = f.raw({ ...f.owner, pid: 204 }); })],
  ["capture switched executable under claim", f => { f.rename(); assert.equal(f.watch.stillHeld(), true); f.capture.exe = "/other"; }],
]) test("refuses " + reason, () => {
  const f = fixture();
  assert.equal(f.watch.stillHeld(), true);
  change(f);
  denied(f);
});
