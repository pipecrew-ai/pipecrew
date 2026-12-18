---
name: release
description: "Maintainer-only: release the PipeCrew plugin — version bump, CHANGELOG, release eval gate, release PR, GitHub Release, sync check, local plugin update, website sync. Use when the maintainer says \"release\" in the plugin repo. Repo-local; not shipped with the plugin."
---

# /release — ship a PipeCrew plugin version

Run from the plugin repo root. Release only on the maintainer's explicit word ("release", "merge and release"). Merging feature PRs is a separate decision: release what is on `main`.

## 1. Status
`git checkout main && git pull --ff-only`, then `node scripts/release.js status`.
- `[Unreleased] is empty` → nothing to release; say so and stop.
- Manifests disagree → stop and report.
- Open feature PRs the maintainer named → merge them first (squash, `--delete-branch`). A stacked PR: retarget it to `main` BEFORE deleting its base branch, then rebase it onto `main` (squash merges change commit ids).

## 2. Version
Use the suggested version (Added/Changed → minor, Fixed/Internal only → patch, BREAKING → major) unless the maintainer gave one. Check it is above `latest tag` (releases outpace branches). State the version in chat in one line; don't ask unless the [Unreleased] content makes the bump unclear.

## 3. Release branch + prepare
`git checkout -b chore/release-vX.Y.Z`, then `node scripts/release.js prepare --version=X.Y.Z`. It bumps both `plugin.json` files and dates the CHANGELOG section; exit 1 = refused, nothing written — report the reason. Then `node scripts/check-release-sync.js` (must say in sync; a missing tag is expected here).

## 4. Release gate — eval cards on real runs
Run the `eval:` command from step 1 (it covers every registered workspace's `runs/`). The planned `ai` judge count prints first; more than 30 needs the maintainer's OK and `--yes`.
- Read the fails from the newest `~/.claude/pipecrew/eval/results/*.json` (`verdict: "fail"`).
- A fail that a previous release waived for the same reason (check the last GitHub Release notes' "Release gate" line) → waive again and name it.
- Any other fail → stop. Report it with its evidence and ask: fix first, or waive with a reason.

## 5. Release PR → merge
Commit `chore(release): vX.Y.Z — <one-line summary> (#PRs)`, push, verify the push landed (`git rev-parse HEAD` = `origin/<branch>`), open the PR (body: what's in it + the gate result and any waiver). Squash-merge it with `--delete-branch`, then `git checkout main && git pull --ff-only`.

## 6. Publish
```
node scripts/release.js notes --version=X.Y.Z --since=<previous tag> [--waive="<card/check>: <why>"] > <scratch>/notes.md
gh release create vX.Y.Z --repo pipecrew-ai/pipecrew --target main --title "vX.Y.Z — <short title>" --notes-file <scratch>/notes.md
git fetch --tags && node scripts/check-release-sync.js --strict
```
`--strict` must pass (version, CHANGELOG, tag and Release agree).

## 7. Local install
`claude plugin marketplace update pipecrew` then `claude plugin update pipecrew@pipecrew`; confirm it reports the new version. The maintainer restarts Claude Code to load it.

## 8. Website + README
The website is a separate repo (ask for its path the first time; it is not in this repo).
- Bump every `pipecrew@<old>  ready` / `· v<old>` version string.
- Add a changelog entry above the previous one: plain-language bullets for users, written from the CHANGELOG section — what changes for them, not internal detail. Use generic examples only.
- Build, commit `docs: sync site to plugin vX.Y.Z (<summary>)`, push, then poll the live site until its bundle contains `vX.Y.Z`.
- README / CHEATSHEET: update only when a command, flag or install step changed.

## 9. Report
Version, the PRs it contains, the gate result and any waiver, the Release URL, the website commit and whether it's live, and "restart Claude Code to load it".

## Never
- Release, merge or push without the maintainer's word for this release.
- Skip the gate, or waive a new kind of fail on your own.
- Put workspace or client domain terms in the CHANGELOG, PR, notes or website copy.
