/**
 * Load and validate evaluation cards (eval/cards/*.card.json).
 *
 * The contract is eval/schemas/card.schema.json. This is a small hand-written
 * validator for exactly the rules that schema uses (zero npm deps). Allowed
 * values are read from the schema file, so the schema stays the one source.
 */

const fs = require('fs');
const path = require('path');

const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'card.schema.json'), 'utf8'));
const CHECK = SCHEMA.$defs.check;

const CARD_KEYS = Object.keys(SCHEMA.properties);
const CHECK_KEYS = Object.keys(CHECK.properties);
const LEVELS = CHECK.properties.level.enum;
const TYPES = CHECK.properties.type.enum;
const PROMISES = CHECK.properties.promise.enum;
const ID_RE = new RegExp(SCHEMA.properties.id.pattern);
const VERSION_RE = new RegExp(CHECK.properties.since.pattern);
const FN_RE = new RegExp(CHECK.properties.script.pattern);
const TARGET_FIELD = { agent: 'agent', skill: 'skill', plugin: 'promise' };
const APPLIES = SCHEMA.properties.applies_to.enum;
const TEMPLATE_LEVEL = { agents: 'agent', skills: 'skill' };

const isStr = v => typeof v === 'string' && v.length > 0;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

/** Validate one parsed card. Returns a list of problems (strings). */
function validateCard(card, fileStem) {
  const errs = [];
  if (!card || typeof card !== 'object' || Array.isArray(card)) return ['card must be a JSON object'];

  for (const k of Object.keys(card)) if (!CARD_KEYS.includes(k)) errs.push(`unknown field "${k}"`);
  for (const k of SCHEMA.required) if (card[k] === undefined) errs.push(`missing "${k}"`);

  if (card.id !== undefined) {
    if (!isStr(card.id) || !ID_RE.test(card.id)) errs.push(`id "${card.id}" must be kebab-case`);
    else if (fileStem && card.id !== fileStem) errs.push(`id "${card.id}" must equal the file name "${fileStem}"`);
  }
  for (const k of ['title', 'promise']) if (card[k] !== undefined && !isStr(card[k])) errs.push(`"${k}" must be a non-empty string`);
  if (card.related_extra !== undefined && (!Array.isArray(card.related_extra) || !card.related_extra.every(isStr))) {
    errs.push('"related_extra" must be a list of non-empty strings');
  }

  const template = card.applies_to !== undefined;
  if (template && !APPLIES.includes(card.applies_to)) errs.push(`applies_to "${card.applies_to}" must be one of ${APPLIES.join(', ')}`);
  if (card.exclude !== undefined) {
    if (!template) errs.push('"exclude" only applies to a template card (applies_to)');
    else if (!Array.isArray(card.exclude) || !card.exclude.every(isStr)) errs.push('"exclude" must be a list of non-empty strings');
  }
  if (card.overrides !== undefined) {
    if (!template) errs.push('"overrides" only applies to a template card (applies_to)');
    else if (!isObj(card.overrides) || !Object.values(card.overrides).every(o => isObj(o) && Object.values(o).every(isObj))) {
      errs.push('"overrides" must be { target: { checkId: { … } } }');
    }
  }

  if (card.checks !== undefined) {
    if (!Array.isArray(card.checks) || card.checks.length === 0) errs.push('"checks" must be a non-empty list');
    else {
      const seen = new Set();
      card.checks.forEach((c, i) => {
        const at = `checks[${i}]${c && c.id ? ` (${c.id})` : ''}`;
        for (const e of validateCheck(c, template ? card.applies_to : null)) errs.push(`${at}: ${e}`);
        if (c && c.id) {
          if (seen.has(c.id)) errs.push(`${at}: duplicate check id`);
          seen.add(c.id);
        }
      });
    }
  }
  return errs;
}

/** appliesTo: the template card's applies_to (its checks get their target from the expansion). */
function validateCheck(c, appliesTo = null) {
  const errs = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['must be an object'];
  for (const k of Object.keys(c)) if (!CHECK_KEYS.includes(k)) errs.push(`unknown field "${k}"`);
  for (const k of CHECK.required) if (c[k] === undefined) errs.push(`missing "${k}"`);

  if (c.id !== undefined && (!isStr(c.id) || !ID_RE.test(c.id))) errs.push(`id "${c.id}" must be kebab-case`);
  if (c.level !== undefined && !LEVELS.includes(c.level)) errs.push(`level "${c.level}" must be one of ${LEVELS.join(', ')}`);
  if (c.type !== undefined && !TYPES.includes(c.type)) errs.push(`type "${c.type}" must be one of ${TYPES.join(', ')}`);
  if (c.promise !== undefined && !PROMISES.includes(c.promise)) errs.push(`promise "${c.promise}" must be one of ${PROMISES.join(', ')}`);
  if (c.since !== undefined && (typeof c.since !== 'string' || !VERSION_RE.test(c.since))) errs.push(`since "${c.since}" must be x.y.z`);
  for (const k of ['agent', 'skill', 'phase', 'reads', 'pass_when']) {
    if (c[k] !== undefined && !isStr(c[k])) errs.push(`"${k}" must be a non-empty string`);
  }

  const need = TARGET_FIELD[c.level];
  if (appliesTo) {
    const level = TEMPLATE_LEVEL[appliesTo];
    if (level && c.level !== undefined && c.level !== level) errs.push(`a card that applies_to ${appliesTo} needs level "${level}"`);
    if (need && c[need] !== undefined) errs.push(`leave out "${need}" — the template sets it for each target`);
  } else if (need && c[need] === undefined) errs.push(`level "${c.level}" needs "${need}"`);
  if (c.phase !== undefined && c.level !== 'skill') errs.push('"phase" only applies to level skill');

  if (c.type === 'script') {
    if (c.script === undefined) errs.push('type script needs "script" (function name)');
    else if (typeof c.script !== 'string' || !FN_RE.test(c.script)) errs.push(`script "${c.script}" is not a function name`);
    if (c.evidence !== undefined) errs.push('"evidence" only applies to type ai');
  }
  if (c.type === 'ai') {
    if (c.evidence === undefined) errs.push('type ai needs "evidence" (files to read)');
    else if (!Array.isArray(c.evidence) || c.evidence.length === 0 || !c.evidence.every(isStr)) errs.push('"evidence" must be a non-empty list of strings');
    if (c.script !== undefined) errs.push('"script" only applies to type script');
  }
  return errs;
}

/**
 * Load every *.card.json in cardsDir; resolve script functions from checksDir.
 * Returns { cards, errors } — errors are "file: problem" strings across ALL cards.
 */
function loadCards(cardsDir, checksDir) {
  const errors = [];
  let files;
  try {
    files = fs.readdirSync(cardsDir).filter(f => f.endsWith('.card.json')).sort();
  } catch (e) {
    return { cards: [], errors: [`cannot read cards dir ${cardsDir} (${e.message})`] };
  }
  const cards = [];
  const ids = new Map();
  for (const f of files) {
    const stem = f.slice(0, -'.card.json'.length);
    let card;
    try {
      card = JSON.parse(fs.readFileSync(path.join(cardsDir, f), 'utf8'));
    } catch (e) {
      errors.push(`${f}: not valid JSON (${e.message})`);
      continue;
    }
    const errs = validateCard(card, stem);
    if (!errs.length && ids.has(card.id)) errs.push(`duplicate card id (also in ${ids.get(card.id)})`);

    // Resolve script functions.
    if (!errs.length) {
      const scriptChecks = card.checks.filter(c => c.type === 'script');
      if (scriptChecks.length) {
        const modPath = path.join(checksDir, `${card.id}.js`);
        let mod = null;
        try { mod = require(modPath); } catch (e) { errs.push(`cannot load ${path.basename(modPath)} (${e.message.split('\n')[0]})`); }
        if (mod) {
          for (const c of scriptChecks) {
            if (typeof mod[c.script] !== 'function') errs.push(`check ${c.id}: ${card.id}.js exports no function "${c.script}"`);
            else c.fn = mod[c.script];
          }
        }
      }
    }

    if (errs.length) for (const e of errs) errors.push(`${f}: ${e}`);
    else { ids.set(card.id, f); cards.push(card); }
  }
  return { cards, errors };
}

/** Display string for a check's target: "deliver · 7", "reporter", "cost". */
function targetLabel(c) {
  if (c.level === 'skill') return c.phase ? `${c.skill} · ${c.phase}` : c.skill;
  if (c.level === 'agent') return c.agent;
  return c.promise;
}

module.exports = { validateCard, loadCards, targetLabel, SCHEMA };
