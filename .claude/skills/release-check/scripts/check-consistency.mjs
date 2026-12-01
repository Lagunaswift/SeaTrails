#!/usr/bin/env node
// Copyright 2026 LagunaForge
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// =============================================================================
// check-consistency.mjs — cross-file drift check for the seatrial repo
// -----------------------------------------------------------------------------
// The suite's registration data lives in several files that must agree: the
// harness's enums, the finding schema, the lens registry, the orchestrator's
// docs, and the README's counts. This script mechanically cross-references
// them, in the same spirit as the audit harness: agreement is checked, not
// claimed. Run from the repo root.
//
//   node .claude/skills/release-check/scripts/check-consistency.mjs
//
// Exit codes: 0 = consistent (warnings allowed), 1 = drift found, 2 = a parse
// anchor disappeared (a file changed shape; fix the anchor or this script).
//
// Pure Node, zero dependencies. If a check here false-positives, fix the drift
// or extend the allowlists below with a comment saying why — never delete the
// check.
// =============================================================================

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import nodeModule from 'node:module';
import process from 'node:process';

const ROOT = process.cwd();
const SKILLS = join(ROOT, 'skills');
const PA = join(SKILLS, 'production-audit');

const failures = [];
const warnings = [];
const fail = (m) => failures.push(m);
const warn = (m) => warnings.push(m);
const anchorFail = (m) => { console.error(`ANCHOR LOST: ${m}`); process.exit(2); };

// Documented name-mismatch exceptions ({dir: frontmatterName}). Empty since
// 2026-07-02 (seo frontmatter aligned; UX-UI dir renamed to ux-ui-patterns).
// A new entry needs a comment saying why the mismatch is deliberate.
const NAME_MISMATCH_ALLOWLIST = {};
// The two synthesis lenses (used to derive the atomic count).
const SYNTHESIS = new Set(['soc2-compliance', 'adversary-emulation']);

const read = (p) => {
  if (!existsSync(p)) anchorFail(`expected file missing: ${p}`);
  return readFileSync(p, 'utf8');
};

// ---- ground truth 1: the directories on disk --------------------------------
const skillDirs = readdirSync(SKILLS).filter((d) => statSync(join(SKILLS, d)).isDirectory()).sort();

// ---- ground truth 2: the harness's registration constants -------------------
const harnessSrc = read(join(PA, 'scripts', 'audit-check.mjs'));
function parseSet(name) {
  const m = harnessSrc.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  if (!m) anchorFail(`const ${name} = new Set([...]) in audit-check.mjs`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
function parseMap(name) {
  const m = harnessSrc.match(new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`));
  if (!m) anchorFail(`const ${name} = {...} in audit-check.mjs`);
  const out = {};
  for (const line of m[1].matchAll(/'([^']+)':\s*\[([^\]]*)\]/g)) {
    out[line[1]] = [...line[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  }
  return out;
}
const harnessLenses = parseSet('LENSES').sort();
const harnessCategories = parseSet('CATEGORIES').sort();
const harnessLensCategories = parseMap('LENS_CATEGORIES');
const harnessLensPrefixes = parseMap('LENS_PREFIXES');

// ---- 1. every harness lens is a directory; maps cover exactly the lens set --
for (const lens of harnessLenses) {
  if (!skillDirs.includes(lens)) fail(`harness LENSES has "${lens}" but skills/${lens}/ does not exist`);
}
for (const [mapName, map] of [['LENS_CATEGORIES', harnessLensCategories], ['LENS_PREFIXES', harnessLensPrefixes]]) {
  const keys = Object.keys(map).sort();
  if (keys.join() !== harnessLenses.join()) {
    fail(`${mapName} keys differ from LENSES: only-in-map=[${keys.filter((k) => !harnessLenses.includes(k))}] only-in-LENSES=[${harnessLenses.filter((k) => !keys.includes(k))}]`);
  }
  for (const [lens, vals] of Object.entries(map)) {
    if (!vals.length) fail(`${mapName}["${lens}"] is empty`);
    if (mapName === 'LENS_CATEGORIES') {
      for (const c of vals) if (!harnessCategories.includes(c)) fail(`${mapName}["${lens}"] uses unknown category "${c}"`);
    }
  }
}

// ---- 2. finding-schema.md enums and prefix table match the harness ----------
const schemaSrc = read(join(PA, 'references', 'finding-schema.md'));
function parseEnumLine(label) {
  const m = schemaSrc.match(new RegExp(`\\*\\*\`${label}\`\\*\\*[^\\n]*`));
  if (!m) anchorFail(`**\`${label}\`** enum line in finding-schema.md`);
  return [...m[0].matchAll(/\`([a-z0-9-]+)\`/g)].map((x) => x[1]).filter((v) => v !== label).sort();
}
const schemaLenses = parseEnumLine('lens');
const schemaCategories = parseEnumLine('category');
if (schemaLenses.join() !== harnessLenses.join()) {
  fail(`finding-schema lens enum != harness LENSES: schema-only=[${schemaLenses.filter((l) => !harnessLenses.includes(l))}] harness-only=[${harnessLenses.filter((l) => !schemaLenses.includes(l))}]`);
}
if (schemaCategories.join() !== harnessCategories.join()) {
  fail(`finding-schema category enum != harness CATEGORIES: schema-only=[${schemaCategories.filter((c) => !harnessCategories.includes(c))}] harness-only=[${harnessCategories.filter((c) => !schemaCategories.includes(c))}]`);
}
// Prefix table rows: | lens-name | `P1` (…), `P2` |
const prefixRows = [...schemaSrc.matchAll(/^\| ([a-z0-9-]+) \| (.+) \|$/gm)]
  .filter((m) => harnessLenses.includes(m[1]));
if (!prefixRows.length) anchorFail('ID prefix table rows in finding-schema.md');
const schemaPrefixMap = {};
for (const row of prefixRows) schemaPrefixMap[row[1]] = [...row[2].matchAll(/\`([A-Z][A-Z0-9]{1,5})\`/g)].map((x) => x[1]);
for (const lens of harnessLenses) {
  const a = (schemaPrefixMap[lens] || []).slice().sort().join();
  const b = (harnessLensPrefixes[lens] || []).slice().sort().join();
  if (!schemaPrefixMap[lens]) fail(`finding-schema prefix table has no row for lens "${lens}"`);
  else if (a !== b) fail(`prefixes for "${lens}" differ: schema=[${a}] harness=[${b}]`);
}

// ---- 3. lens-registry.md has an entry per lens, and vice versa --------------
const registrySrc = read(join(PA, 'references', 'lens-registry.md'));
const registryLenses = [...registrySrc.matchAll(/^## Lens \d+: ([a-z0-9-]+)/gm)].map((m) => m[1]).sort();
if (!registryLenses.length) anchorFail('"## Lens N: <name>" headings in lens-registry.md');
if (registryLenses.join() !== harnessLenses.join()) {
  fail(`lens-registry entries != harness LENSES: registry-only=[${registryLenses.filter((l) => !harnessLenses.includes(l))}] harness-only=[${harnessLenses.filter((l) => !registryLenses.includes(l))}]`);
}
// Every .claude/skills/<name>/SKILL.md path the registry cites must exist under skills/.
for (const m of registrySrc.matchAll(/\.claude\/skills\/([A-Za-z0-9-]+)\/SKILL\.md/g)) {
  if (!skillDirs.includes(m[1])) fail(`lens-registry cites .claude/skills/${m[1]}/SKILL.md but skills/${m[1]}/ does not exist`);
}

// All lenses must also be named in the orchestrator and applicability map.
for (const doc of ['SKILL.md', 'references/scope-and-lens-selection.md']) {
  const text = read(join(PA, doc));
  for (const lens of harnessLenses) {
    if (!text.includes('`' + lens + '`')) fail(`${doc} omits registered lens "${lens}"`);
  }
}

// ---- 4. README counts and tables --------------------------------------------
const readmeSrc = read(join(ROOT, 'README.md'));
const totals = readmeSrc.match(/(\d+) skills total \((\d+) lenses \+ (\d+) orchestrator \+ (\d+) craft\)/);
if (!totals) anchorFail('"N skills total (L lenses + 1 orchestrator + C craft)" line in README.md');
const [, rTotal, rLenses, rOrch, rCraft] = totals.map(Number);
if (rTotal !== skillDirs.length) fail(`README says ${rTotal} skills total; skills/ has ${skillDirs.length} directories`);
if (rLenses !== harnessLenses.length) fail(`README says ${rLenses} lenses; harness registers ${harnessLenses.length}`);
if (rLenses + rOrch + rCraft !== rTotal) fail(`README arithmetic broken: ${rLenses}+${rOrch}+${rCraft} != ${rTotal}`);
const craftActual = skillDirs.filter((d) => !harnessLenses.includes(d) && d !== 'production-audit');
if (rCraft !== craftActual.length) fail(`README says ${rCraft} craft skills; disk has ${craftActual.length} (${craftActual.join(', ')})`);
// README lens table rows must be exactly the lens set. Craft-skill rows (if a
// craft table is ever added to the README) are excluded by name.
const readmeLensRows = [...readmeSrc.matchAll(/^\| ([a-z0-9-]+) \| .+ \|$/gm)]
  .map((m) => m[1]).filter((n) => !craftActual.includes(n)).sort();
if (readmeLensRows.join() !== harnessLenses.join()) {
  fail(`README lens table != harness LENSES: table-only=[${readmeLensRows.filter((l) => !harnessLenses.includes(l))}] missing=[${harnessLenses.filter((l) => !readmeLensRows.includes(l))}]`);
}
// README's adversarial-case count vs the actual suite.
const readmeCases = readmeSrc.match(/(\d+) adversarial test cases/);
const testsSrc = read(join(PA, 'scripts', 'run-tests.mjs'));
const actualCases = [...testsSrc.matchAll(/^\s*expect: '(?:pass|fail)'/gm)].length;
if (readmeCases && Number(readmeCases[1]) !== actualCases) {
  fail(`README says ${readmeCases[1]} adversarial test cases; run-tests.mjs defines ${actualCases}`);
}

// ---- 5. ARCHITECTURE.md counts ----------------------------------------------
const archSrc = read(join(PA, 'ARCHITECTURE.md'));
const archAll = archSrc.match(/all (\d+) skills/);
if (!archAll) anchorFail('"all N skills" phrase in ARCHITECTURE.md');
if (Number(archAll[1]) !== skillDirs.length) fail(`ARCHITECTURE.md says "all ${archAll[1]} skills"; skills/ has ${skillDirs.length}`);
const archLensCount = archSrc.match(/## The lenses \((\d+)\)/);
if (!archLensCount) anchorFail('"## The lenses (N)" heading in ARCHITECTURE.md');
if (Number(archLensCount[1]) !== harnessLenses.length) fail(`ARCHITECTURE.md lens heading says ${archLensCount[1]}; harness registers ${harnessLenses.length}`);

// ---- 6. running-the-lenses.md atomic count -----------------------------------
const runSrc = read(join(PA, 'references', 'running-the-lenses.md'));
const atomic = runSrc.match(/the (\d+) atomic lenses/);
if (atomic) {
  const expected = harnessLenses.filter((l) => !SYNTHESIS.has(l)).length;
  if (Number(atomic[1]) !== expected) fail(`running-the-lenses.md says "${atomic[1]} atomic lenses"; harness set implies ${expected} (${harnessLenses.length} minus the ${SYNTHESIS.size} synthesis lenses)`);
} else warn('running-the-lenses.md no longer states an atomic-lens count (anchor gone; update this script if intentional)');

// ---- 7. every skill has frontmatter of exactly two keys; name matches directory ----
// The product's skills and the repository's maintenance skills under .claude/skills/.
// A skill's frontmatter is exactly `name` and `description` (CLAUDE.md, "House
// style"). Claude Code reads more keys than these, and some change what a skill may
// do once loaded (`hooks`, `allowed-tools`), so a third key fails, however it is
// spelt. A top-level key is a line that starts in the first column; an indented or
// blank line belongs to the key above it, so a description folded over several lines
// is still one key. The worker definitions in agents/ are not skills: section 16
// holds them to three keys.
const SKILL_KEYS = ['name', 'description'];
const MAINTENANCE = join(ROOT, '.claude', 'skills');
const maintenanceDirs = existsSync(MAINTENANCE) ? readdirSync(MAINTENANCE).filter((d) => statSync(join(MAINTENANCE, d)).isDirectory()).sort() : [];
for (const [base, prefix, dirs] of [[SKILLS, 'skills', skillDirs], [MAINTENANCE, '.claude/skills', maintenanceDirs]]) for (const dir of dirs) {
  const rel = `${prefix}/${dir}/SKILL.md`;
  const p = join(base, dir, 'SKILL.md');
  if (!existsSync(p)) { fail(`${prefix}/${dir}/ has no SKILL.md`); continue; }
  const head = readFileSync(p, 'utf8').slice(0, 2000);
  const fm = head.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) { fail(`${rel} has no frontmatter block`); continue; }
  const name = fm[1].match(/^name:\s*(\S+)/m);
  const desc = fm[1].match(/^description:\s*\S/m);
  if (!name) fail(`${rel} frontmatter has no name`);
  if (!desc) fail(`${rel} frontmatter has no description`);
  if (name && name[1] !== dir) {
    if (prefix === 'skills' && NAME_MISMATCH_ALLOWLIST[dir] === name[1]) warn(`known name mismatch: skills/${dir}/ has name "${name[1]}" (documented trap; see CLAUDE.md)`);
    else fail(`${rel} name "${name[1]}" != directory "${dir}" (and not allowlisted)`);
  }
  const keys = [];
  fm[1].split('\n').forEach((text, i) => {
    if (!text.trim() || /^[ \t]/.test(text)) return;
    const kv = text.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]|$)/);
    if (!kv) fail(`${rel} frontmatter line ${i + 2} is not a "key: value" pair, an indented continuation or a blank line (${JSON.stringify(text)}): the check cannot tell which key it belongs to`);
    else if (keys.includes(kv[1])) fail(`${rel} frontmatter repeats the key "${kv[1]}": which value the host keeps is not this check's to guess`);
    else keys.push(kv[1]);
  });
  for (const key of keys) {
    if (!SKILL_KEYS.includes(key)) fail(`${rel} frontmatter has the key "${key}": a skill's frontmatter is exactly name and description (CLAUDE.md, "House style"), and a key such as hooks or allowed-tools changes what the skill may do once loaded`);
  }
}

// ---- 8. no dead local or skill-qualified reference paths in audit docs ------
const paDocs = [join(PA, 'SKILL.md'), join(PA, 'ARCHITECTURE.md'), join(PA, 'scripts', 'audit-check.mjs'),
  ...readdirSync(join(PA, 'references')).map((f) => join(PA, 'references', f))];
for (const doc of paDocs) {
  const src = readFileSync(doc, 'utf8');
  for (const m of src.matchAll(/(?:([a-z0-9-]+)\/)?references\/([a-z0-9-]+\.md)/g)) {
    // A qualified path belongs to that skill; a bare references/ path belongs
    // to the orchestrator. Do not silently ignore either form.
    const owner = m[1] || 'production-audit';
    if (!existsSync(join(SKILLS, owner, 'references', m[2]))) {
      fail(`${doc.replace(ROOT + '/', '')} references ${owner}/references/${m[2]} which does not exist`);
    }
  }
}

// ---- 9. "Skills this leans on" style cross-references resolve ---------------
// In each lens/craft SKILL.md, hyphenated backtick tokens inside the
// relationship sections must be real skills (or aliases/categories).
const KNOWN_TOKENS = new Set([
  ...skillDirs, ...Object.values(NAME_MISMATCH_ALLOWLIST), ...harnessCategories,
  'production-audit', // orchestrator, always legal
]);
const SECTION_RE = /^## (Skills this leans on|Relationship to other skills|Overlapping skills)\b[\s\S]*?(?=^## |\n*$(?![\s\S]))/gm;
for (const dir of skillDirs) {
  const p = join(SKILLS, dir, 'SKILL.md');
  if (!existsSync(p)) continue;
  const src = readFileSync(p, 'utf8');
  for (const section of src.matchAll(SECTION_RE)) {
    for (const tok of section[0].matchAll(/\`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\`/g)) {
      if (!KNOWN_TOKENS.has(tok[1])) fail(`skills/${dir}/SKILL.md relationship section references \`${tok[1]}\` — not a skill, alias, or category in this repo`);
    }
  }
}

// ---- 10. every lens's What-to-produce contract matches the harness maps -------
// Each lens SKILL.md carries a "## What to produce" section (bare for the
// audit-native lenses, "…under a production-audit" for the prose specialists)
// declaring its prefix and primary category. Both must agree with
// LENS_PREFIXES / LENS_CATEGORIES, or the inline contract misleads subagents.
for (const lens of harnessLenses) {
  const p = join(SKILLS, lens, 'SKILL.md');
  if (!existsSync(p)) continue; // missing SKILL.md already failed above
  const src = readFileSync(p, 'utf8');
  const sec = src.match(/^## What to produce[^\n]*\n[\s\S]*?(?=^## |$(?![\s\S]))/m);
  if (!sec) { fail(`skills/${lens}/SKILL.md has no "## What to produce" section — the lens does not state its output contract`); continue; }
  const text = sec[0];
  const prefixDecl = text.match(/prefix(?:es)?\s+((?:`[A-Z][A-Z0-9]{1,5}`\s*[\/,]?\s*)+)/i);
  if (!prefixDecl) fail(`skills/${lens}/SKILL.md "What to produce" does not declare a prefix (phrase: prefix \`X\`)`);
  else {
    const declared = [...prefixDecl[1].matchAll(/`([A-Z][A-Z0-9]{1,5})`/g)].map((m) => m[1]).sort();
    const expected = (harnessLensPrefixes[lens] || []).slice().sort();
    if (declared.join() !== expected.join()) fail(`skills/${lens}/SKILL.md declares prefix(es) [${declared}] but the harness registers [${expected}]`);
  }
  const catDecl = text.match(/category\s[^`\n]{0,40}`([a-z0-9-]+)`/i);
  if (!catDecl) fail(`skills/${lens}/SKILL.md "What to produce" does not declare a category (phrase: category \`x\`)`);
  else {
    const primary = (harnessLensCategories[lens] || [])[0];
    if (catDecl[1] !== primary) fail(`skills/${lens}/SKILL.md declares category \`${catDecl[1]}\` but the harness's primary category for ${lens} is \`${primary}\``);
  }
}

// ---- 11. no product or tracked-doc file is gitignored -------------------------
// The protective ignores (*report*.md etc.) exist for real audit output; a
// repo file caught by them ships silently untracked. Found live twice:
// references/report-format.md, then docs/decisions/0013-report-*.md, both
// matched *report*.md and needed negations. Sweep every tree that is meant
// to be tracked. (docs/ at large is deliberately ignorable — private notes —
// so only the negated sets are swept.)
import { spawnSync } from 'node:child_process';
const trackedTrees = [SKILLS, join(ROOT, 'agents'), join(ROOT, 'docs', 'decisions'), join(ROOT, '.claude', 'skills'), join(ROOT, '.github')];
const trackedFiles = [join(ROOT, 'docs', 'HANDOVER.md'), join(ROOT, 'docs', 'OPERATORS-GUIDE.md'), join(ROOT, 'CLAUDE.md'), join(ROOT, 'README.md')];
// Build artifacts are legitimately ignored — the sweep is for source files.
const SWEEP_SKIP = new Set(['__pycache__', 'node_modules', '.DS_Store']);
const sweep = [];
for (const t of trackedTrees) (function walk(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir)) {
    if (SWEEP_SKIP.has(e) || e.endsWith('.pyc')) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else sweep.push(p.replace(ROOT + '/', ''));
  }
})(t);
for (const f of trackedFiles) if (existsSync(f)) sweep.push(f.replace(ROOT + '/', ''));
const ci = spawnSync('git', ['check-ignore', '--stdin'], { cwd: ROOT, input: sweep.join('\n'), encoding: 'utf8' });
if (ci.error) warn('git not available; skipped the gitignore sweep');
else for (const ignored of ci.stdout.split('\n').filter(Boolean)) {
  fail(`${ignored} is caught by .gitignore — a repo file that would ship untracked; add a negation`);
}

// ---- 12. the vendored ui-ux-pro-max toolkit still runs ------------------------
// Stdlib-only Python driving BM25 search over the CSVs. A broken CSV, a bad
// import, or a Python regression should fail the release check, not a design
// session. Skipped with a warning when python3 is absent. Intake decisions:
// skills/ui-ux-pro-max/INTAKE.md.
const uipmCli = join(SKILLS, 'ui-ux-pro-max', 'scripts', 'search.py');
if (existsSync(uipmCli)) {
  // -B: no __pycache__ bytecode dropped into the skills tree by this check.
  const py = spawnSync('python3', ['-B', uipmCli, 'saas dashboard', '--design-system'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  if (py.error) warn('python3 not available; skipped the ui-ux-pro-max smoke test');
  else if (py.status !== 0) fail(`ui-ux-pro-max smoke test failed (exit ${py.status}): ${String(py.stderr || '').split('\n').filter(Boolean)[0] || 'no stderr'}`);
  else if (!/DESIGN SYSTEM/i.test(py.stdout || '')) fail('ui-ux-pro-max smoke test exited 0 but produced no design-system output');
}

// ---- 13. every suite is a CI step ---------------------------------------------
// "Weakening the harness flips a test" binds only for the suites CI runs. A
// suite is run-tests.mjs or any test-*.mjs in the orchestrator's scripts/; each
// must appear in tests.yml as its own `run: node <path>` step.
const suiteFiles = readdirSync(join(PA, 'scripts')).filter((f) => f === 'run-tests.mjs' || /^test-.+\.mjs$/.test(f)).sort();
if (!suiteFiles.includes('run-tests.mjs')) anchorFail('run-tests.mjs in skills/production-audit/scripts/');
const workflowSrc = read(join(ROOT, '.github', 'workflows', 'tests.yml'));
const ciSteps = new Set([...workflowSrc.matchAll(/^\s*run:\s*node\s+(\S+)\s*$/gm)].map((m) => m[1]));
if (!ciSteps.size) anchorFail('"run: node <script>" steps in .github/workflows/tests.yml');
for (const f of suiteFiles) {
  const p = `skills/production-audit/scripts/${f}`;
  if (!ciSteps.has(p)) fail(`${p} is a suite that .github/workflows/tests.yml does not run — add a "run: node ${p}" step`);
}

// ---- 14. the mutation check runs in CI, and its record and the README agree ----
// mutate-gate.mjs is what tests "weakening the harness flips a test". It is not
// a suite by name, so section 13 does not see it. Its --list mode runs nothing:
// it finds the mutants in the two gate files and checks that every entry in
// mutation-survivors.json still names one. The README's figures are the mutant
// count, its split into the two units, the record's length and the difference;
// the sweep in CI is what shows the record is the survivor list.
const sweepTool = 'skills/production-audit/scripts/mutate-gate.mjs';
if (!existsSync(join(ROOT, sweepTool))) anchorFail(sweepTool);
if (!ciSteps.has(sweepTool)) fail(`${sweepTool} is the mutation check and .github/workflows/tests.yml does not run it — add a "run: node ${sweepTool}" step`);
const listed = spawnSync(process.execPath, [join(ROOT, sweepTool), '--list'], { cwd: ROOT, encoding: 'utf8' });
const mutantCount = Number((String(listed.stdout).match(/^(\d+) mutants \(/m) || [])[1]);
const orphaned = String(listed.stdout).split('\n').filter((x) => x.includes('RECORD WITHOUT A MUTANT'));
for (const l of orphaned) fail(`mutation-survivors.json: ${l.trim()} — the recorded line changed or is gone`);
if (!orphaned.length && (listed.status !== 0 || !mutantCount)) {
  fail(`mutate-gate.mjs --list could not read the gate files or the survivor record: ${String(listed.stderr).split('\n')[0] || `exit ${listed.status}`}`);
}
if (listed.status === 0 && mutantCount) {
  const recorded = JSON.parse(read(join(PA, 'scripts', 'mutation-survivors.json'))).survivors.length;
  const removals = readmeSrc.match(/makes (\d+) single removals/);
  const flips = readmeSrc.match(/(\d+) flip a test and (\d+) flip nothing/);
  if (!removals || !flips) anchorFail('"makes N single removals … K flip a test and S flip nothing" in README.md');
  if (Number(removals[1]) !== mutantCount) fail(`README says ${removals[1]} single removals; mutate-gate.mjs finds ${mutantCount} mutants`);
  const perFile = [...(String(listed.stdout).match(/^\d+ mutants \((.*)\)$/m) || ['', ''])[1].matchAll(/(\d+) functions, (\d+) sites/g)];
  const functionCount = perFile.reduce((n, m) => n + Number(m[1]), 0), siteCount = perFile.reduce((n, m) => n + Number(m[2]), 0);
  const units = readmeSrc.match(/\((\d+)\s+whole\s+check\s+functions,\s+(\d+)\s+failure\s+sites\)/);
  if (!units || functionCount + siteCount !== mutantCount) anchorFail('"(N whole check functions, M failure sites)" in README.md, or the per-file counts in mutate-gate.mjs --list');
  if (Number(units[1]) !== functionCount || Number(units[2]) !== siteCount) fail(`README says ${units[1]} whole check functions and ${units[2]} failure sites; mutate-gate.mjs finds ${functionCount} and ${siteCount}`);
  if (Number(flips[2]) !== recorded) fail(`README says ${flips[2]} removals flip nothing; mutation-survivors.json records ${recorded}`);
  if (Number(flips[1]) !== mutantCount - recorded) fail(`README says ${flips[1]} removals flip a test; mutants minus recorded survivors is ${mutantCount - recorded}`);
}

// ---- 15. the diff check judges pull requests, and is fed safely -----------------
// check-diff.mjs runs the base branch's suites against a pull request's scripts
// and holds three rules about the diff. It binds only if tests.yml runs it with
// the history it needs and the two values it reads, and the pull request body
// must reach it through env: interpolated into a command line, that text runs.
// test-diff.mjs is its self-test and sits outside section 13's directory. This
// file is read from the head too, so the section catches a step lost by
// accident, not one removed on purpose (check-diff.mjs states that limit).
const diffTool = '.claude/skills/release-check/scripts/check-diff.mjs';
const diffTest = '.claude/skills/release-check/scripts/test-diff.mjs';
if (!existsSync(join(ROOT, diffTool))) anchorFail(diffTool);
if (!existsSync(join(ROOT, diffTest))) fail(`${diffTool} has no self-test: ${diffTest} is missing`);
else if (!ciSteps.has(diffTest)) fail(`${diffTest} is the diff check's self-test and .github/workflows/tests.yml does not run it — add a "run: node ${diffTest}" step`);
const wfLines = workflowSrc.split('\n');
const jobsAt = wfLines.findIndex((l) => /^jobs:\s*$/.test(l));
if (jobsAt < 0) anchorFail('"jobs:" in .github/workflows/tests.yml');
const jobs = [];
for (const l of wfLines.slice(jobsAt + 1)) {
  if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(l)) jobs.push([]);
  if (jobs.length) jobs[jobs.length - 1].push(l);
}
const diffJob = jobs.map((j) => j.join('\n')).find((j) => new RegExp(`^\\s*run:\\s*node\\s+${diffTool.replace(/[.]/g, '\\.')}\\s*$`, 'm').test(j));
if (!diffJob) fail(`${diffTool} judges a pull request by the base branch's cases and .github/workflows/tests.yml does not run it — add a "run: node ${diffTool}" step`);
else {
  if (!/^\s*fetch-depth:\s*0\s*$/m.test(diffJob)) fail(`the job that runs ${diffTool} checks out without "fetch-depth: 0": the base commit will be missing and the script will exit 2`);
  for (const [name, value] of [['SEATRIAL_DIFF_BASE', 'github.event.pull_request.base.sha'], ['SEATRIAL_PR_BODY', 'github.event.pull_request.body']]) {
    if (!diffJob.split('\n').some((l) => l.trim() === `${name}: \${{ ${value} }}`)) fail(`the job that runs ${diffTool} does not set "${name}: \${{ ${value} }}" in env: the script would find nothing to compare, or no declarations`);
  }
}
if (!/^\s{2}pull_request:\s*$/m.test(workflowSrc)) fail('.github/workflows/tests.yml no longer runs on pull_request: the diff check has nothing to judge');
if (/^\s*pull_request_target\b/m.test(workflowSrc)) fail('.github/workflows/tests.yml uses pull_request_target: it runs with write access on code from a fork');
for (let i = 0; i < wfLines.length; i++) {
  const m = wfLines[i].match(/^(\s*(?:-\s+)?)run:\s*(.*)$/);
  if (!m) continue;
  const block = [m[2]];
  if (/^[|>][+-]?\d*\s*$/.test(m[2])) {
    for (let j = i + 1; j < wfLines.length && (!wfLines[j].trim() || wfLines[j].match(/^\s*/)[0].length > m[1].length); j++) block.push(wfLines[j]);
  }
  if (block.some((l) => l.includes('${{'))) fail(`.github/workflows/tests.yml line ${i + 1}: a run command interpolates a \${{ }} expression — pass the value through env, where it cannot become shell syntax`);
}

// ---- 16. worker definitions: read tools only, spawned by name, installed --------
// agents/ holds the subagent definitions the orchestrator spawns for lens and
// verifier work. The install copies the directory whole into a target
// repository's .claude/agents/, and Claude Code loads every .md file it finds
// there. Report mode rests on these files, and three facts from the subagents
// page (https://code.claude.com/docs/en/sub-agents, read 2026-12-01) decide the
// rules: a definition with no `tools` key inherits every tool the session has;
// a key the host does not recognise is ignored without an error; `memory`
// switches Write and Edit on. So a definition's frontmatter is exactly three
// keys, one line each; `tools` names read tools only; and the description is
// one double-quoted string, as a skill's is. The two-key rule for skills does
// not apply to these files. The host does not require the name to equal the
// file name; this repository does, so a reader finds the definition the
// orchestrator's text names.
// This section reads files. It cannot show that a host honours them, or that an
// operator did not spawn some other worker.
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
const AGENT_KEYS = ['name', 'description', 'tools'];
// Each worker, the stage of the orchestrator's SKILL.md that must spawn it by
// name, and the reference that scripts its prompt. A new definition is
// registered here or it fails.
const WORKERS = {
  'seatrial-lens': { stage: 'Stage 2', reference: 'running-the-lenses.md' },
  'seatrial-verifier': { stage: 'Stage 4', reference: 'verification-and-severity.md' },
};
const AGENTS = join(ROOT, 'agents');
const agentEntries = existsSync(AGENTS) && statSync(AGENTS).isDirectory() ? readdirSync(AGENTS).sort() : [];
for (const worker of Object.keys(WORKERS)) {
  if (!agentEntries.includes(`${worker}.md`)) fail(`agents/${worker}.md is missing: the orchestrator spawns \`${worker}\` and no definition restricts its tools`);
}
for (const entry of agentEntries) {
  const rel = `agents/${entry}`;
  const worker = entry.replace(/\.md$/, '');
  if (!entry.endsWith('.md') || !statSync(join(AGENTS, entry)).isFile() || !WORKERS[worker]) {
    fail(`${rel} is not a registered worker definition: the install copies agents/ whole into .claude/agents/, so it holds only ${Object.keys(WORKERS).map((w) => `${w}.md`).join(' and ')} (WORKERS in check-consistency.mjs)`);
    continue;
  }
  const fm = readFileSync(join(AGENTS, entry), 'utf8').match(/^---\n([\s\S]*?)\n---\n/);
  if (!fm) { fail(`${rel} has no frontmatter block opening on its first line: Claude Code reads such a file as documentation and loads no definition from it`); continue; }
  const fields = {};
  fm[1].split('\n').forEach((text, i) => {
    const kv = text.match(/^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/);
    if (!kv) { fail(`${rel} frontmatter line ${i + 2} is not a one-line "key: value" pair (${JSON.stringify(text)}): a continuation or a list can carry a tool this check does not read`); return; }
    if (kv[1] in fields) fail(`${rel} frontmatter repeats the key "${kv[1]}": which value the host keeps is not this check's to guess`);
    fields[kv[1]] = kv[2].trim();
  });
  for (const key of Object.keys(fields)) {
    if (!AGENT_KEYS.includes(key)) fail(`${rel} frontmatter has the key "${key}": a worker definition holds exactly ${AGENT_KEYS.join(', ')} (a misspelt key is ignored by the host, and \`memory\` switches Write and Edit on)`);
  }
  if (!('name' in fields)) fail(`${rel} frontmatter has no "name" key`);
  else if (fields.name !== worker) fail(`${rel} name "${fields.name}" != file name "${worker}": the orchestrator spawns by name, and the file must be the one its text points to`);
  if (!fields.description) fail(`${rel} frontmatter has no description: Claude Code skips a definition without one`);
  else if (!/^"[^"\\]+"$/.test(fields.description)) fail(`${rel} description is not one double-quoted string free of inner quotes and backslashes: frontmatter that does not parse as YAML makes Claude Code skip the file, and the worker the orchestrator names would not exist`);
  if (!('tools' in fields)) fail(`${rel} frontmatter has no "tools" key: a definition without one inherits every tool the session has`);
  else if (!fields.tools) fail(`${rel} "tools" is empty: an empty value is not an allowlist`);
  else for (const tool of fields.tools.split(',').map((t) => t.trim())) {
    if (!READ_TOOLS.includes(tool)) fail(`${rel} tools lists "${tool}": a lens or verifier worker holds only ${READ_TOOLS.join(', ')}`);
  }
}
// The orchestrator spawns each worker by name, in the stage that uses it.
const orchestratorSrc = read(join(PA, 'SKILL.md'));
const guidePath = join(ROOT, 'docs', 'OPERATORS-GUIDE.md');
const guideSrc = read(guidePath);
for (const [worker, { stage, reference }] of Object.entries(WORKERS)) {
  const section = orchestratorSrc.match(new RegExp(`^### ${stage}\\b[\\s\\S]*?(?=^###? |$(?![\\s\\S]))`, 'm'));
  if (!section) anchorFail(`"### ${stage}" heading in skills/production-audit/SKILL.md`);
  if (!section[0].includes('`' + worker + '`')) fail(`skills/production-audit/SKILL.md ${stage} does not name \`${worker}\`: the orchestrator would spawn whatever worker the host supplies, with every tool`);
  if (!read(join(PA, 'references', reference)).includes('`' + worker + '`')) fail(`skills/production-audit/references/${reference} does not name \`${worker}\`: the reference that scripts the ${stage} prompt must say which worker receives it`);
  if (!guideSrc.includes('`' + worker + '`')) fail(`docs/OPERATORS-GUIDE.md does not name \`${worker}\``);
}
// A worker name in the product docs that no definition backs is a dead reference.
const workerDocs = [join(PA, 'SKILL.md'), join(PA, 'ARCHITECTURE.md'), guidePath,
  ...readdirSync(join(PA, 'references')).map((f) => join(PA, 'references', f))];
for (const doc of workerDocs) {
  for (const m of readFileSync(doc, 'utf8').matchAll(/`(seatrial-[a-z][a-z-]*)`/g)) {
    if (!WORKERS[m[1]]) fail(`${doc.replace(ROOT + '/', '')} names the worker \`${m[1]}\`, which agents/ does not define`);
  }
}
// Every install step that copies the skills copies the definitions too.
const installDocs = [join(ROOT, 'README.md'), join(ROOT, 'CONTRIBUTING.md'), join(ROOT, 'CLAUDE.md'), join(ROOT, 'docs', 'HANDOVER.md'), ...workerDocs];
const copiesSkills = (l) => /^\s*cp\s.*\.claude\/skills\/?\s*$/.test(l);
const copiesAgents = (l) => /^\s*cp\s+(?:-\S+\s+)*agents\/\.?\s+\S*\.claude\/agents\/?\s*$/.test(l);
if (!guideSrc.split('\n').some(copiesSkills)) anchorFail('the "cp … .claude/skills/" install step in docs/OPERATORS-GUIDE.md');
for (const doc of installDocs) {
  if (!existsSync(doc)) continue;
  const docLines = readFileSync(doc, 'utf8').split('\n');
  if (docLines.some(copiesSkills) && !docLines.some(copiesAgents)) fail(`${doc.replace(ROOT + '/', '')} has an install step that copies skills/ and none that copies agents/ into .claude/agents/: the workers would be spawned without their definitions`);
}
if (!orchestratorSrc.includes('.claude/agents/')) fail('skills/production-audit/SKILL.md never mentions .claude/agents/: its drop-in instructions would install the skills without the worker definitions');

// ---- 17. the transcript audit counts the watch list's classes, by their names ---
// audit-transcript.mjs prints one row per failure class for an operator to append
// to the table under "## Watch list" in docs/decisions/IMPROVEMENT-MEMORY.md. A
// class renamed on one side, or added to one and not the other, would send a count
// to a row the table does not have. The memory is append-only, so a later
// measurement repeats a class's name in a new row; names are compared as a set.
const memoryPath = join(ROOT, 'docs', 'decisions', 'IMPROVEMENT-MEMORY.md');
const auditorPath = join(PA, 'scripts', 'audit-transcript.mjs');
if (!existsSync(memoryPath)) anchorFail(`expected file missing: ${memoryPath}`);
if (!existsSync(auditorPath)) anchorFail(`expected file missing: ${auditorPath}`);
const watchSection = readFileSync(memoryPath, 'utf8').match(/^## Watch list\n[\s\S]*?(?=^## |$(?![\s\S]))/m);
if (!watchSection) anchorFail('"## Watch list" heading in docs/decisions/IMPROVEMENT-MEMORY.md');
const tableClasses = new Set(watchSection[0].split('\n').filter((l) => l.startsWith('| ') && !/^\| Class \|/.test(l) && !/^\|[-| ]+\|$/.test(l)).map((l) => l.split(' | ')[0].slice(2).trim()));
const scriptClasses = new Set([...readFileSync(auditorPath, 'utf8').matchAll(/\{ key: '[a-z_]+', name: '([^']+)'/g)].map((m) => m[1]));
if (!tableClasses.size) anchorFail('the rows of the watch-list table in docs/decisions/IMPROVEMENT-MEMORY.md');
if (!scriptClasses.size) anchorFail("the `{ key: '…', name: '…' }` rows of the watch list in audit-transcript.mjs");
for (const c of scriptClasses) if (!tableClasses.has(c)) fail(`audit-transcript.mjs counts the class "${c}", which the watch list in docs/decisions/IMPROVEMENT-MEMORY.md does not have: its row could be appended to no class`);
for (const c of tableClasses) if (!scriptClasses.has(c)) fail(`the watch list in docs/decisions/IMPROVEMENT-MEMORY.md has the class "${c}", which audit-transcript.mjs does not count`);

// ---- 18. the install leaves the benchmark material behind ----------------------
// scripts/benchmark/ holds both corpora with their labels, the claims and their
// checks, the adjudications and the keys of past runs; benchmark.mjs and
// test-benchmark.mjs read them. An install that copies them puts the answers
// beside every audit, where a worker that may read the skills can open them. The
// transcript audit names this material by one pattern, LABEL_MATERIAL in
// audit-transcript.mjs; the same pattern decides here what an install must
// remove. Every install step that copies skills/ is followed, in the same file,
// by an `rm` of paths under .claude/skills/ that covers every file under skills/
// the pattern matches, and each path it removes exists here (a stale removal
// would leave a renamed file installed). This reads the documents. It does not
// run the install, and cannot see an operator who copies the skills another way.
const labelSrc = readFileSync(auditorPath, 'utf8').match(/^const LABEL_MATERIAL = \/(.+)\/;$/m);
if (!labelSrc) anchorFail('`const LABEL_MATERIAL = /…/;` in audit-transcript.mjs');
const LABEL_MATERIAL = new RegExp(labelSrc[1]);
const walkFiles = (dir, rel = '') => readdirSync(join(dir, rel), { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? walkFiles(dir, rel ? `${rel}/${e.name}` : e.name) : [rel ? `${rel}/${e.name}` : e.name]);
const material = walkFiles(SKILLS).filter((f) => LABEL_MATERIAL.test(f));
if (!material.length) anchorFail('a file under skills/ that LABEL_MATERIAL in audit-transcript.mjs matches');
for (const doc of installDocs) {
  if (!existsSync(doc)) continue;
  const name = doc.replace(ROOT + '/', '');
  const docLines = readFileSync(doc, 'utf8').split('\n');
  const firstCopy = docLines.findIndex(copiesSkills);
  if (firstCopy < 0) continue;
  // Shell commands with their continuation lines joined, after the first copy.
  const commands = docLines.slice(firstCopy + 1).join('\n').replace(/\\\n/g, ' ').split('\n');
  const removed = commands.filter((c) => /^\s*rm\s/.test(c))
    .flatMap((c) => c.trim().split(/\s+/).slice(1).filter((w) => !w.startsWith('-')))
    .map((w) => w.match(/\.claude\/skills\/(.+?)\/?$/)).filter(Boolean).map((m) => m[1]);
  for (const r of removed) if (!existsSync(join(SKILLS, r))) fail(`${name} removes .claude/skills/${r} after the install, and skills/${r} does not exist: the removal is stale, and what replaced the file would be installed`);
  const left = material.filter((f) => !removed.some((r) => f === r || f.startsWith(r + '/')));
  if (left.length) fail(`${name} has an install step that copies skills/ and leaves ${left.length} file(s) of benchmark material installed (${left.slice(0, 3).join(', ')}${left.length > 3 ? ', …' : ''}): remove scripts/benchmark/, benchmark.mjs and test-benchmark.mjs from .claude/skills/production-audit/ after the copy`);
}

// ---- 19. the regulated-field searches: the reference states the gate's list -----
// Under assurance_version 2 a stack profile with no regulated class cites one search
// per regulated row of stack-adaptation.md, each with the exact pattern the gate pins
// in REGULATED_FIELD_SEARCHES (audit-check.mjs). The operator copies the patterns
// from the reference's JSON block. A pattern changed on one side only would make
// every honest search fail the gate, or let the reference document a list the gate
// does not hold. Classes and patterns are compared in order.
const fieldSrc = harnessSrc.match(/const REGULATED_FIELD_SEARCHES = \[([\s\S]*?)\n\];/);
if (!fieldSrc) anchorFail('const REGULATED_FIELD_SEARCHES = [...] in audit-check.mjs');
const harnessFields = [...fieldSrc[1].matchAll(/\{ data_class: '([^']+)', pattern: String\.raw`([^`]+)` \}/g)].map((m) => ({ data_class: m[1], pattern: m[2] }));
if (!harnessFields.length) anchorFail("the `{ data_class: '…', pattern: String.raw`…` }` rows of REGULATED_FIELD_SEARCHES in audit-check.mjs");
const stackDoc = read(join(PA, 'references', 'stack-adaptation.md'));
const fieldBlock = stackDoc.match(/<!-- regulated-field-searches -->\n```json\n([\s\S]*?)\n```/);
if (!fieldBlock) anchorFail('the ```json block after <!-- regulated-field-searches --> in references/stack-adaptation.md');
let docFields = null;
try { docFields = JSON.parse(fieldBlock[1]); } catch (e) { fail(`stack-adaptation.md: the regulated-field searches block is not JSON (${e.message})`); }
if (docFields) {
  const shown = (list) => list.map((f) => `${f?.data_class}: ${f?.pattern}`).join(' / ');
  if (!Array.isArray(docFields) || docFields.length !== harnessFields.length
    || docFields.some((f, i) => f?.data_class !== harnessFields[i].data_class || f?.pattern !== harnessFields[i].pattern)) {
    fail(`stack-adaptation.md lists the regulated-field searches as ${shown(Array.isArray(docFields) ? docFields : [])}, and REGULATED_FIELD_SEARCHES in audit-check.mjs holds ${shown(harnessFields)}: an operator who copies the reference would record searches the gate does not accept`);
  }
}

// The files Git tracks, and those it would track if added: the set sections 20 and
// 21 judge. A file .gitignore keeps out (an audit's output, runs/) is not judged.
const repoFiles = (() => {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  if (r.error || r.status !== 0) { warn('git not available; skipped the package, import and slop checks (sections 20 and 21)'); return null; }
  return [...new Set(r.stdout.split('\0').filter(Boolean))].filter((f) => existsSync(join(ROOT, f))).sort();
})();

// ---- 20. no package.json; imports are node: builtins or relative paths ------------
// The scripts run with Node alone (ADR 0002); the ui-ux-pro-max scripts with
// Python's standard library alone (CLAUDE.md). A file named package.json fails
// wherever it sits. In JavaScript, a static import, an `export … from`, a
// `require('…')` and an `import('…')` with a literal specifier must name a `node:`
// builtin of this Node or a path that starts with ./ or ../; a builtin named without
// the prefix fails too. Code is told from data by reading the source as tokens:
// string, template and regular-expression literals and comments are data, so an
// import line a suite writes into a generated file is not read, while a template's
// ${…} expressions are code. A specifier computed at run time is not judged.
// `createRequire` builds a require that can load a package through any name, so it
// fails in a file REQUIRE_ALLOWED does not name; in a file it names, the packages
// that file's createRequire calls load or resolve are judged against its list.
// Python is parsed by Python's own ast, and each absolute import, `__import__('…')`
// and `import_module('…')` must name a module in that interpreter's
// sys.stdlib_module_names or a script beside the file. Without Python 3.10 or later
// the Python half warns and judges nothing.
const REQUIRE_ALLOWED = {
  // The example web-journey probe. observe.mjs runs it in the controller's
  // environment, which supplies the browser library through NODE_PATH; the gate never
  // runs it, and test-observation.mjs runs it only when the library resolves.
  'skills/production-audit/scripts/fixtures/observation/web-journey/probe.mjs': ['playwright'],
  // Resolves the browser library, without loading it, to decide whether the
  // web-journey check runs or is skipped.
  'skills/production-audit/scripts/test-observation.mjs': ['playwright'],
};
const BEFORE_EXPRESSION = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof', 'export', 'default', 'extends']);
function jsTokens(src) {
  const toks = [], open = []; // open: brace depth inside each ${…} still open
  let i = src.startsWith('#!') ? Math.max(src.indexOf('\n'), 0) : 0;
  const slashStartsRegex = () => {
    const p = toks[toks.length - 1];
    if (!p) return true;
    if (p.t === 'punct') return p.v !== ')' && p.v !== ']';
    return p.t === 'id' && BEFORE_EXPRESSION.has(p.v);
  };
  const template = () => { // from just inside a template, or just after a ${…}
    while (i < src.length) {
      if (src[i] === '\\') { i += 2; continue; }
      if (src[i] === '`') { i++; toks.push({ t: 'tpl' }); return; }
      if (src[i] === '$' && src[i + 1] === '{') { i += 2; open.push(0); return; }
      i++;
    }
  };
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const n = src.indexOf('\n', i); i = n < 0 ? src.length : n; continue; }
    if (c === '/' && src[i + 1] === '*') { const n = src.indexOf('*/', i + 2); i = n < 0 ? src.length : n + 2; continue; }
    if (c === '"' || c === "'") {
      let v = ''; i++;
      while (i < src.length && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') { v += src[i + 1] ?? ''; i += 2; } else v += src[i++]; }
      i++; toks.push({ t: 'str', v }); continue;
    }
    if (c === '`') { i++; template(); continue; }
    if (c === '}' && open.length && open[open.length - 1] === 0) { open.pop(); i++; template(); continue; }
    if (c === '/' && slashStartsRegex()) {
      let inClass = false; i++;
      while (i < src.length && src[i] !== '\n') {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') inClass = true; else if (src[i] === ']') inClass = false; else if (src[i] === '/' && !inClass) break;
        i++;
      }
      i++; while (/[a-z]/i.test(src[i] || '')) i++;
      toks.push({ t: 'regex' }); continue;
    }
    if (/[A-Za-z_$]/.test(c)) { let j = i + 1; while (/[\w$]/.test(src[j] || '')) j++; toks.push({ t: 'id', v: src.slice(i, j) }); i = j; continue; }
    if (/[0-9]/.test(c)) { let j = i + 1; while (/[\w.]/.test(src[j] || '')) j++; toks.push({ t: 'num' }); i = j; continue; }
    if (open.length && c === '{') open[open.length - 1]++;
    if (open.length && c === '}') open[open.length - 1]--;
    toks.push({ t: 'punct', v: c }); i++;
  }
  return { toks, unclosed: open.length };
}
const isPunct = (t, v) => t && t.t === 'punct' && t.v === v;
function jsImports(src) {
  const { toks, unclosed } = jsTokens(src);
  const found = [];
  let buildsRequire = false;
  for (let k = 0; k < toks.length; k++) {
    const [a, b, c] = [toks[k], toks[k + 1], toks[k + 2]];
    if (a.t !== 'id') continue;
    if (a.v === 'createRequire') {
      buildsRequire = true;
      if (!isPunct(b, '(')) continue;
      let depth = 0, j = k + 1;
      for (; j < toks.length; j++) { if (isPunct(toks[j], '(')) depth++; else if (isPunct(toks[j], ')') && --depth === 0) break; }
      const n = toks.slice(j + 1, j + 5);
      if (isPunct(n[0], '(') && n[1]?.t === 'str') found.push({ spec: n[1].v, form: 'createRequire' });
      else if (isPunct(n[0], '.') && n[1]?.v === 'resolve' && isPunct(n[2], '(') && n[3]?.t === 'str') found.push({ spec: n[3].v, form: 'createRequire' });
    } else if (isPunct(toks[k - 1], '.') && a.v !== 'require') continue;
    else if ((a.v === 'import' || a.v === 'from') && b?.t === 'str') found.push({ spec: b.v, form: 'import' });
    else if (a.v === 'import' && isPunct(b, '(') && c?.t === 'str') found.push({ spec: c.v, form: 'dynamic import' });
    else if (a.v === 'require' && isPunct(b, '(') && c?.t === 'str') found.push({ spec: c.v, form: 'require' });
  }
  return { found, buildsRequire, unclosed };
}
const isNodeBuiltin = (spec) => (typeof nodeModule.isBuiltin === 'function' ? nodeModule.isBuiltin(spec) : nodeModule.builtinModules.includes(spec.replace(/^node:/, '')));
if (repoFiles) {
  for (const f of repoFiles.filter((x) => x.split('/').pop() === 'package.json')) {
    fail(`${f} is a package manifest: the scripts run with Node alone and nothing in this repository installs a dependency (ADR 0002)`);
  }
  const jsFiles = repoFiles.filter((f) => /\.(?:mjs|cjs|js)$/.test(f));
  if (!jsFiles.some((f) => f.endsWith('audit-check.mjs'))) anchorFail('audit-check.mjs among the files git ls-files lists');
  for (const f of jsFiles) {
    const { found, buildsRequire, unclosed } = jsImports(readFileSync(join(ROOT, f), 'utf8'));
    if (unclosed) fail(`${f}: a template literal's \${…} does not close as this check reads it, so its imports cannot be judged`);
    const allowed = REQUIRE_ALLOWED[f];
    if (buildsRequire && !allowed) fail(`${f} uses createRequire, which builds a require that can load a package through any name: only the files REQUIRE_ALLOWED in check-consistency.mjs names may, each for the packages it lists with its reason`);
    for (const { spec, form } of found) {
      if (spec.startsWith('./') || spec.startsWith('../')) continue;
      if (form === 'createRequire' && allowed?.includes(spec)) continue;
      if (spec.startsWith('node:')) { if (!isNodeBuiltin(spec)) fail(`${f} imports '${spec}' (${form}), which is not a builtin of Node ${process.version}`); }
      else if (isNodeBuiltin(spec)) fail(`${f} imports '${spec}' (${form}) without the node: prefix: write 'node:${spec}', so the name cannot resolve to a package`);
      else fail(`${f} imports '${spec}' (${form}): a script imports a node: builtin or a relative path and nothing else (ADR 0002)`);
    }
  }
  for (const [f, packages] of Object.entries(REQUIRE_ALLOWED)) {
    const held = existsSync(join(ROOT, f)) ? jsImports(readFileSync(join(ROOT, f), 'utf8')).found.filter((x) => x.form === 'createRequire').map((x) => x.spec) : [];
    for (const p of packages) if (!held.includes(p)) fail(`REQUIRE_ALLOWED lets ${f} load '${p}' through createRequire, and the file no longer does: remove the entry`);
  }
  const pyFiles = repoFiles.filter((f) => f.endsWith('.py'));
  if (pyFiles.length) {
    const PY = String.raw`
import ast, json, os, sys
files = json.load(sys.stdin)
if not hasattr(sys, 'stdlib_module_names'):
    print(json.dumps({'version': sys.version.split()[0], 'judged': False})); sys.exit(0)
out = []
for f in files:
    here = os.path.dirname(f) or '.'
    beside = {n[:-3] for n in os.listdir(here) if n.endswith('.py')} | {n for n in os.listdir(here) if os.path.isdir(os.path.join(here, n))}
    try:
        tree = ast.parse(open(f, encoding='utf-8').read(), f)
    except SyntaxError as e:
        out.append({'file': f, 'line': e.lineno or 0, 'name': None}); continue
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Import): names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module: names = [node.module]
        elif isinstance(node, ast.Call) and node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
            fn = node.func
            if (isinstance(fn, ast.Name) and fn.id == '__import__') or (isinstance(fn, ast.Attribute) and fn.attr == 'import_module'): names = [node.args[0].value]
        for n in names:
            top = n.split('.')[0]
            if top and top not in sys.stdlib_module_names and top not in beside: out.append({'file': f, 'line': node.lineno, 'name': n})
print(json.dumps({'version': sys.version.split()[0], 'judged': True, 'imports': out}))
`;
    const py = spawnSync('python3', ['-I', '-B', '-c', PY], { cwd: ROOT, input: JSON.stringify(pyFiles), encoding: 'utf8', timeout: 60000 });
    let res = null;
    try { res = JSON.parse(py.stdout); } catch { /* reported below */ }
    if (py.error) warn('python3 not available; skipped the standard-library check on the Python scripts');
    else if (!res) fail(`the Python import check did not run (exit ${py.status}): ${String(py.stderr || '').split('\n').filter(Boolean).pop() || 'no stderr'}`);
    else if (!res.judged) warn(`python3 is ${res.version}, which has no sys.stdlib_module_names (3.10 or later); skipped the standard-library check on the Python scripts`);
    else for (const x of res.imports) {
      if (x.name === null) fail(`${x.file} does not parse as Python ${res.version} (line ${x.line}), so its imports cannot be judged`);
      else fail(`${x.file} imports '${x.name}' (line ${x.line}), which is neither in Python ${res.version}'s standard library nor a script beside it: the Python scripts use the standard library alone (CLAUDE.md)`);
    }
  }
}

// ---- 21. the gate's hard slop list runs over the repository's Markdown ------------
// CLAUDE.md holds this repository's prose to the standard the gate holds a report
// to. The patterns are SLOP_HARD in audit-check.mjs, read from its source here and
// not copied; SLOP_WARN is not run. Every Markdown file Git tracks or would track is
// read with each run of white space that holds a line break read as one space, so a
// phrase wrapped across two lines is found. Some files quote the patterns to name
// them: SLOP_QUOTED lists each, with its reason and the phrases it quotes, as the
// pattern matches them (lower case). A match in any other file, or a phrase a listed
// file is not listed for, fails with its line; so does a listed phrase the file no
// longer holds. A listed phrase used rather than quoted in its own file is not seen.
const SLOP_QUOTED = {
  // The writing standard: it lists the banned phrases, all of them.
  'skills/anti-slop-writing/SKILL.md': '*',
  // "House style" names three of the gate's patterns as examples.
  'CLAUDE.md': ['delve', 'game-changer', 'in conclusion'],
  // The prose-gate paragraph names three of the patterns.
  'README.md': ['delve', 'experts agree', 'game-changer'],
  // The decision record for the prose gate quotes the patterns it decided on and the cases that lock them.
  'docs/decisions/0014-ai-slop-prose-gate.md': ['a testament to', 'delve', 'game-changer', 'game-changing', 'in conclusion', 'rich tapestry', 'studies show'],
  // P11 quotes a case name and a planted phrase.
  'docs/decisions/IMPROVEMENT-MEMORY.md': ['delve', 'game-changer'],
};
const slopSrc = harnessSrc.match(/^const SLOP_HARD = \[\n([\s\S]*?)\n\];$/m);
if (!slopSrc) anchorFail('const SLOP_HARD = [...] in audit-check.mjs');
const slopRows = slopSrc[1].split('\n').map((l) => l.match(/^\s*\[\/(.+)\/([a-z]*), '([^']+)'\],$/));
if (!slopRows.length || slopRows.some((r) => !r)) anchorFail("the [/…/flags, '…'] rows of SLOP_HARD in audit-check.mjs");
const SLOP = slopRows.map((r) => [new RegExp(r[1], r[2].replace('g', '') + 'g'), r[3]]);
if (repoFiles) {
  for (const f of repoFiles.filter((x) => x.endsWith('.md'))) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    let norm = '';
    const lineOf = [];
    for (let i = 0, line = 1; i < text.length;) {
      if (!/\s/.test(text[i])) { norm += text[i++]; lineOf.push(line); continue; }
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j++;
      const breaks = (text.slice(i, j).match(/\n/g) || []).length;
      if (breaks) { norm += ' '; lineOf.push(line); } else { norm += text.slice(i, j); for (let k = i; k < j; k++) lineOf.push(line); }
      line += breaks; i = j;
    }
    const quoted = SLOP_QUOTED[f];
    const seen = new Set();
    for (const [re, why] of SLOP) for (const m of norm.matchAll(re)) {
      const phrase = m[0].toLowerCase();
      seen.add(phrase);
      if (quoted === '*' || quoted?.includes(phrase)) continue;
      fail(`${f} line ${lineOf[m.index]}: "${m[0]}" (${why}): the repository's prose is held to the gate's hard slop list; rewrite it, or, where the file quotes the pattern, list the phrase in SLOP_QUOTED with the reason`);
    }
    if (quoted === '*' && !seen.size) fail(`SLOP_QUOTED lets ${f} quote every pattern, and it quotes none: remove the entry`);
    if (Array.isArray(quoted)) for (const p of quoted) if (!seen.has(p)) fail(`SLOP_QUOTED lets ${f} quote "${p}", and the file no longer holds it: remove the phrase`);
  }
  for (const f of Object.keys(SLOP_QUOTED)) if (!repoFiles.includes(f)) fail(`SLOP_QUOTED names ${f}, which is not in the repository: remove the entry`);
}

// ---- 22. the checker's self-test runs in CI -------------------------------------
// test-consistency.mjs plants a violation of each rule in sections 7 and 20 to 22 in
// a copy of the tree and requires the failure line it names. It sits outside section
// 13's directory, as test-diff.mjs does.
const consistencyTest = '.claude/skills/release-check/scripts/test-consistency.mjs';
if (!existsSync(join(ROOT, consistencyTest))) fail(`${consistencyTest} is missing: nothing shows that the checker's rules fail on a planted violation`);
else if (!ciSteps.has(consistencyTest)) fail(`${consistencyTest} is the checker's self-test and .github/workflows/tests.yml does not run it — add a "run: node ${consistencyTest}" step`);

// ---- report ------------------------------------------------------------------
const line = '─'.repeat(70);
console.log(line);
for (const w of warnings) console.log(`⚠ WARN  ${w}`);
for (const f of failures) console.log(`✖ FAIL  ${f}`);
console.log(line);
console.log(`${failures.length} failure(s), ${warnings.length} warning(s) — checked ${skillDirs.length} skills, ${harnessLenses.length} lenses, ${actualCases} harness test cases, ${agentEntries.filter((e) => WORKERS[e.replace(/\.md$/, '')]).length} worker definitions.`);
process.exit(failures.length ? 1 : 0);
