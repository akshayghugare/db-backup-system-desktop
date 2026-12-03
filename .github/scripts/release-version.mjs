// Works out the next desktop version for the release workflow and whether this exact code was already released.
//
// Version (semantic versioning, from the latest vX.Y.Z tag):
//   major  – a commit says "BREAKING CHANGE", uses "type!:" (e.g. "feat!: …"), or contains [major]
//   minor  – a commit starts with "feat:" / "feat(scope):", or contains [minor]
//   patch  – anything else ("fix: …", "chore: …", …)
//   A manual choice (workflow_dispatch input "bump") wins. If package.json already holds a higher, unreleased
//   version (set by hand, or left by a failed run), that version is used as is.
//   The version is always unique: if the tag or a release already exists, the patch number is raised until free.
//
// Duplicates: every release body carries "<!-- release-sources: desktop@… backend@… frontend@… -->". If the newest
// releases already contain the same key, this run is skipped (same code → no second release).
//
// Outputs (GITHUB_OUTPUT): skip, version, bump, previous, key, notes_file

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const env = process.env;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const out = (name, value) => {
  const line = `${name}<<__EOF__\n${value}\n__EOF__\n`;
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, line);
  console.log(`${name}=${value}`);
};

const parse = (value) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value || "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const format = (v) => v.join(".");
const bumpVersion = (v, kind) => (kind === "major" ? [v[0] + 1, 0, 0] : kind === "minor" ? [v[0], v[1] + 1, 0] : [v[0], v[1], v[2] + 1]);

const desktopDir = env.DESKTOP_DIR || ".";
process.chdir(desktopDir);

// ---- current state -------------------------------------------------------------------------------------------
const tags = git("tag", "--list", "v*")
  .split("\n")
  .map((tag) => ({ tag, v: parse(tag) }))
  .filter((item) => item.v)
  .sort((a, b) => compare(b.v, a.v));
const latestTag = tags[0] ?? null;
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const pkgVersion = parse(pkg.version) ?? [0, 0, 0];

// ---- what changed (for the bump and the notes) ---------------------------------------------------------------
const RELEASE_COMMIT = /^chore\(release\):/;
const desktopLog = git("log", latestTag ? `${latestTag.tag}..HEAD` : "-n30", "--format=%H%x1f%s%x1f%b%x1e")
  .split("\x1e")
  .map((entry) => entry.trim())
  .filter(Boolean)
  .map((entry) => {
    const [sha, subject, body] = entry.split("\x1f");
    return { repo: "desktop", sha, subject, body: body || "" };
  })
  .filter((commit) => !RELEASE_COMMIT.test(commit.subject));

let dispatched = [];
try {
  const payload = JSON.parse(env.DISPATCH_PAYLOAD || "{}");
  const messages = Array.isArray(payload.messages) ? payload.messages : payload.message ? [payload.message] : [];
  dispatched = messages.slice(0, 50).map((message) => {
    const [subject, ...rest] = String(message).split("\n");
    return { repo: String(payload.repo || "source").replace(/^.*\//, ""), sha: String(payload.sha || ""), subject, body: rest.join("\n") };
  });
} catch {
  /* no payload */
}
const commits = [...dispatched, ...desktopLog];
const text = commits.map((c) => `${c.subject}\n${c.body}`).join("\n");

const manual = ["major", "minor", "patch"].includes(env.BUMP_INPUT) ? env.BUMP_INPUT : null;
const auto = /BREAKING[ -]CHANGE|^\w+(\([^)]*\))?!:|\[major\]/im.test(text) ? "major" : /^feat(\([^)]*\))?:|\[minor\]/im.test(text) ? "minor" : "patch";
const bump = manual || auto;

// ---- releases on GitHub (duplicates + taken versions) --------------------------------------------------------
const repo = env.GITHUB_REPOSITORY;
let releases = [];
if (repo) {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=50`, {
    headers: { ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}), Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (response.ok) releases = await response.json();
  else console.warn(`Could not list releases (${response.status}); continuing without the duplicate check.`);
}

// ---- next version --------------------------------------------------------------------------------------------
// The newest of: version tags, published releases (a release made by hand may not be tagged locally).
const published = releases.filter((r) => !r.draft).map((r) => parse(r.tag_name)).filter(Boolean);
const base = [latestTag?.v ?? [0, 0, 0], ...published].sort((a, b) => compare(b, a))[0];
let next;
if (!manual && compare(pkgVersion, base) > 0) next = pkgVersion; // already bumped by hand / by a failed run
else next = bumpVersion(compare(pkgVersion, base) > 0 ? pkgVersion : base, bump);

const existingTags = new Set(tags.map((item) => item.tag));
const takenVersions = new Set([...existingTags, ...releases.filter((r) => !r.draft).map((r) => r.tag_name)]);
// A draft left by a failed run with the same version is reused (the workflow deletes and recreates it).
while (takenVersions.has(`v${format(next)}`)) next = [next[0], next[1], next[2] + 1];

// The sources of this build. The desktop part ignores the workflow's own "chore(release)" commits.
const desktopSource = git("log", "-1", "--format=%H", "--invert-grep", "--grep=^chore(release):") || git("rev-parse", "HEAD");
const sourceSha = (dir) => {
  try {
    return dir && fs.existsSync(path.join(dir, ".git")) ? execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim() : "none";
  } catch {
    return "none";
  }
};
const key = `desktop@${desktopSource.slice(0, 12)} backend@${sourceSha(env.BACKEND_DIR).slice(0, 12)} frontend@${sourceSha(env.FRONTEND_DIR).slice(0, 12)}`;
const duplicate = releases.find((r) => !r.draft && String(r.body || "").includes(`release-sources: ${key}`));

// ---- notes ---------------------------------------------------------------------------------------------------
const lines = commits
  .filter((c) => c.subject && !/\[skip (release|ci)\]/i.test(c.subject))
  .slice(0, 40)
  .map((c) => `- ${c.subject.replace(/[<>]/g, "")}${c.repo !== "desktop" ? ` _(${c.repo})_` : ""}`);
const notes = [
  `## What's new in ${format(next)}`,
  "",
  ...(lines.length ? lines : ["- Improvements and fixes."]),
  "",
  "Installed apps update themselves: open the app and click **Update Now**.",
  "New users: download **DB-Backup-Restore-Setup.exe** below (or from the website).",
  "",
  `<!-- release-sources: ${key} -->`,
].join("\n");
const notesFile = path.resolve(env.RUNNER_TEMP || ".", "release-notes.md");
fs.writeFileSync(notesFile, notes);

out("skip", duplicate ? "true" : "false");
out("version", format(next));
out("bump", bump);
out("previous", compare(base, [0, 0, 0]) > 0 ? format(base) : "none");
out("key", key);
out("notes_file", notesFile);
if (duplicate) console.log(`This code was already released as ${duplicate.tag_name} — skipping.`);
