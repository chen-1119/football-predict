"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { composeCandidateCaptureLanes } = require("../scripts/runSyncWorker.cjs");
const { createCapturePublicationCoordinator } = require("../scripts/capturePublicationCoordinator.cjs");

function lane() {
  let release;
  const idle = new Promise(resolve => { release = resolve; });
  return {
    paused: false, inFlight: true, stopped: false,
    pause() { this.paused = true; }, resume() { this.paused = false; },
    stop() { this.stopped = true; this.paused = true; },
    waitForIdle: () => idle,
    finish() { this.inFlight = false; release(); },
  };
}

test("publication pauses both actual capture children and waits for both before writing", async () => {
  const formal = lane(), residual = lane();
  const composite = composeCandidateCaptureLanes(formal, () => residual);
  const coordinator = createCapturePublicationCoordinator();
  coordinator.attach(composite, "candidate");
  let wrote = false;
  const publication = coordinator.run("datastore:generation", () => { wrote = true; return "written"; });
  assert.equal(formal.paused, true);
  assert.equal(residual.paused, true);
  formal.finish();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(wrote, false, "the primary finishing cannot hide the still-running residual child");
  residual.finish();
  assert.equal(await publication, "written");
  assert.equal(formal.paused, false);
  assert.equal(residual.paused, false);
  composite.stop();
  assert.equal(formal.stopped && residual.stopped, true);
});

test("a child drain rejection keeps publication blocked and both children paused", async () => {
  const formal = lane(), residual = lane();
  formal.finish();
  residual.waitForIdle = async () => { throw new Error("child ownership not released"); };
  const composite = composeCandidateCaptureLanes(formal, () => residual);
  const coordinator = createCapturePublicationCoordinator();
  coordinator.attach(composite, "candidate");
  let wrote = false;
  await assert.rejects(coordinator.run("datastore:generation", () => { wrote = true; }), /ownership/);
  assert.equal(wrote, false);
  assert.equal(formal.paused && residual.paused, true);
});

test("an external pause remains owned externally and cannot strand a later publication cycle", async () => {
  for (const [formalPaused, residualPaused] of [[true, true], [true, false], [false, true], [false, false]]) {
    const formal = lane(), residual = lane();
    formal.finish(); residual.finish();
    if (formalPaused) formal.pause();
    if (residualPaused) residual.pause();
    const composite = composeCandidateCaptureLanes(formal, () => residual);
    const coordinator = createCapturePublicationCoordinator();
    coordinator.attach(composite, "candidate");
    let publications = 0;
    const publish = () => coordinator.run("datastore:generation", () => {
      assert.equal(formal.paused && residual.paused, true);
      assert.equal(formal.inFlight || residual.inFlight, false);
      return ++publications;
    });
    assert.equal(await publish(), 1);
    assert.equal(formal.paused, formalPaused, "the first cycle must preserve each external pause");
    assert.equal(residual.paused, residualPaused, "the first cycle must preserve each external pause");
    formal.resume();
    assert.equal(await publish(), 2);
    assert.equal(formal.paused, false, "a stale external pause cannot strand the primary after a later cycle");
    assert.equal(residual.paused, residualPaused, "the other handle's external pause remains protected");
    residual.resume();
    assert.equal(await publish(), 3);
    assert.equal(formal.paused, false, "the primary remains independent of the secondary's ownership");
    assert.equal(residual.paused, false, "a stale external pause cannot strand the residual after a later cycle");
  }
});
