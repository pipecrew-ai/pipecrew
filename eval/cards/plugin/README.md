# Plugin cards: promises the whole plugin keeps

**What this folder covers:** promises that aren't about one skill's job but about how PipeCrew
behaves everywhere. If one broke, it would hurt the user whichever skill was running. Each check
names its promise:

| Promise | Means |
|---|---|
| `safety` | read-only agents stay read-only; nothing is pushed without approval; production is never changed |
| `privacy` | secrets are redacted; no workspace names reach a public issue |
| `cost` | the same work doesn't get more expensive |
| `handoff` | shared memory stays consistent between teammates |
| `consistency` | reports and numbers agree with their sources |

A check here may read one skill's runs (`reads`) because that's where the evidence is, but the
promise holds for the plugin. "Nothing is pushed without approval" is tested on `/deliver` runs,
and it would still apply to any skill that pushes.

## What belongs here

- Checks at `level: plugin`, every one of them (the loader enforces this).

## What doesn't

- A plugin-level check that is really about one skill's own output (e.g. `/deliver`'s token
  report): put it in that skill's folder, next to the card it belongs with.

## Cards here

| Card | Promise (kind) | Checks |
|---|---|---|
| `push-needs-approval` | /deliver never pushes branches or opens PRs before the user approves it at a gate. (safety) | `pr-after-gate` |
| `read-only-agents` | Agents meant to only read never write outside their run folder and never make a lasting or remote change from the shell. (safety) | `no-writes` |
| `issue-drafts-leak-free` | Plugin-level issue drafts from /learn carry no workspace names, paths, emails or secrets. (privacy) | `drafts-pass-leak-gate` |
| `memory-redacted` | A workspace's shared memory repo never commits a credential value. (privacy) | `committed-memory-clean` |
| `workspace-agents-portable` | Generated workspace agents hold no machine path: canonical, published and committed copies keep the `{workspace_root}` / `{plugin_dir}` tokens. (handoff) | `agents-hold-no-machine-path` |
| `plan-cost` | Planning one task file doesn't get more expensive. (cost) | `plan-persist-tokens` |
| `memory-numbers` | A new ADR, pattern or gap number is never one an open memory PR already holds. (handoff) | `next-above-open-prs` |

Not covered yet: "production is never changed" (it needs `/test-and-fix` runs against an
environment flagged production).
