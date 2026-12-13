"use strict";

const { isTrustedOfficialFinal, isOfficialSportteryFinal, canonicalSourceMatchId, eventVersionOf } =
  require("../src/services/matchLifecycle.cjs");
const { authorityEventIdentity } = require("./fastResultAuthorityHighWater.cjs");

const clock = (value) => {
  if (typeof value !== "string") return NaN;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return NaN;
  const iso = new Date(ms).toISOString();
  return value === iso || value === iso.replace(".000Z", "Z") ? ms : NaN;
};

function officialRevision(match, id) {
  const review = match.postMatchReview;
  const settlement = review?.settlement;
  const revision = settlement?.resultRevision;
  const observed = clock(match.resultAuthorityObservedAt);
  const cycle = typeof match.sourceCycleId === "string" && match.sourceCycleId.trim();
  const event = authorityEventIdentity(match);
  if (!event || !cycle || !Number.isFinite(observed) || !isOfficialSportteryFinal(match)
    || !Number.isSafeInteger(revision) || revision < 1
    || review?.finalScore !== `${match.scoreHome}-${match.scoreAway}`
    || settlement?.version !== "recommendation-settlement-v1"
    || settlement.publicationId !== id || settlement.publicationVerified !== true) return null;
  return { revision, observed, cycle, event, corrected: match.resultSource === "sporttery:official-correction" };
}

const overlaps = (a, b) => a.some((value) => b.includes(value));
function supersedes(newer, older) {
  return newer?.corrected === true && !!older && newer.revision > older.revision
    && newer.observed > older.observed && newer.cycle !== older.cycle
    && newer.event.key === older.event.key
    && overlaps(newer.event.homeTeamIdentities, older.event.homeTeamIdentities)
    && overlaps(newer.event.awayTeamIdentities, older.event.awayTeamIdentities);
}

// Recompute from the immutable ledger, never the mutable match board.
// The ledger has already canonicalized the line and verified the binding.
function agreesWithPublishedPick(record, home, away, status) {
  if (!["HAD", "HHAD"].includes(record.marketType) || !["1", "X", "2"].includes(record.tipCode)) return false;
  if (typeof record.handicapLine !== "string" || !record.handicapLine.trim()) return false;
  const handicap = Number(record.handicapLine);
  if (!Number.isFinite(handicap) || (record.marketType === "HAD" && handicap !== 0)) return false;
  const adjusted = home + handicap;
  const outcome = adjusted > away ? "1" : adjusted < away ? "2" : "X";
  return status === (record.tipCode === outcome ? "WON" : "LOST");
}

// Call only after resolving the original publication and its exact binding.
// Keep compact observations, never a merged match or a reference to the archive.
// A signed-off score correction must outrank every competing score regardless
// of file order. An inconsistent settlement of the SAME score is never a fix.
function createVerifiedSettlementIndex() {
  const entries = new Map();
  const vetoed = new Set();
  function observe(match, prediction, publication) {
    const id = publication?.publicationId;
    const { scoreHome, scoreAway, resultProvenance: proof } = match;
    if (!id || !["WON", "LOST"].includes(prediction?.resultStatus)
      || !isTrustedOfficialFinal(match)
      || ![scoreHome, scoreAway].every((n) => Number.isSafeInteger(n) && n >= 0)
      || (proof?.scoreHome != null && proof.scoreHome !== scoreHome)
      || (proof?.scoreAway != null && proof.scoreAway !== scoreAway)
      || (proof?.sourceMatchId && canonicalSourceMatchId(proof.sourceMatchId) !== canonicalSourceMatchId(match.sourceMatchId || match.id))
      || (proof?.eventVersion && Date.parse(proof.eventVersion) !== Date.parse(eventVersionOf(match)))
      || (proof?.kickoffTime && Date.parse(proof.kickoffTime) !== Date.parse(match.kickoffTime))) return false;
    // Discarding just the erroneous row could restore an earlier win after
    // an official score correction. Veto the publication in every input order.
    if (!agreesWithPublishedPick(publication, scoreHome, scoreAway, prediction.resultStatus)) {
      vetoed.add(id);
      entries.delete(id);
      return false;
    }
    if (vetoed.has(id)) return false;
    if (!entries.has(id)) entries.set(id, []);
    entries.get(id).push({
      status: prediction.resultStatus, scoreHome, scoreAway, authority: officialRevision(match, id)
    });
    return true;
  }
  function accepts(id, status, scoreHome, scoreAway) {
    const copies = entries.get(id);
    if (vetoed.has(id) || !copies) return false;
    const sameScore = (x) => x.scoreHome === scoreHome && x.scoreAway === scoreAway;
    if (!copies.some(sameScore) || copies.some((x) => sameScore(x) && x.status !== status)) return false;
    return copies.every(sameScore) || copies.some((winner) => sameScore(winner)
      && copies.every((x) => sameScore(x) || supersedes(winner.authority, x.authority)));
  }
  return { observe, accepts };
}

module.exports = { createVerifiedSettlementIndex };
