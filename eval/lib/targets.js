/**
 * Template cards (ADR-006 § 10): a card with `applies_to` becomes one copy per target.
 *
 *   applies_to: "agents" → one copy per agents/*.md        (check.agent = name)
 *   applies_to: "skills" → one copy per skills/* /SKILL.md (check.skill = name)
 *
 * A copy's id is "{card}/{target}". Each check gets its target field, a `target`
 * { kind, name, file } and `override` = card.overrides[target][checkId] (or {}).
 * Cards without applies_to pass through unchanged. A new kind of target is one more
 * line in TARGETS.
 */

const fs = require('fs');
const path = require('path');

const list = (dir, pick) => {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(pick).map(e => e.name).sort(); } catch { return []; }
};

const TARGETS = {
  agents: pluginDir => list(path.join(pluginDir, 'agents'), e => e.isFile() && e.name.endsWith('.md'))
    .map(f => ({ kind: 'agent', name: f.slice(0, -3), file: `agents/${f}` })),
  skills: pluginDir => list(path.join(pluginDir, 'skills'), e => e.isDirectory())
    .filter(d => fs.existsSync(path.join(pluginDir, 'skills', d, 'SKILL.md')))
    .map(d => ({ kind: 'skill', name: d, file: `skills/${d}/SKILL.md` })),
};

const FIELD = { agent: 'agent', skill: 'skill' };

/** Expand one card into its per-target copies (or [card] when it isn't a template). */
function expand(card, pluginDir) {
  if (!card.applies_to) return [card];
  const exclude = new Set(card.exclude || []);
  return TARGETS[card.applies_to](pluginDir)
    .filter(t => !exclude.has(t.name))
    .map(t => ({
      ...card,
      id: `${card.id}/${t.name}`,
      template: card.id,
      target: t,
      checks: card.checks.map(c => ({
        ...c,
        [FIELD[t.kind]]: t.name,
        target: t,
        override: ((card.overrides || {})[t.name] || {})[c.id] || {},
      })),
    }));
}

/** Expand every card. */
const expandAll = (cards, pluginDir) => cards.flatMap(c => expand(c, pluginDir));

module.exports = { TARGETS, expand, expandAll };
