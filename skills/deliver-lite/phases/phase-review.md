### Phase 5.5 · 5.75 · 6: Review, security, assessment

Skip this file with `--no-review` (scratchpad: `5.5 SKIPPED — --no-review`) and go to `phases/phase-tests.md`.

#### Phase 5.5: One review pass per repo

Follow `/deliver` Phase 5.5 (`skills/deliver/phases/phase-5.5-code-review.md`) Steps 1, 1.4 and 1.5 as written — same reviewer agents, prompts, diff files, read-only backstop and finding task files — with these differences:

- **Review only this run's commits.** Pass `--base={start-shas.json[repo]}` to `write-review-diff.js` (feedback mode: the branch already carries the earlier feature work, which was reviewed in its own run).
- **Anti-overfit check on.** Add to every reviewer prompt: `Also flag any change that only makes a requirement's acceptance example pass (hard-coded values, special cases for the example input) instead of implementing the rule.`
- **Fix rounds: criticals only, at most 1 per repo.** Route each repo with Step 2's lanes, but:
  - `critical_total == 0` → clean. Non-critical findings stay as task files and go in the report; no fix round.
  - all criticals `mechanical` → dispatch the fix round (Step 3) without a gate.
  - any `architectural` critical → the per-repo gate of Step 2. This is the only gate after the lite gate.
- **The reviewer re-checks the fix, once** — `/deliver` Step 3 item 6 (targeted re-review of the fix commit only). No second fix round: `open` / `worse` verdicts and new criticals go to the report as residuals.

#### Phase 5.75: Security review (conditional)

Run `/deliver` Phase 5.75 (`skills/deliver/phases/phase-5.75-security-review.md`) only when its keyword trigger matches the feature description or the lite design — never ask (the lite gate is the only question point). Its findings follow the same fix-round rule as above.

#### Phase 6: Assessment (only when the contract changed)

Run `/deliver` Phase 6 (`skills/deliver/phases/phase-6-assess.md`) only when `contract_changed` is true AND 2+ repos were implemented. Otherwise SKIP with reason `no contract change` or `single repo`. Browser verification (its Step 6.5) runs on the same terms as in `/deliver`.

Load `phases/phase-tests.md`.
