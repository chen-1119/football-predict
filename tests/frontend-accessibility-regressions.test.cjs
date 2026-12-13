'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = require.resolve('../scripts/verifyFrontendAccessibility.cjs');
const verifier = new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });

// Mutate only the copy read by the checker. A test must prove the intended
// check fails without touching the source tree or the release candidate.
function check(suffix, before, after) {
  let changed = false;
  let report;
  const process = { exitCode: 0 };
  const readFileSync = (name, encoding) => {
    const contents = fs.readFileSync(name, encoding);
    if (!suffix || !name.endsWith(path.normalize(suffix))) return contents;
    const mutation = contents.replace(before, after);
    changed = mutation !== contents;
    return mutation;
  };
  verifier.runInNewContext({
    __dirname: path.dirname(file), process,
    console: { log(value) { report = JSON.parse(value); } },
    require(name) { return name === 'node:fs' ? { readFileSync } : require(name); },
  });
  if (suffix) assert.ok(changed, 'mutation missed ' + suffix);
  assert.equal(report.summary.total, 16);
  assert.equal(process.exitCode, report.ok ? 0 : 1);
  return report;
}

test('all accessibility checks inspect the current application', () => {
  assert.equal(check().ok, true);
});

for (const [label, source, before, after] of [
  ['clipboard', 'services/clipboard.ts', "document.execCommand('copy')", 'true'],
  ['clipboard', 'pages/Auth.tsx', 'if (result.ok)', 'if (true)'],
  ['prediction rows', 'styles/matchday-cards.css', 'max-width: 1080px', 'max-width: 960px'],
  ['prediction rows', 'styles/predictions.css', /@media \(max-width: 1080px\)/g, '@media (max-width: 960px)'],
  ['semantic status', 'styles/tokens.css', /--shell-warning:\s*#[a-f\d]{6};/i, '--shell-warning: #ffeeaa;'],
  ['mobile navigation', 'styles/shell.css', 'repeat(5, minmax(0, 1fr))', 'repeat(4, minmax(0, 1fr))'],
  ['unverified access', 'components/Navbar.tsx', "if (!isAccessVerified) return 'locked';", "if (!isAccessVerified) return 'syncing';"],
  ['live score', 'components/predictions/MatchSummaryRow.tsx', 'liveScore.updatedLabel', '""'],
  ['live score', 'components/predictions/MatchSummaryRow.tsx', 'settlement-eligible="false"', 'settlement-eligible="true"'],
  ['match detail public', 'pages/MatchDetail.tsx', 'publicPreMatchFactCards', 'upsetRiskScore'],
  ['post-match review', 'pages/LegacyHitAndWin.tsx', "match.status === 'FINISHED'", "true"],
  ['post-match review', 'components/recommendations/RecommendationCenter.tsx', 'useRecommendationReviewPage(reviewFilters,review)', 'loadCurrentFixtures()'],
  ['localized standings', 'pages/MatchDetail.tsx', /scope="col"/g, ''],
  ['localized standings', 'pages/LegacyHitAndWin.tsx', '<h2>', '<h1>'],
]) test(label + ' rejects regression in ' + source + ' (' + String(before).slice(0, 24) + ')', () => {
  const report = check('src/' + source, before, after);
  assert.equal(report.ok, false);
  assert.ok(report.checks.some(entry => entry.name.startsWith(label) && !entry.ok));
});
