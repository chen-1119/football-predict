// Git is the transport for a data-only tree. Runtime readers still consume
// the original JSON files in a private checkout prepared before sync/startup.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const transport = require("./snapshotTransport.cjs");
const { streamJsonObjectArrays } = require("../server/streamedJsonObjectArrays.cjs");

const ref = "refs/heads/data";
const snapshot = "public/data/prediction-snapshots.json";
const shards = "snapshot-transport";
const fixed = new Set(["public/data/runtime-config.json", "public/data/worldcup-kimi-dataset.json"]);
const required = [
  "public/matches.json", "public/odds-history.json",
  ...["matches-current", "matches-history", "odds-history", "sync-meta", "external-signals",
    "five-hundred-details"].map(name => "public/data/" + name + ".json"),
];
// Only explicitly public products are eligible. Files such as GPT predictions,
// private archives, dotenv files and new incidental outputs cannot enter Git.
const products = new Set([...fixed, ...required, ...[
  "api-football-cache", "api-football-meta", "model-calibration", "model-strategy",
  "post-match-reviews", "pre-match-signals", "recommendation-bias-audit", "team-index",
  "weather-locations", "reference-integrity", "ai-arena", "uefa-official-results", "official-club-results",
].map(name => "public/data/" + name + ".json")]);

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", ...options });
}

function validOid(value) {
  return /^[0-9a-f]{40}$/.test(value);
}

function withTemp(action, parent = os.tmpdir()) {
  const dir = fs.mkdtempSync(path.join(parent, "football-data-"));
  try {
    return action(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function validateProducts(dir) {
  for (const file of products) {
    const target = path.join(dir, file);
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!stat && !required.includes(file)) continue;
    if (!stat?.isFile() || !stat.size || stat.size > 100 * 1024 * 1024) {
      throw new Error("Missing or invalid data product: " + file);
    }
    try {
      const value = JSON.parse(fs.readFileSync(target, "utf8"));
      if (!value || typeof value !== "object") throw new Error("Expected object or array");
    } catch {
      throw new Error("Invalid JSON product: " + file);
    }
  }
}

function materialize(commit) {
  if (!validOid(commit)) throw new Error("Expected the fetched data commit ID");
  withTemp(stage => {
    const filenames = new Set();
    const entries = git(["ls-tree", "-rz", "--full-tree", commit]).split("\0").filter(Boolean);
    for (const entry of entries) {
      const match = /^100644 blob ([a-f0-9]{40})\t([^\t\n\r]+)$/.exec(entry);
      if (!match) throw new Error("Unexpected object in data tree");
      const [, blob, file] = match;
      if (file === ".gitattributes") continue;
      const isShard = /^snapshot-transport\/(?:manifest\.json|\d{5}-(?:metadata|undated|\d{4}-\d{2})\.part)$/.test(file);
      if (!products.has(file) && !isShard) throw new Error("Unexpected data path: " + file);
      const target = path.join(stage, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const fd = fs.openSync(target, "wx");
      try {
        git(["cat-file", "blob", blob], { stdio: ["ignore", fd, "inherit"] });
      } finally {
        fs.closeSync(fd);
      }
      filenames.add(file);
    }
    validateProducts(stage);
    transport.unpack(path.join(stage, shards), path.join(stage, snapshot));
    // This checkout is disposable in Actions/rescue. Validate the entire prior
    // publication before replacing anything, and remove retired optional outputs.
    for (const file of [...products, snapshot]) {
      if (fixed.has(file)) continue; // Code-owned inputs always follow main.
      if (filenames.has(file) || file === snapshot) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.renameSync(path.join(stage, file), file);
      } else {
        fs.rmSync(file, { force: true });
      }
    }
  }, process.cwd()); // Stage on the checkout's filesystem for atomic file replacement.
}

function restore(receipt) {
  const probe = spawnSync("git", ["ls-remote", "--exit-code", "--heads", "origin", ref],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  let base;
  if (probe.status === 2) {
    // A genuine missing ref is the only bootstrap case. Network and auth
    // failures must not silently restart an incremental sync from frozen data.
    validateProducts(".");
    const scan = streamJsonObjectArrays(snapshot, {
      keys: ["rows"], inventoryFields: true,
      onItem(_key, row) {
        if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Invalid bootstrap snapshot row");
      },
    });
    if (!scan.fields.includes("rows")) throw new Error("Missing bootstrap snapshot rows");
    base = "absent";
  } else {
    if (probe.status !== 0) throw probe.error || new Error("Cannot look up data branch");
    git(["fetch", "--no-tags", "--depth=1", "--no-auto-maintenance", "origin", ref]);
    base = git(["rev-parse", "FETCH_HEAD"]).trim();
    materialize(base);
  }
  fs.writeFileSync(receipt, base + "\n", { flag: "wx" });
  console.log("Incremental data base: " + base);
}

function publish(receipt) {
  const base = fs.readFileSync(receipt, "utf8").trim();
  if (base !== "absent" && !validOid(base)) throw new Error("Invalid restore receipt");
  validateProducts(".");
  withTemp(temp => {
    const stage = path.join(temp, "tree");
    for (const file of products) {
      if (!fs.existsSync(file)) continue;
      const target = path.join(stage, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(file, target);
    }
    fs.writeFileSync(path.join(stage, ".gitattributes"), "* -text\n");
    transport.pack(snapshot, path.join(stage, shards));
    // Read back the transport before publishing a branch that the next sync
    // and rescue deployment will depend on.
    transport.verify(path.join(stage, shards));
    const gitDir = git(["rev-parse", "--absolute-git-dir"]).trim();
    const index = {
      cwd: stage, env: { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: stage,
        GIT_INDEX_FILE: path.join(temp, "index") },
    };
    git(["-c", "core.autocrlf=false", "add", "--force", "--", ".gitattributes", "public", shards], index);
    const tree = git(["write-tree"], index).trim();
    if (base !== "absent" && tree === git(["rev-parse", base + "^{tree}"]).trim()) {
      console.log("Published data is unchanged");
      return;
    }
    const commit = git(["commit-tree", tree, "-m", "Publish football data snapshot"]).trim();
    const expected = base === "absent" ? "" : base;
    git(["push", "--force-with-lease=" + ref + ":" + expected, "origin", commit + ":" + ref],
      { stdio: "inherit" });
  });
}

try {
  const [mode, arg, ...extra] = process.argv.slice(2);
  const actions = { restore, publish, materialize };
  if (!Object.hasOwn(actions, mode) || !arg || extra.length) {
    throw new Error("Usage: syncDataBranch.cjs restore|publish <receipt> OR materialize <commit>");
  }
  actions[mode](arg);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
