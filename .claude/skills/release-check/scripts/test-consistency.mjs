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

// The consistency checker, checked on planted violations. This repository's
// files (those Git tracks, and those it would track) are copied to a temporary
// directory with a Git index of their own. The copy must check clean. Then each
// check below plants one change, runs the copy's check-consistency.mjs and
// states in advance the failure lines it must print: every expected line, and no
// other, so a plant that trips a second section fails here. A plant with no
// expected line is the nearest legitimate change, and the copy must stay clean.
// The repository this file lives in is never written.
//
//   node .claude/skills/release-check/scripts/test-consistency.mjs
//
// It covers the rules added for the hooks audit's rows K1 to K3 (sections 20 to
// 22 and section 7's key rule) and the self-test's own CI step. The older
// sections were checked by hand when they were written (IMPROVEMENT-MEMORY.md).
// Like test-diff.mjs it runs every check and lists each failure.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..', '..', '..', '..');
const CHECKER = '.claude/skills/release-check/scripts/check-consistency.mjs';
const root = mkdtempSync(join(tmpdir(), 'seatrial-consistency-'));
const copy = join(root, 'repo');

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const listed = git(REPO, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
for (const f of listed) {
  if (!existsSync(join(REPO, f))) continue; // deleted in the working tree
  mkdirSync(dirname(join(copy, f)), { recursive: true });
  copyFileSync(join(REPO, f), join(copy, f));
}
git(copy, 'init', '-q');
git(copy, 'add', '-A');

const run = () => {
  const r = spawnSync(process.execPath, [join(copy, CHECKER)], { cwd: copy, encoding: 'utf8' });
  const fails = String(r.stdout).split('\n').filter((l) => l.startsWith('✖ FAIL')).map((l) => l.slice('✖ FAIL  '.length));
  return { status: r.status, fails, out: `${r.stdout}${r.stderr}` };
};
const hasPython = (() => {
  const r = spawnSync('python3', ['-c', 'import sys; print(hasattr(sys, "stdlib_module_names"))'], { encoding: 'utf8' });
  return !r.error && r.status === 0 && r.stdout.trim() === 'True';
})();

let passed = 0, failed = 0, skipped = 0;
// edits: { path: string (the new content) | (old) => new | null (delete) }.
// expect: one substring or regular expression per failure line the checker must
// print, in any order.
function plant(name, edits, expect, { python = false } = {}) {
  if (python && !hasPython) { skipped++; console.log(`  - ${name} (skipped: no Python 3.10 or later)`); return; }
  const saved = {};
  try {
    for (const [p, e] of Object.entries(edits)) {
      const abs = join(copy, p);
      saved[p] = existsSync(abs) ? readFileSync(abs) : null;
      if (e === null) rmSync(abs);
      else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, typeof e === 'function' ? e(saved[p].toString('utf8')) : e);
      }
    }
    const r = run();
    const left = [...r.fails];
    for (const want of expect) {
      const i = left.findIndex((l) => (want instanceof RegExp ? want.test(l) : l.includes(want)));
      assert.ok(i >= 0, `no failure line holds ${want instanceof RegExp ? String(want) : JSON.stringify(want)}\n${r.out}`);
      left.splice(i, 1);
    }
    assert.deepEqual(left, [], `failure lines no expectation names:\n${r.out}`);
    assert.equal(r.status, expect.length ? 1 : 0, r.out);
    passed++; console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++; console.log(`  ✖ ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
  } finally {
    for (const [p, b] of Object.entries(saved)) {
      if (b === null) rmSync(join(copy, p), { force: true });
      else writeFileSync(join(copy, p), b);
    }
  }
}
const append = (text) => (old) => old + text;
const RENDER = 'skills/production-audit/scripts/render-report.mjs';
const OBS_SUITE = 'skills/production-audit/scripts/test-observation.mjs';
const CORE = 'skills/ui-ux-pro-max/scripts/core.py';
const frontmatter = (fn) => (old) => old.replace(/^---\n([\s\S]*?)\n---/, (_, fm) => `---\n${fn(fm)}\n---`);

try {
  plant('control: the copied tree checks clean, with the three-key worker definitions in agents/', {}, []);

  // ---- K1: no package.json; imports are node: builtins or relative paths ------
  plant('K1: a package.json at the root FAILS', { 'package.json': '{ "name": "x" }\n' }, ['package.json is a package manifest']);
  plant('K1: a package.json inside a skill FAILS', { 'skills/code-audit/tools/package.json': '{}\n' }, ['skills/code-audit/tools/package.json is a package manifest']);
  plant('K1: a static import of a package FAILS', { [RENDER]: append("import _ from 'lodash';\n") }, [`${RENDER} imports 'lodash' (import)`]);
  plant('K1: a builtin imported without the node: prefix FAILS', { [RENDER]: append("import { join as j2 } from 'path';\n") }, [`${RENDER} imports 'path' (import) without the node: prefix`]);
  plant('K1: a re-export from a package FAILS', { [RENDER]: append("export { x } from 'some-pkg';\n") }, [`${RENDER} imports 'some-pkg' (import)`]);
  plant('K1: a side-effect import of a package FAILS', { [RENDER]: append("import 'dotenv/config';\n") }, [`${RENDER} imports 'dotenv/config' (import)`]);
  plant("K1: require('fs') in code FAILS", { [RENDER]: append("const fs2 = require('fs');\n") }, [`${RENDER} imports 'fs' (require) without the node: prefix`]);
  plant("K1: a dynamic import('left-pad') FAILS", { [RENDER]: append("const lp = await import('left-pad');\n") }, [`${RENDER} imports 'left-pad' (dynamic import)`]);
  plant('K1: createRequire in a file the allowlist does not name FAILS',
    { [RENDER]: append("import { createRequire as cr } from 'node:module';\nconst req = cr(import.meta.url);\n") }, [`${RENDER} uses createRequire`]);
  plant('K1: an allowlisted createRequire that loads a package the allowlist does not name FAILS',
    { [OBS_SUITE]: append("createRequire(import.meta.url)('lodash');\n") }, [`${OBS_SUITE} imports 'lodash' (createRequire)`]);
  plant('K1: an allowlisted createRequire the file no longer makes FAILS', {
    'skills/production-audit/scripts/fixtures/observation/web-journey/probe.mjs': (old) => old.replace("const { chromium } = createRequire(import.meta.url)('playwright');", 'const chromium = null;'),
  }, ["REQUIRE_ALLOWED lets skills/production-audit/scripts/fixtures/observation/web-journey/probe.mjs load 'playwright'"]);
  plant('K1: import lines and require calls held as data (strings, templates, comments, regular expressions) PASS', {
    'skills/production-audit/scripts/plant-data.mjs': [
      "import { readFileSync } from 'node:fs';",
      "import { here } from './plant-here.mjs';",
      'const generated = `import x from \'lodash\';',
      "const y = require('left-pad');",
      "${'import z from \\'zzz\\';'}`;",
      "const text = \"require('fs') and import('chalk')\";",
      "// import q from 'qqq';",
      "/* const r = require('rrr'); */",
      "const re = /import\\('x'\\)|require\\(\"y\"\\)/g;",
      "const ratio = 4 / 2 / 1; const s = 'it\\'s';",
      "const n = await import('./plant-here.mjs');",
      "export { readFileSync, here, generated, text, re, ratio, s, n };",
      '',
    ].join('\n'),
  }, []);
  plant('K1: a package imported in a Python script the toolkit never calls FAILS',
    { [CORE]: append('\n\ndef _unused():\n    import requests\n    return requests\n') }, [`${CORE} imports 'requests' (line`], { python: true });
  plant('K1: importlib.import_module of a package in a Python script FAILS',
    { [CORE]: append("\n\ndef _unused():\n    import importlib\n    return importlib.import_module('yaml')\n") }, [`${CORE} imports 'yaml' (line`], { python: true });
  plant('K1: a Python import of the standard library and of a script beside it PASSES',
    { [CORE]: append('\n\ndef _unused():\n    import json\n    from design_system import generate_design_system\n    from . import search\n    return json, generate_design_system, search\n') }, [], { python: true });

  // ---- K2: a skill's frontmatter holds exactly name and description -----------
  plant('K2: a third key in a lens skill\'s frontmatter FAILS',
    { 'skills/code-audit/SKILL.md': frontmatter((fm) => `${fm}\nhooks: x`) }, ['skills/code-audit/SKILL.md frontmatter has the key "hooks"']);
  plant('K2: a third key in a maintenance skill\'s frontmatter FAILS',
    { '.claude/skills/harness-dev/SKILL.md': frontmatter((fm) => `${fm}\nallowed-tools: Bash`) }, ['.claude/skills/harness-dev/SKILL.md frontmatter has the key "allowed-tools"']);
  plant('K2: a third key holding a nested map FAILS',
    { 'skills/code-audit/SKILL.md': frontmatter((fm) => `${fm}\nmetadata:\n  hooks: x`) }, ['skills/code-audit/SKILL.md frontmatter has the key "metadata"']);
  plant('K2: a repeated key FAILS',
    { 'skills/code-audit/SKILL.md': frontmatter((fm) => `${fm}\nname: code-audit`) }, ['skills/code-audit/SKILL.md frontmatter repeats the key "name"']);
  plant('K2: a frontmatter line that is no key, continuation or blank FAILS',
    { 'skills/code-audit/SKILL.md': frontmatter((fm) => `${fm}\n- hooks`) }, ['skills/code-audit/SKILL.md frontmatter line 4 is not']);
  plant('K2: a description folded over indented lines, still two keys, PASSES',
    { 'skills/code-audit/SKILL.md': frontmatter(() => 'name: code-audit\ndescription: >-\n  Use this skill to audit an existing codebase.\n\n  It covers code.') }, []);

  // ---- K3: the hard slop list over the repository's Markdown ------------------
  plant('K3: a hard slop phrase in the operators\' guide FAILS',
    { 'docs/OPERATORS-GUIDE.md': append('\nThis change is a game-changer for operators.\n') }, [/^docs\/OPERATORS-GUIDE\.md line \d+: "game-changer" \(marketing language\)/]);
  plant('K3: a phrase wrapped across two lines FAILS',
    { 'docs/HANDOVER.md': append('\nThe list ends here, and in\nconclusion nothing follows.\n') }, [/^docs\/HANDOVER\.md line \d+: "in conclusion" \(signposted conclusion\)/]);
  plant('K3: a new Markdown file not yet added to Git FAILS',
    { 'docs/decisions/0099-plant.md': '# Plant\n\nStudies show this works.\n' }, ['docs/decisions/0099-plant.md line 3: "Studies show"']);
  plant('K3: a phrase an allowlisted file is not listed as quoting FAILS',
    { 'CLAUDE.md': append('\nNeedless to say, run the checks.\n') }, [/^CLAUDE\.md line \d+: "Needless to say" \(false authority\)/]);
  plant('K3: an allowlisted quotation the file no longer holds FAILS',
    { 'README.md': (old) => old.replace(', "experts agree")', ')') }, ['SLOP_QUOTED lets README.md quote "experts agree"']);
  plant('K3: an allowlisted file that is gone FAILS',
    { 'docs/decisions/0014-ai-slop-prose-gate.md': null }, ['SLOP_QUOTED names docs/decisions/0014-ai-slop-prose-gate.md, which is not in the repository']);
  plant('K3: the banned list, allowlisted whole, that quotes no pattern FAILS', {
    'skills/anti-slop-writing/SKILL.md': (old) => old.match(/^---\n[\s\S]*?\n---\n/)[0] + old.match(/^## What to produce under a production-audit[\s\S]*$/m)[0],
  }, ['SLOP_QUOTED lets skills/anti-slop-writing/SKILL.md quote every pattern, and it quotes none']);
  plant('K3: a hard slop phrase in a file .gitignore keeps out of the repository PASSES',
    { 'runs/notes.md': 'A game-changer, in conclusion.\n' }, []);
  plant('K3: a warn-tier word in tracked Markdown PASSES (SLOP_WARN is not run)',
    { 'docs/OPERATORS-GUIDE.md': append('\nThe parser is robust to blank lines.\n') }, []);

  // ---- the self-test is a CI step ----------------------------------------------
  plant('self-test: tests.yml without the test-consistency.mjs step FAILS', {
    '.github/workflows/tests.yml': (old) => old.replace(/\n\s*- name: [^\n]*\n\s*run: node \.claude\/skills\/release-check\/scripts\/test-consistency\.mjs/, ''),
  }, ['.claude/skills/release-check/scripts/test-consistency.mjs is the checker\'s self-test and .github/workflows/tests.yml does not run it']);
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failed) { console.log(`\n${passed} passed, ${failed} failed, ${passed + failed} total`); process.exitCode = 1; }
else console.log(`${passed} consistency self-checks passed${skipped ? `, ${skipped} skipped` : ''}`);
