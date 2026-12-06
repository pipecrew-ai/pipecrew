#!/usr/bin/env node
/**
 * Unit tests for workspace-agents.js.
 * Zero deps: run with `node workspace-agents.test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const wa = require('./workspace-agents');

const SCRIPT = path.join(__dirname, 'workspace-agents.js');
const TEMPLATES = path.join(__dirname, '..', 'templates', 'agents');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-agents-test-'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, msg) { assert(a === b, `${msg || 'mismatch'}\n       got:  ${JSON.stringify(a)}\n       want: ${JSON.stringify(b)}`); }

let n = 0;
function dir(name) { const d = path.join(TMP, `${n++}-${name}`); fs.mkdirSync(d, { recursive: true }); return d; }
function put(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); return file; }
function run(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const kinds = (text) => wa.scanText(text).map((f) => f.kind);
const tok = (text, opts) => wa.tokenizeText(text, opts).text;

console.log('\nworkspace-agents tests\n');

// ── scanText ─────────────────────────────────────────────────────────
for (const [label, text, kind] of [
  ['drive path with a space', 'Read `C:/Users/Jane Doe/ws/acme/context/platform.md`.', 'machine-path'],
  ['backslash drive path', 'cd D:\\work\\acme', 'machine-path'],
  ['linux home', 'cat /home/bob/ws/acme/config.json', 'machine-path'],
  ['macOS home', 'see /Users/jane/acme', 'machine-path'],
  ['git-bash home', 'ls /c/Users/jane/acme', 'machine-path'],
  ['wsl home', 'ls /mnt/c/Users/jane/acme', 'machine-path'],
  ['version-pinned plugin cache under ~', 'node ~/.claude/plugins/cache/pipecrew/pipecrew/1.2.3/scripts/a.js', 'plugin-install-path'],
  ['JSON-escaped drive path', '"path": "C:\\\\Users\\\\jane\\\\acme"', 'machine-path'],
  ['WSL drive mount outside a profile', 'cd /mnt/d/work/acme', 'machine-path'],
  ['home-relative repo path', 'cd ~/work/acme-api', 'machine-path'],
  ['container path shaped like a home dir', 'WORKDIR /home/node/app', 'machine-path'],
  ['JSON-escaped plugin cache', '"C:\\\\x\\\\.claude\\\\plugins\\\\cache\\\\pipecrew"', 'plugin-install-path'],
  ['backslashes after a token', 'node {plugin_dir}\\scripts\\extract-block.js', 'backslash-path'],
  ['unfilled placeholder', 'name: {{WORKSPACE_SLUG}}-assessor', 'unfilled-placeholder'],
  ['leftover {slug} token', 'Read {workspace_root}/{slug}/context/platform.md', 'slug-token'],
  ['leftover {slug} in an agent name', 'Publish to ~/.claude/agents/{slug}-assessor.md', 'slug-token'],
]) {
  test(`scan flags: ${label}`, () => assert(kinds(text).includes(kind), `kinds: ${kinds(text)}`));
}

for (const [label, text] of [
  ['runtime tokens', 'Read `{workspace_root}/acme/context/platform.md` and run `node "{plugin_dir}/scripts/extract-block.js"`.'],
  ['other runtime tokens', 'Write {run_dir}/report.md; grep -rn x {repo.path}/src'],
  ['harness agents dir and marker under ~', 'Published to ~/.claude/agents/ and ~/.cursor/agents/; marker ~/.claude/.pipecrew-troubleshooter-active'],
  ['plugin root env var', '`${CLAUDE_PLUGIN_ROOT}/scripts/troubleshooter-bash-guard.js`'],
  ['URLs and log groups', 'curl -X POST http://localhost:8080/v1/x; aws logs tail /aws/ecs/payments-prod'],
  ['slash commands and API paths', 'Run /deliver --resume, then GET /api/Users/42.'],
  ['Jinja braces', '{{ form.csrf_token }} and {{user.name}}'],
  ['YAML escaped newline after a colon', 'description: "Inputs the caller must provide:\\n- repo_path: absolute path"'],
  ['YAML escapes after a token path', 'description: "Read {workspace_root}/acme/context/platform.md\\n\\nInputs:\\n- plugin_dir"'],
  ['root-level routes', 'GET /Users/{id}, /Users/.search, /home/settings, /home/:section and /Users/42/groups'],
  ['routes inside a path', 'import feed from "@/home/feed/latest"; see app/(home)/home/feed/page.tsx'],
  ['server paths', 'cat /etc/acme/config.json /srv/acme/context/x.md /var/log/acme/app.log'],
  ['route parameters named slug', 'GET /api/articles/{slug} and @router.get("/products/{slug}")'],
  ['a repo dir named plugins/cache', 'Cache adapters live in `src/plugins/cache/redis.ts`.'],
  ['regex escapes before a colon', String.raw`Times match ^\d\d:\d\d$ and \w:\s`],
]) {
  test(`scan allows: ${label}`, () => eq(kinds(text).join(','), ''));
}

test('scan excerpt drops the CR of a CRLF line', () => {
  eq(wa.scanText('cd C:/repos/x\r\nnext')[0].match, 'C:/repos/x');
});

test('scan reports a drive path once, not again as a /Users/ path', () => {
  eq(wa.scanText('Read C:/Users/jane/acme/context/platform.md').length, 1);
});

test('scan reports the line number', () => {
  const f = wa.scanText('ok\nok\nread C:/x/y\n');
  eq(f.length, 1); eq(f[0].line, 3);
});

test('scan reports a known path in any form, once', () => {
  const known = { knownPaths: ['/workspaces/acme-api', 'C:/dev/acme-web'] };
  eq(wa.scanText('cd /workspaces/acme-api/src', known).length, 1);
  eq(wa.scanText('cd /workspaces/acme-api-v2/src', known).length, 0);
  eq(wa.scanText('cd C:/dev/acme-web/src', known).length, 1);
  eq(wa.scanText('cd /c/dev/acme-web/src and /mnt/c/dev/acme-web', known).length, 2);
  eq(wa.scanText('cd /workspaces/acme-api', { knownPaths: ['/workspaces'] }).length, 0, 'a shallow known path is ignored');
});

// ── tokenizeText ─────────────────────────────────────────────────────
const LOCAL = { slug: 'acme', workspaceDirs: ['C:/Users/Jane Doe/ws/acme'], pluginDirs: ['C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/9.9.9'] };

test('local workspace dir with a space -> {workspace_root}', () => {
  eq(tok('Read `C:/Users/Jane Doe/ws/acme/context/platform.md` first.', LOCAL), 'Read `{workspace_root}/acme/context/platform.md` first.');
});
test('local workspace dir written with backslashes', () => {
  eq(tok('Read C:\\Users\\Jane Doe\\ws\\acme\\config.json', LOCAL), 'Read {workspace_root}/acme/config.json');
});
test('a JSON-escaped local path is rewritten', () => {
  eq(tok('"C:\\\\Users\\\\Jane Doe\\\\ws\\\\acme\\\\config.json"', LOCAL), '"{workspace_root}/acme/config.json"');
});
test('a YAML escape after a rewritten path is kept', () => {
  eq(tok('description: "Reads C:/Users/Jane Doe/ws/acme/context/platform.md\\n\\nInputs"', LOCAL),
    'description: "Reads {workspace_root}/acme/context/platform.md\\n\\nInputs"');
});
test('another machine\'s backslash plugin path comes out with / separators', () => {
  eq(tok('node C:\\Users\\bob\\.claude\\plugins\\cache\\pipecrew\\pipecrew\\1.0.0\\scripts\\extract-block.js', {}),
    'node {plugin_dir}/scripts/extract-block.js');
});
test('local plugin dir -> {plugin_dir}', () => {
  eq(tok('node C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/9.9.9/scripts/extract-block.js', LOCAL), 'node {plugin_dir}/scripts/extract-block.js');
});
test('two unquoted paths with spaces on one line (troubleshooter shape)', () => {
  eq(tok('node C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/1.23.4/scripts/extract-block.js C:/Users/Jane Doe/ws/acme/context/platform.md OBSERVABILITY', LOCAL),
    'node {plugin_dir}/scripts/extract-block.js {workspace_root}/acme/context/platform.md OBSERVABILITY');
});
test('older pinned plugin version (upgrade) -> {plugin_dir}', () => {
  eq(tok('`C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/1.23.4/templates/blocks/block-schemas.md`', LOCAL), '`{plugin_dir}/templates/blocks/block-schemas.md`');
});
test('pinned plugin cache under ~ -> {plugin_dir}', () => {
  eq(tok('see ~/.claude/plugins/cache/pipecrew/pipecrew/1.0.0/templates/blocks/x.json', {}), 'see {plugin_dir}/templates/blocks/x.json');
});
test('marketplace clone on another machine -> {plugin_dir}', () => {
  eq(tok('node /home/bob/.claude/plugins/marketplaces/pipecrew/scripts/extract-block.js', {}), 'node {plugin_dir}/scripts/extract-block.js');
});
test('another machine\'s workspace root (drive, with spaces)', () => {
  eq(tok('Read `D:/Team Share/pipecrew ws/acme/config.json` and D:/x/acme/context/platform.md', { slug: 'acme' }),
    'Read `{workspace_root}/acme/config.json` and {workspace_root}/acme/context/platform.md');
});
test('another machine\'s workspace root (posix)', () => {
  eq(tok('cat /home/bob/pipecrew/acme/context/observability.json', { slug: 'acme' }), 'cat {workspace_root}/acme/context/observability.json');
});
test('another machine\'s plugin dev clone, recognized by a file this plugin has', () => {
  eq(tok('node "E:/src/my pipecrew/scripts/extract-block.js"', {}), 'node "{plugin_dir}/scripts/extract-block.js"');
});
test('a repo path is not mistaken for the plugin', () => {
  const t = 'run E:/src/app/scripts/not-a-plugin-file.js';
  eq(tok(t, {}), t);
  assert(kinds(t).includes('machine-path'));
});
test('another plugin\'s cache path is left (and still flagged)', () => {
  const t = 'node ~/.claude/plugins/cache/other/other/1.0.0/x.js';
  eq(tok(t, {}), t);
  assert(kinds(t).includes('plugin-install-path'));
});
test('prose before a path is never swallowed', () => {
  eq(tok('Run /deliver then ~/.claude/plugins/cache/pipecrew/pipecrew/1.2.3/scripts/a.js', {}), 'Run /deliver then {plugin_dir}/scripts/a.js');
  eq(tok('C:/x/y and then ~/.claude/plugins/cache/pipecrew/pipecrew/1.2.3/scripts/z.js', {}), 'C:/x/y and then {plugin_dir}/scripts/z.js');
});
test('prose between a drive path and a later token or path is never swallowed', () => {
  for (const t of [
    'Edit C:/x/notes.md and then read {workspace_root}/acme/context/platform.md',
    'See D:/a/b.md, then the {plugin_dir}/scripts/extract-block.js helper',
    'C:/Users/jane is the profile and /srv/acme/config.json the config',
  ]) eq(tok(t, { slug: 'acme' }), t);
});
test('tokenizing mixed prose is idempotent', () => {
  const t = 'Edit C:/x/notes.md and read `D:/Team Share/pc/acme/config.json` then C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/1.0.0/scripts/a.js';
  const once = tok(t, { slug: 'acme' });
  eq(once, 'Edit C:/x/notes.md and read `{workspace_root}/acme/config.json` then {plugin_dir}/scripts/a.js');
  eq(tok(once, { slug: 'acme' }), once);
});
test('another machine\'s workspace path is rewritten only when the file exists here', () => {
  const ws = path.join(dir('exists'), 'acme');
  put(path.join(ws, 'context', 'platform.md'), 'x');
  const o = { slug: 'acme', workspaceDir: ws };
  eq(tok('cat /home/bob/pc/acme/context/platform.md', o), 'cat {workspace_root}/acme/context/platform.md');
  const repo = 'cat /home/bob/work/acme/mocks/handlers.ts';
  eq(tok(repo, o), repo);
});
test('a confirmed root brings its optional files along', () => {
  const ws = path.join(dir('confirmed'), 'acme');
  put(path.join(ws, 'context', 'platform.md'), 'x');
  eq(tok('Read /home/bob/pc/acme/context/platform.md and /home/bob/pc/acme/context/audit-findings.md (if present); not /home/bob/work/acme/mocks/h.ts', { slug: 'acme', workspaceDir: ws }),
    'Read {workspace_root}/acme/context/platform.md and {workspace_root}/acme/context/audit-findings.md (if present); not /home/bob/work/acme/mocks/h.ts');
});
test('punctuation after a plugin version or a dir is kept', () => {
  eq(tok('(plugin at ~/.claude/plugins/cache/pipecrew/pipecrew/1.2.3) and [p](~/.claude/plugins/cache/pipecrew/pipecrew/1.2.3), then reload. Installed at ~/.claude/plugins/cache/pipecrew/pipecrew/9.9.9.'),
    '(plugin at {plugin_dir}) and [p]({plugin_dir}), then reload. Installed at {plugin_dir}.');
});
test('this machine\'s dir in Git Bash or WSL form, or before a period', () => {
  const o = { slug: 'acme', workspaceDirs: ['C:/Users/Jane Doe/ws/acme'] };
  eq(tok('Read /c/Users/Jane Doe/ws/acme/context/p.md and /mnt/c/Users/Jane Doe/ws/acme/config.json. It lives at C:/Users/Jane Doe/ws/acme.', o),
    'Read {workspace_root}/acme/context/p.md and {workspace_root}/acme/config.json. It lives at {workspace_root}/acme.');
});
test('scan reports a UNC repo path in either slash style', () => {
  const known = ['\\\\wsl.localhost\\Ubuntu\\home\\jane\\code\\acme-api'];
  const t = 'cd \\\\wsl.localhost\\Ubuntu\\home\\jane\\code\\acme-api\\tests\nopen //wsl.localhost/Ubuntu/home/jane/code/acme-api/README.md\nnot //wsl.localhost/Ubuntu/home/jane/code/acme-api-v2';
  eq(wa.scanText(t, { knownPaths: known }).map((f) => `${f.line}:${f.kind}`).join(','), '1:machine-path,2:machine-path');
});
test('a server path is never taken for a workspace root', () => {
  for (const t of ['cat /etc/acme/config.json', 'ls /srv/acme/context/', 'tail /var/log/acme/history/x.log']) eq(tok(t, { slug: 'acme' }), t);
});
test('workspace inside a plugin clone keeps {workspace_root}', () => {
  const o = { slug: 'acme', pluginDirs: ['C:/src/pipecrew'], workspaceDirs: ['C:/src/pipecrew/.claude/pipecrew/acme'] };
  eq(tok('C:/src/pipecrew/.claude/pipecrew/acme/context/platform.md and C:/src/pipecrew/scripts/a.js', o),
    '{workspace_root}/acme/context/platform.md and {plugin_dir}/scripts/a.js');
});
test('a sibling dir sharing the plugin dir prefix is untouched', () => {
  const t = 'C:/src/pipecrew-eval/notes.md';
  eq(tok(t, { pluginDirs: ['C:/src/pipecrew'] }), t);
});
test('tokenizing is idempotent', () => {
  const once = wa.tokenizeText('node C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/1.23.4/scripts/x.js C:/Users/Jane Doe/ws/acme/context/p.md', LOCAL);
  assert(once.count === 2, `count ${once.count}`);
  eq(wa.tokenizeText(once.text, LOCAL).count, 0);
});

// ── helpers ──────────────────────────────────────────────────────────
test('frontmatterName: plain, quoted, CRLF, none', () => {
  eq(wa.frontmatterName('---\nname: acme-assessor\nmodel: opus\n---\nbody'), 'acme-assessor');
  eq(wa.frontmatterName('---\r\nname: "acme-po"\r\n---\r\n'), 'acme-po');
  eq(wa.frontmatterName('# no frontmatter\nname: x'), null);
});
test('readSlug: config.json, then config.portable.json, then dir name', () => {
  const a = dir('slug-a'); put(path.join(a, 'config.json'), '\uFEFF{"workspace":{"slug":"from-config"}}');
  const b = dir('slug-b'); put(path.join(b, 'config.portable.json'), '{"workspace":{"slug":"from-portable"}}');
  const c = path.join(dir('slug-c'), 'dirname-slug'); fs.mkdirSync(c);
  eq(wa.readSlug(a), 'from-config'); eq(wa.readSlug(b), 'from-portable'); eq(wa.readSlug(c), 'dirname-slug');
});

// ── CLI ──────────────────────────────────────────────────────────────
test('check: clean -> 0, machine path -> 3, --json, usage -> 2', () => {
  const d = dir('check');
  put(path.join(d, 'clean.md'), 'Read {workspace_root}/acme/context/platform.md\n');
  eq(run(['check', d]).code, 0);
  put(path.join(d, 'dirty.md'), 'line\nRead C:/Users/x/acme/context/platform.md\n');
  const r = run(['check', d]);
  eq(r.code, 3); assert(/dirty\.md:2: machine-path/.test(r.out), r.out);
  const j = JSON.parse(run(['check', d, '--json']).out);
  assert(j.ok === false && j.files === 2 && j.findings[0].line === 2, JSON.stringify(j));
  eq(run(['check']).code, 2);
  eq(run(['check', path.join(d, 'missing')]).code, 2);
});

test('check --workspace-dir also reports this machine\'s repo paths', () => {
  const ws = path.join(dir('known'), 'acme');
  put(path.join(ws, 'config.json'), JSON.stringify({ workspace: { slug: 'acme' }, repos: { api: { path: '/workspaces/acme-api' } } }));
  const f = put(path.join(ws, 'agents', 'api-implementer.md'), 'Run the tests in /workspaces/acme-api/src.\n');
  eq(run(['check', f]).code, 0);
  const r = run(['check', f, `--workspace-dir=${ws}`]);
  eq(r.code, 3); assert(/api-implementer\.md:1: machine-path/.test(r.out), r.out);
  eq(run(['check', f, `--workspace-dir=${path.join(ws, 'missing')}`]).code, 2);
});

test('tokenize: rewrites in place, --dry-run writes nothing, leftovers -> 3', () => {
  const ws = path.join(dir('tok'), 'acme');
  put(path.join(ws, 'config.json'), '{"workspace":{"slug":"acme"}}');
  const wsAbs = path.resolve(ws).replace(/\\/g, '/');
  const f = put(path.join(ws, 'agents', 'assessor.md'), `Read \`${wsAbs}/context/platform.md\`.\n`);
  const dry = run(['tokenize', f, `--workspace-dir=${ws}`, '--dry-run']);
  eq(dry.code, 0); assert(/would tokenize/.test(dry.out), dry.out);
  assert(fs.readFileSync(f, 'utf8').includes(wsAbs), 'dry-run changed the file');
  eq(run(['tokenize', f, `--workspace-dir=${ws}`]).code, 0);
  eq(fs.readFileSync(f, 'utf8'), 'Read `{workspace_root}/acme/context/platform.md`.\n');
  const g = put(path.join(ws, 'agents', 'x-implementer.md'), 'cd C:/repos/x/src\n');
  eq(run(['tokenize', g, `--workspace-dir=${ws}`]).code, 3);
});

function agent(name, body) { return `---\nname: ${name}\ndescription: "test agent"\n---\n${body}\n`; }

test('publish: tokenized copies, canonical untouched, idempotent, conflicts, leaks', () => {
  const root = dir('pub');
  const ws = path.join(root, 'acme');
  const agentsDir = path.join(root, 'agents-home');
  const wsAbs = path.resolve(ws).replace(/\\/g, '/');
  put(path.join(ws, 'config.json'), '{"workspace":{"slug":"acme"}}');
  const po = put(path.join(ws, 'agents', 'product-owner.md'), agent('acme-product-owner',
    `Read \`${wsAbs}/context/platform.md\`; schema \`C:/Users/Jane Doe/.claude/plugins/cache/pipecrew/pipecrew/1.23.4/templates/blocks/block-schemas.md\`.`));
  put(path.join(ws, 'agents', 'assessor.md'), agent('acme-assessor', 'Read `{workspace_root}/acme/context/platform.md`.'));
  put(path.join(ws, 'agents', 'type-map.json'), '{}');

  const r1 = run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${agentsDir}`]);
  eq(r1.code, 0, r1.out + r1.err);
  const pub = fs.readFileSync(path.join(agentsDir, 'acme-product-owner.md'), 'utf8');
  assert(pub.includes('`{workspace_root}/acme/context/platform.md`') && pub.includes('`{plugin_dir}/templates/blocks/block-schemas.md`'), pub);
  eq(wa.scanText(pub).length, 0, 'published copy holds a machine path');
  assert(fs.readFileSync(po, 'utf8').includes(wsAbs), 'canonical copy was modified');
  assert(!fs.existsSync(path.join(agentsDir, 'acme-type-map.json')), 'non-agent file published');

  const r2 = run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${agentsDir}`]);
  eq(r2.code, 0); assert((r2.out.match(/unchanged/g) || []).length === 2, r2.out);

  put(path.join(agentsDir, 'acme-assessor.md'), agent('someone-elses-agent', 'mine'));
  const r3 = run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${agentsDir}`]);
  eq(r3.code, 4, r3.out); assert(fs.readFileSync(path.join(agentsDir, 'acme-assessor.md'), 'utf8').includes('someone-elses-agent'), 'conflict overwritten');
  eq(run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${agentsDir}`, '--force']).code, 0);
  assert(fs.readFileSync(path.join(agentsDir, 'acme-assessor.md'), 'utf8').includes('name: acme-assessor'), '--force did not overwrite');

  put(path.join(ws, 'agents', 'x-implementer.md'), agent('acme-x-implementer', 'cd C:/repos/x/src'));
  const r4 = run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${agentsDir}`]);
  eq(r4.code, 3, r4.out); assert(!fs.existsSync(path.join(agentsDir, 'acme-x-implementer.md')), 'leaky agent published');
  fs.unlinkSync(path.join(ws, 'agents', 'x-implementer.md'));

  put(path.join(ws, 'agents', 'reviewer.md'), agent('wrong-name', 'x'));
  eq(run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${agentsDir}`]).code, 3);
  fs.unlinkSync(path.join(ws, 'agents', 'reviewer.md'));

  const fresh = path.join(root, 'agents-dry');
  eq(run(['publish', `--workspace-dir=${ws}`, `--agents-dir=${fresh}`, '--dry-run']).code, 0);
  assert(!fs.existsSync(fresh), '--dry-run wrote files');
  eq(run(['publish', `--agents-dir=${agentsDir}`]).code, 2);
});

// ── sync-memory.js gate ──────────────────────────────────────────────
const SYNC = path.join(__dirname, 'sync-memory.js');
function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function memoryRepo(root) {
  const ws = path.join(root, 'acme');
  put(path.join(ws, 'config.json'), '{"workspace":{"slug":"acme"}}');
  git(ws, 'init', '-q');
  git(ws, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  for (const [k, v] of [['user.name', 'test'], ['user.email', 'test@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(ws, 'config', k, v);
  return ws;
}
const sync = (ws, ...extra) => spawnSync(process.execPath, [SYNC, ws, '--message', 'test', ...extra], { encoding: 'utf8' });

test('sync-memory: tokenizes agents/, holds back a leftover machine path, commits the rest', () => {
  const ws = memoryRepo(dir('sync'));
  const wsAbs = path.resolve(ws).replace(/\\/g, '/');
  const token = 'ghp_' + 'a'.repeat(36);
  const f = put(path.join(ws, 'agents', 'assessor.md'), agent('acme-assessor', `Read \`${wsAbs}/context/platform.md\`.\nToken ${token}`));
  const leaky = agent('acme-x-implementer', `cd C:/repos/x/src\nToken ${token}`);
  const g = put(path.join(ws, 'agents', 'x-implementer.md'), leaky);
  put(path.join(ws, 'agents', 'product-owner.md'), agent('acme-product-owner', 'Plain.'));
  put(path.join(ws, 'context', 'platform.md'), '# platform\n');
  const r = sync(ws, '--no-push');
  eq(r.status, 0, r.stdout + r.stderr);
  assert(/WARN agents\/x-implementer\.md:\d+: machine-path/.test(r.stderr) && /not synced: agents\/x-implementer\.md/.test(r.stderr), r.stderr);
  const synced = fs.readFileSync(f, 'utf8');
  assert(synced.includes('`{workspace_root}/acme/context/platform.md`'), 'agent not tokenized');
  assert(!synced.includes(token) && synced.includes('[REDACTED-'), 'synced agent not redacted: ' + synced);
  eq(fs.readFileSync(g, 'utf8'), leaky, 'held-back file was rewritten');
  assert(!/agents\/(?:assessor|product-owner)\.md:\d+/.test(r.stderr), 'clean agents warned: ' + r.stderr);
  const wholeDirs = ['context', 'history', 'testcases'].filter(d => fs.existsSync(path.join(ws, d))).length;
  eq((r.stdout.match(/ redacted 0 /g) || []).length, wholeDirs, 'per-file runs print empty summaries: ' + r.stdout);
  const tracked = git(ws, 'ls-files');
  assert(tracked.includes('agents/assessor.md') && tracked.includes('context/platform.md'), tracked);
  assert(!tracked.includes('agents/x-implementer.md'), 'held-back file was committed');
});

test('sync-memory: a held-back change survives the rebase onto the remote and is not pushed', () => {
  const root = dir('sync-remote');
  const remote = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', remote);
  const ws = memoryRepo(root);
  git(ws, 'remote', 'add', 'origin', remote);
  const a = put(path.join(ws, 'agents', 'assessor.md'), agent('acme-assessor', 'Read `{workspace_root}/acme/context/platform.md`.'));
  put(path.join(ws, 'context', 'platform.md'), '# platform\n');
  const r1 = sync(ws);
  eq(r1.status, 0, r1.stdout + r1.stderr);
  const leaky = agent('acme-assessor', 'cd C:/repos/x/src');
  fs.writeFileSync(a, leaky);
  put(path.join(ws, 'context', 'platform.md'), '# platform v2\n');
  const r2 = sync(ws);
  eq(r2.status, 0, r2.stdout + r2.stderr);
  assert(/pushed main/.test(r2.stdout), r2.stdout + r2.stderr);
  eq(fs.readFileSync(a, 'utf8'), leaky, 'held-back change lost');
  eq(git(ws, 'stash', 'list').trim(), '', 'stash left behind');
  eq(git(remote, 'show', 'main:context/platform.md'), '# platform v2\n');
  assert(git(remote, 'show', 'main:agents/assessor.md').includes('{workspace_root}'), 'held-back change was pushed');
});

test('sync-memory: commits a file with a backslash path, with a warning that publish refuses it', () => {
  const ws = memoryRepo(dir('sync-warn'));
  put(path.join(ws, 'agents', 'troubleshooter.md'), agent('acme-troubleshooter', 'node "{plugin_dir}\\scripts\\extract-block.js" x'));
  const r = sync(ws, '--no-push');
  eq(r.status, 0, r.stdout + r.stderr);
  assert(/WARN agents\/troubleshooter\.md:\d+: backslash-path: .*publish refuses this file/.test(r.stderr), r.stderr);
  assert(git(ws, 'ls-files').includes('agents/troubleshooter.md'), 'file not committed');
});

test('sync-memory pull: fast-forwards around a held-back agent, refuses when the pull touches it', () => {
  const root = dir('pull-heldback');
  const remote = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', remote);
  const ws = memoryRepo(root);
  git(ws, 'remote', 'add', 'origin', remote);
  const a = put(path.join(ws, 'agents', 'assessor.md'), agent('acme-assessor', 'Read `{workspace_root}/acme/context/platform.md`.'));
  put(path.join(ws, 'context', 'platform.md'), '# v1\n');
  eq(sync(ws).status, 0);
  const mate = path.join(root, 'mate');
  git(root, 'clone', '-q', '-c', 'core.autocrlf=false', '-b', 'main', remote, mate);
  for (const [k, v] of [['user.name', 'mate'], ['user.email', 'mate@example.invalid'], ['commit.gpgsign', 'false']]) git(mate, 'config', k, v);
  const push = (file, text, msg) => { fs.writeFileSync(path.join(mate, file), text); git(mate, 'commit', '-q', '-am', msg); git(mate, 'push', '-q', 'origin', 'HEAD:main'); };
  push('context/platform.md', '# v2\n', 'v2');
  const leaky = agent('acme-assessor', 'cd C:/repos/x/src');
  fs.writeFileSync(a, leaky);
  assert(/not synced: agents\/assessor\.md/.test(sync(ws).stderr), 'agent not held back');
  const pull = () => spawnSync(process.execPath, [SYNC, 'pull', ws], { encoding: 'utf8' });
  const p1 = pull();
  eq(p1.status, 0, p1.stderr);
  assert(/pulled latest workspace memory .*left as is: agents\/assessor\.md/.test(p1.stdout), p1.stdout + p1.stderr);
  eq(fs.readFileSync(path.join(ws, 'context', 'platform.md'), 'utf8'), '# v2\n');
  eq(fs.readFileSync(a, 'utf8'), leaky, 'held-back change lost');
  push('agents/assessor.md', agent('acme-assessor', 'Teammate edit.'), 'agent');
  const p2 = pull();
  eq(p2.status, 0, p2.stderr);
  assert(/cannot pull past the held-back agents\/assessor\.md/.test(p2.stderr), p2.stdout + p2.stderr);
  eq(fs.readFileSync(a, 'utf8'), leaky, 'held-back change overwritten');
});

// ── shipped templates ────────────────────────────────────────────────
for (const f of fs.readdirSync(TEMPLATES).filter((x) => x.endsWith('.md.template'))) {
  test(`template ${f}: no machine path, declares runtime paths`, () => {
    const t = fs.readFileSync(path.join(TEMPLATES, f), 'utf8');
    const bad = wa.scanText(t).filter((x) => x.kind !== 'unfilled-placeholder');
    eq(bad.map((x) => `${x.line}:${x.kind}`).join(','), '');
    assert(t.includes('## Runtime paths'), 'no "## Runtime paths" section');
  });
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
