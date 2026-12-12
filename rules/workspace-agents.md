# Workspace agents: runtime paths

Workspace agents are the agents `/discover` generates for one workspace: `{slug}-product-owner`, `{slug}-assessor`, `{slug}-troubleshooter`, `{slug}-{type}-implementer` and `{slug}-{type}-reviewer`.

- **Canonical copy:** `{workspace_root}/{slug}/agents/{role}.md`. Shared memory commits it.
- **Published copy:** `{agents_dir}/{slug}-{role}.md`, where `{agents_dir}` = `node {plugin_dir}/scripts/workspace-root.js --agents-dir`.

## 1. The files hold tokens, never machine paths

A workspace agent names the workspace and the plugin only through the runtime tokens `{workspace_root}` and `{plugin_dir}`. Generation fills `{{…}}` placeholders only. It never substitutes `{workspace_root}`, `{plugin_dir}`, `{run_dir}` or `{repo.path}`.

No workspace agent holds a machine path: no drive-letter path, no home-dir path (`/Users/<user>/…`, `/home/<user>/…`, `/root/…`), no plugin install path (`…/plugins/cache/…`, `…/plugins/marketplaces/…`), and no path of a workspace repo. Repo files are cited relative to the repo root. A server or container path shaped like a home-dir path (for example `/home/node/app`) is reported too: describe it without the absolute path.

## 2. Every dispatch passes the values

Every dispatch of a workspace agent starts its prompt with these two lines. Both values are absolute paths with forward slashes:

```
workspace_root: {workspace_root}
plugin_dir: {plugin_dir}
```

This applies to the first dispatch and to every fresh re-dispatch. A `SendMessage` continuation already has the values.

It also applies to every implementer and reviewer dispatch, plugin-shipped agents included. `/review` in repo-path mode, with no workspace, leaves out the `workspace_root:` line.

## 3. Fallback when the agent is not published

If `{slug}-{role}` is not an available `subagent_type` in this session (not published, or published after the session started) and the canonical copy exists, dispatch `general-purpose` with this prompt start:

```
workspace_root: {workspace_root}
plugin_dir: {plugin_dir}
Read and behave as the agent defined at {workspace_root}/{slug}/agents/{role}.md, then:
```

A fresh re-dispatch of a fallback agent repeats all three lines. Tell the user to publish the agent with `publish` (section 4). The new agent is available from the next session.

## 4. `scripts/workspace-agents.js` publishes and checks

| Command | Does |
|---|---|
| `node {plugin_dir}/scripts/workspace-agents.js check {workspace_root}/{slug}/agents` | Reports machine paths, backslash paths after a token, unfilled template placeholders and leftover `{slug}` tokens. Add `--workspace-dir={workspace_root}/{slug}` to also report this machine's repo paths. |
| `node {plugin_dir}/scripts/workspace-agents.js tokenize {workspace_root}/{slug}/agents --workspace-dir={workspace_root}/{slug}` | Rewrites known workspace and plugin paths back to tokens, in place. Then checks. |
| `node {plugin_dir}/scripts/workspace-agents.js publish --workspace-dir={workspace_root}/{slug}` | Copies every `agents/*.md` agent to `{agents_dir}/{slug}-{role}.md`, tokenized. The canonical copy is not changed. Add `--dry-run` to only report. |

Exit codes:

- `0`: clean, or done.
- `2`: usage or IO error.
- `3`: a finding (machine path, backslash path, unfilled placeholder, leftover `{slug}`) or a wrong `name:` is left. `publish` skips that file.
- `4`: `publish` found a file at the target that belongs to another agent (a different `name:`). It does not overwrite it unless `--force` is given. Show each `conflict:` line and ask the user before re-running with `--force`.

When both `3` and `4` apply, `publish` exits `3` and still prints the `conflict:` lines.

Who runs it:

- `/discover` Phase C runs `check`, then `publish`.
- `/discover` incremental mode runs `tokenize`, then `publish`.
- `/join` and `/memory-sync pull` run `publish` and `node {plugin_dir}/scripts/sync-root-claude.js --config={workspace_root}/{slug}/config.json`, which writes the dispatch lines into the root `AGENTS.md`.
- `/deliver` pre-flight runs `publish --dry-run`.
- `scripts/sync-memory.js` tokenizes and checks `agents/` before every commit. A file that still holds a machine path is held back: the sync leaves it unchanged, prints its findings as `WARN … not synced` lines and commits everything else. Fix the listed lines, then sync again. Other findings are committed with a `WARN` line: `publish` refuses that file until they are fixed. A later `sync-memory.js pull` fast-forwards around held-back files unless the pull changes one of them.

## 5. Generating an agent

To generate an agent that has no canonical copy, or to regenerate an outdated one:

- Product-owner, assessor or troubleshooter: fill the `{{…}}` placeholders of `{plugin_dir}/templates/agents/{role}.md.template` as `/discover` Phase C Step 3 does (`{plugin_dir}/skills/discover/phases/phase-c-generation.md`). Write the result to `{workspace_root}/{slug}/agents/{role}.md`, run `check`, then `publish`.
- `{type}-implementer` or `{type}-reviewer`: follow Phase C Step 3.25 of the same file.
- Joined workspace: the owner generates the agent and syncs memory. The teammate runs `/pipecrew:memory-sync pull`, which publishes it.
