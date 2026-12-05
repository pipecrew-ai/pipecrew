/**
 * Views over a results object (eval/schemas/results.schema.json):
 * the terminal table and the markdown checklist. Both read ONLY the results.
 */

const ICON = { pass: 'ok', warn: 'warn', fail: 'FAIL', info: 'info', skip: 'skip', error: 'ERR' };

function groupByCard(results) {
  const cards = new Map();
  for (const r of results) {
    if (!cards.has(r.card)) cards.set(r.card, { id: r.card, title: r.card_title, promise: r.promise, rows: [] });
    cards.get(r.card).rows.push(r);
  }
  return [...cards.values()];
}

function totals(results) {
  const t = { pass: 0, warn: 0, fail: 0, info: 0, skip: 0, error: 0 };
  for (const r of results) t[r.verdict]++;
  return t;
}

function runsBySkill(runs) {
  const by = {};
  for (const r of runs) by[r.skill] = (by[r.skill] || 0) + 1;
  const rh = runs.filter(r => r.rehearsal).length;
  return (Object.entries(by).map(([s, n]) => `${n} ${s}`).join(', ') || 'none') + (rh ? ` · ${rh} rehearsal` : '');
}

function terminal(res, { file } = {}) {
  const pad = (s, n) => (String(s) + ' '.repeat(n)).slice(0, n);
  const out = [];
  const cards = groupByCard(res.results);
  out.push('');
  out.push(`Evaluation — ${cards.length} card(s), ${res.results.length} check(s) · runs: ${runsBySkill(res.runs)}` +
    (res.ignored_runs ? ` (${res.ignored_runs} ignored: no run_start)` : '') +
    ` · since: ${res.since || '—'} · plugin ${res.plugin_version || '?'}`);
  out.push('─'.repeat(96));
  for (const c of cards) {
    out.push(`${c.title} — ${c.promise}`);
    for (const r of c.rows) {
      out.push(`  ${pad(r.check, 26)}${pad(`${r.level} · ${r.target}`, 22)}${pad(r.type, 8)}${pad(ICON[r.verdict], 6)}${r.summary}`);
      if (r.reason && r.reason !== r.summary) {
        String(r.reason).split(/\r?\n/).forEach((l, i) => out.push(`${' '.repeat(28)}${i ? '  ' : '↳ '}${l}`));
      }
    }
  }
  out.push('─'.repeat(96));
  const t = totals(res.results);
  out.push(Object.entries(t).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(' · ') || 'no checks');
  if (res.coverage) out.push('', ...coverageLines(res.coverage));
  if (file) out.push(`results: ${file}`);
  return out.join('\n');
}

/** Coverage block (informational): counts, then gap names grouped. */
function coverageLines(cov) {
  const out = ['Coverage (informational)'];
  const names = (rows, gap) => rows.filter(r => r.gaps.includes(gap)).map(r => r.name);
  for (const [label, rows, evid] of [['skills', cov.skills, 'run data'], ['agents', cov.agents, 'dispatches']]) {
    const feat = rows.filter(r => r.feature_checks > 0).length;
    const none = names(rows, 'no run data');
    out.push(`  ${label} ${rows.length}: ${feat} with a feature check · ${rows.length - none.length} with ${evid}`);
    const nf = names(rows, 'no feature check');
    if (nf.length) out.push(`    no feature check (${nf.length}): ${nf.join(', ')}`);
    if (none.length) out.push(`    no run data (${none.length}): ${none.join(', ')}`);
    const unrec = rows.filter(r => r.unrecorded_runs).map(r => `${r.name} (${r.unrecorded_runs})`);
    if (unrec.length) out.push(`    runs not recorded — no checkpoints / run_start, so no check can read them: ${unrec.join(', ')}`);
  }
  const p = cov.promises;
  out.push(`  promises ${p.length}: ${p.filter(x => x.feature_checks).length} with a feature check` +
    (p.some(x => !x.feature_checks) ? ` · none for: ${p.filter(x => !x.feature_checks).map(x => x.name).join(', ')}` : ''));
  if (cov.unknown_targets.length) out.push(`  unknown targets in cards: ${cov.unknown_targets.join(', ')}`);
  return out;
}

function coverageMarkdown(cov) {
  const out = ['', '## Coverage', '', 'Informational — it never blocks a release.', ''];
  out.push('| Skill | Feature checks | Basic checks | Runs | Unrecorded runs | Phases without a feature check | Gaps |');
  out.push('|---|---|---|---|---|---|---|');
  for (const r of cov.skills) {
    const bare = r.phases.filter(p => !p.feature_checks).map(p => p.phase).join(', ');
    out.push(`| ${r.name} | ${r.feature_checks} | ${r.basic_checks} | ${r.runs} | ${r.unrecorded_runs || 0} | ${cell(bare)} | ${cell(r.gaps.join('; '))} |`);
  }
  out.push('', '| Agent | Feature checks | Basic checks | Dispatches | Gaps |', '|---|---|---|---|---|');
  for (const r of cov.agents) out.push(`| ${r.name} | ${r.feature_checks} | ${r.basic_checks} | ${r.dispatches} | ${cell(r.gaps.join('; '))} |`);
  out.push('', '| Promise | Feature checks |', '|---|---|');
  for (const r of cov.promises) out.push(`| ${r.name} | ${r.feature_checks} |`);
  if (cov.unknown_targets.length) out.push('', `Unknown targets in cards: ${cov.unknown_targets.join(', ')}`);
  return out;
}

const cell = s => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function markdown(res) {
  const date = res.date.slice(0, 10);
  const out = [];
  out.push(`# Evaluation — ${res.since ? `${res.since}..HEAD` : 'all'} · ${date}`);
  out.push('');
  out.push(`Plugin ${res.plugin_version || '?'} · runs: ${runsBySkill(res.runs)}` + (res.ignored_runs ? ` · ${res.ignored_runs} ignored` : ''));
  for (const c of groupByCard(res.results)) {
    out.push('');
    out.push(`## ${c.title}`);
    out.push('');
    out.push(c.promise);
    out.push('');
    out.push('| Check | Level | Type | Pass when | Verdict | Evidence |');
    out.push('|---|---|---|---|---|---|');
    for (const r of c.rows) {
      const verdict = r.reason && r.verdict !== 'pass' ? `${r.verdict}: ${r.reason}` : `${r.verdict}: ${r.summary}`;
      out.push(`| ${cell(r.check)} | ${cell(`${r.level} · ${r.target}`)} | ${r.type} | ${cell(r.pass_when)} | ${cell(verdict)} | ${cell(r.evidence.join('; '))} |`);
    }
  }
  const findings = res.results.filter(r => ['fail', 'warn', 'error'].includes(r.verdict));
  out.push('');
  out.push('## Findings');
  out.push('');
  if (!findings.length) out.push('None.');
  else for (const r of findings) out.push(`- **${r.verdict}** ${r.card} / ${r.check}: ${r.reason || r.summary}`);
  if (res.coverage) out.push(...coverageMarkdown(res.coverage));
  out.push('');
  return out.join('\n');
}

module.exports = { terminal, markdown, totals, coverageLines };
