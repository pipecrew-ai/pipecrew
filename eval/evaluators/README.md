# Change evaluators

Plugin-**development** tool — not a shipped user skill. Each file here is one "card"
that evaluates a change to the plugin itself. The runner (`../evaluate.js`) discovers
every `.js` in this folder and runs the ones that apply. Adding an evaluator = drop a
new file here; never edit the runner.

Run it:

```bash
node eval/evaluate.js --deliver-runs "<workspace>/<slug>/runs/deliver" [--deliver-runs ...] \
     [--cutoff YYYY-MM-DD] [--only <card>] [--changed <file> ...]
```

Tests: `node eval/evaluate.test.js`.

## The card shape

```js
module.exports = {
  name: 'my-check',                 // unique, shown in the verdict table
  kind: 'script',                   // 'script' (deterministic) | 'agent' (LLM judgment)
  watches: ['agents/foo.md'],       // which part of the plugin this watches;
                                    //   ['**'] = always-on (runs for every change)
  async run(ctx) {
    // ctx = { runDirs[], cutoff, pluginDir, args }
    return {
      verdict: 'pass',              // pass | warn | fail | info | skip | (error is set by the runner)
      summary: 'one line for the table',
      detail: 'optional multi-line, printed indented',
    };
  },
};
```

- **`watches`** ties a card to a part of the plugin. With `--changed <files>`, a card runs
  only if one of those files matches its `watches` (always-on cards — `['**']` — always
  run). With no `--changed`, every card runs.
- **Verdicts.** The runner exits non-zero only on `fail` or an uncaught `error`. `warn`
  means "found something worth seeing" without breaking a baseline sweep; `info` is pure
  reporting (the cost card); `skip` means "couldn't evaluate here".

## `script` vs `agent` cards

- **`script`** — there is a right answer to compute or compare (cost from logs, output vs
  source). Pure deterministic code. Both starter cards are this kind.
- **`agent`** — a quality judgment with no ground truth (e.g. "did this reworded prompt get
  clearer?"). The card shells out to `claude -p` itself and returns the verdict; the runner
  still just calls `run(ctx)`. None exist yet — add one when a change needs it. A card that
  needs a *real* plugin agent (Agent tool, `pipecrew:*` agents) can't run in this headless
  runner; run that evaluation from a Claude session instead.

## Current cards

| Card | Kind | Watches | What it checks |
|------|------|---------|----------------|
| `cost` | script | `**` (always-on) | Phase 4.5 `plan-persist` tokens / time / tool calls per task file, before vs after the cutoff. Cost comes from the run logs for any change. |
| `task-file-faithfulness` | script | `agents/task-planner.md`, `scripts/assemble-task-file.js` | Task files' enforce section is complete (no dropped ids), valid (no invented ids), and faithful (bodies match phase-1, not paraphrased). |
