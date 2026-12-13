const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const readText = (relativePath) => fs.readFileSync(path.join(rootDir, relativePath), "utf8");
const checks = [];

const pushCheck = (name, ok, details = {}) => {
  checks.push({ name, ...details, ok: Boolean(ok) });
};

const app = readText("src/App.tsx");
const navbar = readText("src/components/Navbar.tsx");
const footer = readText("src/components/Footer.tsx");
const contactDock = readText("src/components/ContactDock.tsx");
const glossaryModal = readText("src/components/GlossaryModal.tsx");
const dialogFocus = readText("src/services/dialogFocus.ts");
const betSlip = readText("src/pages/BetSlipGenerator.tsx");
const hitAndWin = readText("src/pages/HitAndWin.tsx");
const matchDetail = readText("src/pages/MatchDetail.tsx");
const predictions = readText("src/pages/PredictionsList.tsx");
const auth = readText("src/pages/Auth.tsx");
const accessAdmin = readText("src/pages/AccessCodeAdmin.tsx");
const bestTips = readText("src/pages/BestTips.tsx");
const indexHtml = readText("index.html");
const css = readText("src/index.css");
const predictionsCss = readText("src/styles/predictions.css");
const bestTipsCss = readText("src/styles/best-tips.css");
const tokensCss = readText("src/styles/tokens.css");
const shellCss = readText("src/styles/shell.css");

const clipboard = readText("src/services/clipboard.ts");
const matchRow = readText("src/components/predictions/MatchSummaryRow.tsx");
const cardsCss = readText("src/styles/matchday-cards.css");
const legacyReview = readText("src/pages/LegacyHitAndWin.tsx");
const center = readText("src/components/recommendations/RecommendationCenter.tsx");
const modelNote = readText("src/components/recommendations/PublishedMatchPick.tsx");
const includesAll = (source, ...needles) => needles.every((needle) => source.includes(needle));

// The generator now redirects to Today. Check both active copy actions and
// require a verified write before either one announces success.
const copyConsumers = [auth, accessAdmin];
pushCheck("clipboard uses verified fallback result",
  includesAll(clipboard, "await navigator.clipboard.writeText(text)", "const copied = document.execCommand('copy')",
    "return copied", "ok: false, method: 'manual'", "textArea.remove()", "activeElement?.focus()")
  && copyConsumers.every((source) => includesAll(source, "import { copyText }", "if (result.ok)", 'role="status"', 'aria-live="polite"'))
  && includesAll(auth, "await copyText(recoveryCode)", "Select and copy the recovery code above.")
  && includesAll(accessAdmin, "await copyText(generatedCode.code)", "selectGeneratedCode()", "t('copyManual')")
  && ![...copyConsumers, betSlip, center].some((source) => /navigator\.clipboard|execCommand\(/.test(source)));

pushCheck("dialogs trap and restore focus", [
  "event.key !== 'Tab'",
  "event.shiftKey",
  "last.focus()",
  "first.focus()",
  "dialog.focus()"
].every((needle) => dialogFocus.includes(needle))
  && [contactDock, glossaryModal].every((source) => source.includes("trapDialogFocus(event") && source.includes("tabIndex={-1}"))
  && contactDock.includes("triggerRef.current?.focus()")
  && glossaryModal.includes("previouslyFocusedRef.current?.focus()"), {
  contactTrap: contactDock.includes("trapDialogFocus(event"),
  glossaryTrap: glossaryModal.includes("trapDialogFocus(event")
});

pushCheck("match detail tab keyboard model", [
  "type DetailTab = 'overview' | 'probability' | 'evidence' | 'history'",
  "detailTabOrder",
  "ArrowRight",
  "ArrowLeft",
  "Home",
  "End",
  'role="tablist"',
  'role="tab"',
  'role="tabpanel"',
  "aria-selected={activeTab === item.key}",
  "aria-controls={detailPanelId}",
  "aria-labelledby={detailTabId(activeTab)}",
  "tabIndex={activeTab === item.key ? 0 : -1}",
  "{ key: 'overview', label: t('overviewTab') }",
  "{ key: 'probability', label: t('probabilityTab') }",
  "{ key: 'evidence', label: t('evidenceTab') }",
  "{ key: 'history', label: t('historyTab') }",
  "activeTab === 'overview'",
  "activeTab === 'probability'",
  "activeTab === 'evidence'",
  "activeTab === 'history'"
].every((needle) => matchDetail.includes(needle))
  && (matchDetail.match(/role="tabpanel"/g) || []).length === 1
  && ![
    "predictionViewOrder",
    "predictionViewPanelId",
    "predictionViewTabId(predictionView)",
    "tabIndex={predictionView === item.key ? 0 : -1}"
  ].some((needle) => matchDetail.includes(needle)));

// Keep a rule inside its own max-width block. Never associate a later
// selector with an earlier, unrelated breakpoint.
function responsiveWidth(styles, ...rules) {
  const media = /@media\s*\(max-width:\s*(\d+)px\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
  for (const [, width, body] of styles.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(media)) {
    if (rules.every((rule) => rule.test(body))) return Number(width);
  }
  return 0;
}
const matchRowStackBreakpoint = responsiveWidth(predictionsCss,
  /\.predictions-v4__match-row,[^{}]*\{[^}]*grid-template-columns:\s*112px minmax\(0,\s*1fr\) 62px;/,
  /\.predictions-v4__match-slot\.is-odds,\s*\.predictions-v4__match-slot\.is-decision\s*\{[^}]*grid-column:\s*1 \/ -1;/);
const compactWidth = responsiveWidth(predictionsCss,
  /\.compact-match-row,[^{}]*\{[^}]*grid-template-columns:\s*minmax\(90px,/,
  /\.compact-match-row \.is-market-odds\s*\{[^}]*grid-column:\s*1 \/ -1;/);
const cardWidth = responsiveWidth(cardsCss,
  /\.compact-match-row\.match-row\.matchday-card\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\);[^}]*"market market"/);
pushCheck("prediction rows stack before the 1024px shell can clip them",
  Math.min(matchRowStackBreakpoint, compactWidth, cardWidth) >= 1080,
  { matchRowStackBreakpoint, compactWidth, cardWidth });

// Test the actual light surface instead of locking the design to old, pale colors.
function luminance(name) {
  const value = tokensCss.split("--" + name + ":")[1]?.split(";")[0].trim();
  if (!/^#[\da-f]{6}$/i.test(value)) return NaN;
  const [red, green, blue] = value.slice(1).match(/../g).map((hex) => {
    const channel = parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
function validStatus(name) {
  const hsl = tokensCss.split("--" + name + ":")[1]?.split(";")[0].trim();
  const match = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/.exec(hsl);
  const contrast = (luminance("shell-surface") + 0.05) / (luminance("shell-" + name) + 0.05);
  return match && +match[1] <= 360 && +match[2] <= 100 && +match[3] <= 100 && contrast >= 4.5
    && tokensCss.includes("--status-" + name + ": var(--shell-" + name + ");")
    && bestTipsCss.includes("var(--status-" + name)
    && !bestTipsCss.includes("var(--" + name + ",");
}
pushCheck("semantic status tokens preserve legacy HSL and direct-color consumers",
  ["warning", "danger"].every(validStatus));

pushCheck("mobile controls meet touch targets and match cards stay compact", [
  ".predictions-v4 .history-date-select select",
  "min-height: 44px;",
  "@media (max-width: 480px)",
  "grid-template-columns: minmax(104px, 0.72fr) minmax(0, 1.28fr);",
  "grid-template-columns: minmax(0, 1.12fr) minmax(118px, 0.88fr);"
].every((needle) => predictionsCss.includes(needle))
  && shellCss.includes(".app-shell-v2 .app-footer-policy.footer-policy-details summary")
  && shellCss.includes(".app-shell-v2 .app-footer .contact-entry-button.contact-dock-button")
  && (shellCss.match(/min-height:\s*44px;/g) || []).length >= 2);

const navEntries = navbar.match(/const navItems:[\s\S]*?= \[([\s\S]*?)\];/)?.[1] || "";
const tabKeys = Array.from(navEntries.matchAll(/\{ key: '([^']+)', labelKey:/g), (entry) => entry[1]);
const mobileColumns = Number(shellCss.match(/\.app-mobile-tabbar\s*\{[^}]*grid-template-columns:\s*repeat\((\d+),\s*minmax\(0, 1fr\)\)/)?.[1]);
pushCheck("mobile navigation has one column per visible tab and never covers the footer",
  tabKeys.join(",") === "best,fixtures,following,review,my" && mobileColumns === tabKeys.length
  && includesAll(navbar, "renderPrimaryNavigation(true)", "navItems.map(")
  && /\.app-frame\.app-shell-v2\s*\{\s*padding-bottom: calc\(var\(--shell-mobile-tabbar-height\) \+ env\(safe-area-inset-bottom\)\);/.test(shellCss),
  { tabKeys, mobileColumns });

pushCheck("unverified access does not masquerade as an endless data sync",
  /const dataStatus: DataStatus = \(\(\) => \{\s*if \(!isAccessVerified\) return 'locked';/.test(navbar)
  && includesAll(navbar, "type DataStatus = 'locked'", "locked: t('dataLocked')",
    "dataLocked: { zh: '公开预览', en: 'Public preview' }"));

pushCheck("live score presentation is display-only and exposes freshness",
  includesAll(predictions, "buildLiveScorePresentation(", "liveScore={liveScore}")
  && includesAll(matchRow, 'data-live-score-settlement-eligible="false"', "liveScore.updatedLabel",
    "liveScore.freshness", 'role="status"', 'aria-atomic="true"', "不用于结算")
  && !matchRow.includes('data-live-score-settlement-eligible="true"')
  && predictionsCss.includes(".live-score-card.is-stale"));

pushCheck("match detail public overview excludes pseudo-precise heuristics", [
  "publicPreMatchFactCards",
  "hasUsableFiveHundredDetails",
  "fiveHundredUsablePanels.map",
  "publicRecommendationBlockers",
  "predictionDataPolicyCopy",
  "<MixedModelEstimateNote language={language}",
  "截止后只结算赛果，不回写赛前方向",
  "模型进球期望（λ）",
  "官方赔率 / 让球",
  "盘口变化",
  "数据缺口"
].every((needle) => matchDetail.includes(needle))
  && includesAll(modelNote, 'data-model-source="mixed-uncalibrated"', "混合模型估计·未校准", "Odds-implied probabilities are not independent predictions")
  && !matchDetail.includes("predictionMeta?.dataPolicy?.[language]")
  && ![
    "冷门指数",
    "冷门触发",
    "排名与进攻欲望",
    "key: 'attack-intent'",
    "key: 'ranking-pressure'",
    "upsetRiskScore"
  ].some((needle) => matchDetail.includes(needle)));

pushCheck("footer policy disclosures are accessible and accurate", [
  "<details",
  "<summary>",
  "football_access_session",
  "nerdy_lang",
  "nerdy_user",
  "nerdy_hw_submission",
  "football_worldcup_prediction_wall",
  "不会上传或共享",
  "not uploaded or shared"
].every((needle) => footer.includes(needle)) && css.includes(".footer-policy-details"));

pushCheck("post-match review is historical-only and excludes personal pre-match notes", [
  "Post-match Review Center",
  "Only historical fixtures with results are shown",
  "selectedReviewDate",
  "systemReviewMatches",
  "Open full review"
].every((needle) => legacyReview.includes(needle))
  && legacyReview.includes("match.status === 'FINISHED' || Boolean(match.postMatchReview)")
  && includesAll(hitAndWin, 'mode="review"', "<LegacyHitAndWin", "initialReview={readReviewView(params)}")
  && includesAll(center, "useRecommendationReviewPage(reviewFilters,review)", "reviewPage.data?.summary",
    "review?tab==='single'?(reviewPage.data?.rows", "review?tab==='single'?[]:(reviewPage.data?.rows")
  && ![legacyReview, center].some((source) => /localStorage\.setItem\(STORAGE_KEY|todayMatches\.map|<form\b/.test(source))
  && !hitAndWin.includes("localStorage.setItem(STORAGE_KEY")
  && !hitAndWin.includes("todayMatches.map")
  && !hitAndWin.includes("<form")
  && app.includes('path="/review"')
  && app.includes('<Route path="/hitwin" element={<Navigate to="/review" replace />} />'));

pushCheck("navigation uses current-page semantics and dynamic status announcements", navbar.includes("aria-current={isActive ? 'page' : undefined}")
  && !navbar.includes("aria-pressed={isActive}")
  && navbar.includes('aria-haspopup="menu"')
  && navbar.includes('role="menu"')
  && navbar.includes("event.key === 'ArrowDown'")
  && navbar.includes("event.key === 'Escape'")
  && predictions.includes('role="status"')
  && predictions.includes('aria-live="polite"')
  && app.includes("handleRetry")
  && app.includes("handleBackToPredictions"));

pushCheck("localized standings and route headings", [
  "'Rank'",
  "'Team'",
  "'Played'",
  "'Points'",
  "scope=\"col\"",
  "<h1 className=\"sr-only\">"
].every((needle) => matchDetail.includes(needle))
  && [auth, accessAdmin].every((source) => source.includes("<h1"))
  && [bestTips, hitAndWin].every((source) => source.includes("<RecommendationCenter "))
  && includesAll(center, '<h1 id="rc-title">', "赛后复盘", "Result Review", "今日推荐", "Today’s Recommendations")
  && includesAll(betSlip, "<Navigate replace", "/best?tab=two", "/best?tab=three", "<RecommendationCenter ")
  && includesAll(app, 'path="/review"', 'path="/best"', 'path="/betslip"')
  && !legacyReview.includes("<h1") && legacyReview.includes("<h2>")
  && css.includes(".sr-only"));

pushCheck("lazy route fallback reserves the viewport before fixture cards render", [
  "min-height: max(420px, calc(100vh - 80px));",
  "min-height: max(420px, calc(100dvh - 80px));"
].every((needle) => shellCss.includes(needle))
  && shellCss.includes(".app-shell-v2 .route-loading,"));

pushCheck("shared route hero is discoverable before lazy route rendering", [
  'rel="preload"',
  'as="image"',
  'href="%BASE_URL%media/worldcup-glory-hero.jpg"',
  'fetchpriority="high"'
].every((needle) => indexHtml.includes(needle)));

const failed = checks.filter((check) => !check.ok);
const result = {
  ok: failed.length === 0,
  checkedAt: new Date().toISOString(),
  summary: {
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length
  },
  checks
};

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 1;
