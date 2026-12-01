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
// production-audit transcript audit
// -----------------------------------------------------------------------------
// Reads the session transcripts Claude Code wrote during an audit, after the
// run, and checks two things the gate cannot see from the final artefacts:
//
//   1. every finding a worker returned is in raw-findings.jsonl (and, when a
//      report.json exists, has a disposition);
//   2. every write to raw-findings.jsonl was an append.
//
// Given the audited repository (--repo), two more:
//
//   3. which files each actor was handed whole. An actor is the session or one
//      worker, named by the host's own file for it. A file a worker lists under
//      files_examined and did not read whole is reported;
//   4. every lens ran in an actor that received that lens's SKILL.md: it read
//      the file whole, or its spawn prompt holds the text.
//
// It reads. It runs nothing and changes nothing; --out is the one file it
// writes. Pure Node, zero dependencies.
//
// Usage:
//   node audit-transcript.mjs --transcripts <session.jsonl | directory> [--transcripts ...]
//        (--audit-dir <dir> | --ledger <raw-findings.jsonl> [--report <report.json>])
//        [--repo <dir> [--skills <dir>] [--recorded-root <path>]] [--out <file>] [--json]
//
//   --transcripts    a session file, or a directory whose *.jsonl files are
//                    sessions. A session's workers are read from the directory
//                    beside it: <session>/subagents/agent-<id>.jsonl.
//   --repo           the audited repository, with the bytes it had during the
//                    run. Without it no read is judged and no skill is checked.
//   --skills         where the lens skills are (default <repo>/.claude/skills).
//   --recorded-root  the repository's path as the transcripts recorded it, when
//                    they were written on another machine or path (default: the
//                    session's working directory, and --repo itself).
//
// Exit codes:
//   0  clean: every returned finding is in the ledger and every ledger write was an append
//      (and, with --repo, every listed file was read whole and every skill received)
//   1  a violation: a lost finding, a returned finding with no disposition, a
//      write to the ledger that was not an append, a file listed as examined
//      and not read whole, or a lens whose skill never reached its worker
//   2  unverified: the script could not judge (a format or version it does not
//      know, a reply it cannot parse, a command it cannot classify, bad input).
//      Unverified is never clean.
//
// The format is the one Claude Code 2.1.333 wrote. It is not a documented
// contract; references/ledger-and-reconciliation.md records what was read.
// =============================================================================

import { readFileSync, existsSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

export const FORMAT_VERSION = 1;
// Claude Code versions whose transcripts were read before this parser was written.
export const KNOWN_VERSIONS = ['2.1.333'];
// Record types seen at those versions. The first set carries a `version` field.
const VERSIONED_TYPES = new Set(['user', 'assistant', 'attachment', 'system', 'api-request', 'api-request-shape']);
const UNVERSIONED_TYPES = new Set(['queue-operation', 'last-prompt', 'tools-used', 'atis-latch', 'cost-state', 'ai-title', 'mode', 'agent-setting', 'data-flow-records', 'api-request-blob']);
const ASSISTANT_BLOCKS = new Set(['text', 'thinking', 'tool_use']);
const USER_BLOCKS = new Set(['text', 'tool_result']);
const LENS_WORKER = 'seatrial-lens';
const VERIFIER_WORKER = 'seatrial-verifier';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
};

// ---- one transcript file ------------------------------------------------------
// Returns the calls it holds (each tool_use joined to its tool_result), the
// final texts, the hand-backs it received, and every reason it could not be
// read as the known format. Later parts of the audit build on `calls`.
export function parseTranscript(path) {
  const bytes = readFileSync(path);
  const out = { path, sha256: sha256(bytes), records: 0, versions: [], entrypoints: [], calls: [], final_texts: [], handbacks: [], first_prompt: null, agent_id: null, agent_ids: [], cwd: null, problems: [] };
  const counts = new Map();
  const problem = (reason) => counts.set(reason, (counts.get(reason) || 0) + 1);
  const versions = new Set();
  const entrypoints = new Set();
  const agentIds = new Set();
  const byId = new Map();
  let versioned = 0;
  for (const text of bytes.toString('utf8').split('\n')) {
    if (!text.trim()) continue;
    let r;
    try { r = JSON.parse(text); } catch { problem('a line is not JSON'); continue; }
    if (!isObject(r) || typeof r.type !== 'string') { problem('a line is not a record with a type'); continue; }
    out.records++;
    if (!VERSIONED_TYPES.has(r.type) && !UNVERSIONED_TYPES.has(r.type)) { problem(`record type "${r.type}" is not one the parser knows`); continue; }
    if (r.version != null) {
      versions.add(String(r.version));
      versioned++;
      if (!KNOWN_VERSIONS.includes(r.version)) problem(`Claude Code version "${r.version}" is not one the parser knows (${KNOWN_VERSIONS.join(', ')})`);
    } else if (VERSIONED_TYPES.has(r.type)) problem(`a "${r.type}" record carries no version`);
    if (typeof r.entrypoint === 'string') entrypoints.add(r.entrypoint);
    if (typeof r.agentId === 'string' && !out.agent_id) out.agent_id = r.agentId;
    if (typeof r.agentId === 'string') agentIds.add(r.agentId);
    if (typeof r.cwd === 'string' && out.cwd === null) out.cwd = r.cwd;

    if (r.type === 'assistant') {
      const content = r.message && r.message.content;
      if (!Array.isArray(content)) { problem('an assistant record has no content array'); continue; }
      for (const b of content) {
        if (!isObject(b) || !ASSISTANT_BLOCKS.has(b.type)) { problem(`assistant content block "${b && b.type}" is not one the parser knows`); continue; }
        if (b.type === 'tool_use') {
          if (typeof b.id !== 'string' || typeof b.name !== 'string' || !isObject(b.input)) { problem('a tool_use block lacks an id, a name or an input object'); continue; }
          const call = { tool: b.name, id: b.id, input: b.input, uuid: r.uuid ?? null, timestamp: r.timestamp ?? null, cwd: r.cwd ?? null, result: null };
          out.calls.push(call);
          byId.set(b.id, call);
        } else if (b.type === 'text' && r.message.stop_reason === 'end_turn' && r.isApiErrorMessage !== true && typeof b.text === 'string') {
          out.final_texts.push(b.text);
        }
      }
    } else if (r.type === 'user') {
      const content = r.message && r.message.content;
      if (typeof content === 'string') { if (out.first_prompt === null) out.first_prompt = content; }
      else if (!Array.isArray(content)) { problem('a user record has neither a string nor a content array'); continue; }
      else {
        for (const b of content) {
          if (!isObject(b) || !USER_BLOCKS.has(b.type)) { problem(`user content block "${b && b.type}" is not one the parser knows`); continue; }
          if (b.type !== 'tool_result') continue;
          const call = byId.get(b.tool_use_id);
          if (!call) { problem('a tool_result names a call the transcript does not hold'); continue; }
          const text = typeof b.content === 'string' ? b.content
            : Array.isArray(b.content) ? b.content.map((c) => (isObject(c) && typeof c.text === 'string' ? c.text : '')).join('\n') : '';
          call.result = { text, is_error: b.is_error === true, structured: r.toolUseResult, uuid: r.uuid ?? null };
        }
      }
      const origin = r.origin;
      if (isObject(origin) && origin.kind === 'peer' && typeof origin.handbackReportText === 'string') out.handbacks.push({ agent_id: origin.from, text: origin.handbackReportText });
    } else if (r.type === 'attachment') {
      const origin = isObject(r.attachment) ? r.attachment.origin : null;
      if (isObject(origin) && origin.kind === 'peer' && typeof origin.handbackReportText === 'string') out.handbacks.push({ agent_id: origin.from, text: origin.handbackReportText });
    }
  }
  if (!versioned) problem('no version: no record of the transcript says which Claude Code wrote it');
  out.versions = [...versions].sort();
  out.entrypoints = [...entrypoints].sort();
  out.agent_ids = [...agentIds].sort();
  out.problems = [...counts].map(([reason, n]) => ({ reason: n > 1 ? `${reason} (${n} times)` : reason, where: path }));
  return out;
}

// ---- sessions and their workers ---------------------------------------------------
// A worker is one subagent: its own transcript, the host's meta file, the call
// that spawned it, and every copy of what it returned.
export function loadSessions(paths) {
  const sessions = [];
  const problems = [];
  const files = [];
  for (const p of paths) {
    if (!existsSync(p)) { problems.push({ reason: 'the transcript path does not exist', where: p }); continue; }
    if (statSync(p).isDirectory()) {
      const found = readdirSync(p).filter((n) => n.endsWith('.jsonl')).sort().map((n) => join(p, n));
      if (!found.length) problems.push({ reason: 'the directory holds no session (no *.jsonl file)', where: p });
      files.push(...found);
    } else files.push(p);
  }
  for (const file of files) {
    const main = parseTranscript(file);
    problems.push(...main.problems);
    const session = { id: basename(file).replace(/\.jsonl$/, ''), main, workers: [] };
    const dir = join(file.replace(/\.jsonl$/, ''), 'subagents');
    const workers = new Map();
    const worker = (id) => {
      if (!workers.has(id)) workers.set(id, { agent_id: id, agent_type: null, session: session.id, transcript: null, meta: null, spawn: null, finished: false, replies: [] });
      return workers.get(id);
    };
    if (existsSync(dir)) {
      for (const name of readdirSync(dir).sort()) {
        const m = name.match(/^agent-(.+)\.jsonl$/);
        if (!m) continue;
        const w = worker(m[1]);
        w.transcript = parseTranscript(join(dir, name));
        problems.push(...w.transcript.problems);
        // An actor is named by the host's file for it, never by what a record or a reply says.
        const others = w.transcript.agent_ids.filter((id) => id !== m[1]);
        if (others.length) problems.push({ reason: `a worker file named for agent ${m[1]} holds records that carry another agent id (${others.join(', ')}): the host's own records disagree about who made these calls`, where: join(dir, name) });
        const metaPath = join(dir, `agent-${m[1]}.meta.json`);
        if (existsSync(metaPath)) {
          try { w.meta = JSON.parse(readFileSync(metaPath, 'utf8')); } catch { problems.push({ reason: 'a worker meta file is not JSON', where: metaPath }); }
        }
      }
    }
    // Join each Agent call, in the session or in a worker, to the worker it started.
    const transcripts = [main, ...[...workers.values()].map((w) => w.transcript).filter(Boolean)];
    for (const t of transcripts) {
      for (const call of t.calls) {
        if (call.tool !== 'Agent') continue;
        const s = call.result && isObject(call.result.structured) ? call.result.structured : null;
        let w = s && typeof s.agentId === 'string' ? worker(s.agentId) : null;
        if (!w) w = [...workers.values()].find((x) => isObject(x.meta) && x.meta.toolUseId === call.id) || null;
        if (!w) continue; // a spawn the host refused, or one cut off before it returned an id
        w.spawn = call;
        if (s && s.status === 'completed') {
          const texts = Array.isArray(s.content) ? s.content.filter((c) => isObject(c) && typeof c.text === 'string').map((c) => c.text) : [];
          if (!texts.length) problems.push({ reason: `the session records worker ${w.agent_id} as completed and holds no text for its reply`, where: t.path });
          for (const text of texts) w.replies.push({ source: 'parent toolUseResult.content', text });
        }
      }
      for (const h of t.handbacks) if (typeof h.agent_id === 'string') worker(h.agent_id).replies.push({ source: 'parent origin.handbackReportText', text: h.text });
    }
    for (const w of workers.values()) {
      const s = w.spawn && w.spawn.result && isObject(w.spawn.result.structured) ? w.spawn.result.structured : null;
      w.agent_type = (isObject(w.meta) && typeof w.meta.agentType === 'string' && w.meta.agentType)
        || (s && typeof s.agentType === 'string' && s.agentType)
        || (w.spawn && typeof w.spawn.input.subagent_type === 'string' && w.spawn.input.subagent_type) || 'unknown';
      w.finished = (isObject(w.meta) && w.meta.finished === true) || (s !== null && s.status === 'completed');
      if (w.transcript) {
        for (const call of w.transcript.calls) if (call.tool === 'SubagentHandback' && typeof call.input.message === 'string') w.replies.push({ source: 'worker SubagentHandback', text: call.input.message });
        for (const text of w.transcript.final_texts) w.replies.push({ source: 'worker final text', text });
      }
      const seen = new Set();
      w.replies = w.replies.filter((r) => (seen.has(r.text) ? false : (seen.add(r.text), true)));
      if (!w.transcript && !w.replies.length) problems.push({ reason: `worker ${w.agent_id} was launched and has no transcript and no recorded reply`, where: main.path });
      session.workers.push(w);
    }
    sessions.push(session);
  }
  return { sessions, problems };
}

// ---- what a worker's reply holds --------------------------------------------------
// The lens worker's contract (agents/seatrial-lens.md): one block fenced as
// `jsonl`, one finding per line. A finding is matched on the whole record.
// Records in a looser shape are still read: a JSON array in a json block, or
// bare lines that parse. What cannot be parsed is returned as a problem.
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const ID_IN_TEXT = /\b([A-Z][A-Z0-9]{1,5}-\d{3,})\b/g;
const findingShaped = (o) => isObject(o) && typeof o.id === 'string' && ('title' in o || 'issue' in o || 'severity' in o);
const tryParse = (text) => { try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; } };
export function parseReply(text) {
  const records = [];
  const problems = [];
  const coverage = [];
  let jsonlBlocks = 0;
  // A coverage record is an object with a files_examined list, beside the block or on a line of its own.
  const loose = (value, source) => {
    if (findingShaped(value)) records.push({ id: value.id, record: value, text: source ?? JSON.stringify(value) });
    else if (isObject(value) && Array.isArray(value.files_examined)) coverage.push(value);
  };
  const close = (block, closed) => {
    const body = block.body.join('\n');
    if (['jsonl', 'ndjson', 'jsonlines'].includes(block.info)) {
      jsonlBlocks++;
      for (const raw of block.body) {
        const l = raw.trim();
        if (!l) continue;
        const parsed = tryParse(l);
        if (parsed.ok && isObject(parsed.value) && typeof parsed.value.id === 'string') records.push({ id: parsed.value.id, record: parsed.value, text: l });
        else problems.push({ reason: 'a line of the jsonl block is not a finding record: it does not parse, or it has no id', text: l });
      }
      if (!closed) problems.push({ reason: 'the jsonl block is not closed: the reply may be cut short', text: body });
    } else if (block.info === 'json' || block.info === '') {
      const whole = tryParse(body);
      if (whole.ok) { for (const v of Array.isArray(whole.value) ? whole.value : [whole.value]) loose(v); return; }
      const lines = block.body.map((l) => l.trim()).filter(Boolean).map((l) => ({ l, parsed: tryParse(l) }));
      if (lines.length && lines.every((x) => x.parsed.ok)) { for (const x of lines) loose(x.parsed.value, x.l); return; }
      if (block.info === 'json') problems.push({ reason: 'a json block does not parse', text: body });
    }
  };
  let open = null;
  for (const l of String(text).split('\n')) {
    const f = l.match(FENCE);
    if (!open) {
      if (f) open = { ch: f[1][0], len: f[1].length, info: (f[2].trim().split(/\s+/)[0] || '').toLowerCase(), body: [] };
      else if (l.trim().startsWith('{')) { const parsed = tryParse(l.trim()); if (parsed.ok) loose(parsed.value, l.trim()); }
      continue;
    }
    if (f && f[1][0] === open.ch && f[1].length >= open.len && !f[2].trim()) { close(open, true); open = null; continue; }
    open.body.push(l);
  }
  if (open) close(open, false);
  return { records, problems, coverage, jsonl_blocks: jsonlBlocks, mentioned: [...new Set([...String(text).matchAll(ID_IN_TEXT)].map((m) => m[1]))] };
}

// ---- naming the ledger ----------------------------------------------------------------
// A path names the ledger when its last component is the ledger's file name (or
// a glob that matches it) and the directory before it, where one is written
// plainly, has the name of the ledger's directory. Absolute paths are compared
// by those two components, so transcripts copied to another machine still match.
export function ledgerMatcher(ledgerPath) {
  const name = basename(ledgerPath);
  const parent = basename(dirname(resolve(ledgerPath)));
  const literal = (s) => !/[$*?[\]{}~`]/.test(s);
  const globMatches = (pattern) => {
    if (!/[*?[]/.test(pattern)) return false;
    try { return new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(name); } catch { return false; }
  };
  const asPath = (value) => {
    const v = String(value).trim().replace(/\/+$/, '');
    if (!v || /\s/.test(v)) return null;
    const parts = v.split('/');
    const last = parts[parts.length - 1];
    const up = parts.length > 1 ? parts[parts.length - 2] : null;
    if (last === name || globMatches(last)) return (up === null || up === '' || up === '.' || up === '..' || !literal(up) || up === parent) ? 'file' : 'elsewhere';
    if (last === parent && literal(last)) return 'dir';
    return null;
  };
  // `of=audit/raw-findings.jsonl` and `--ledger=audit/raw-findings.jsonl` name it too.
  // 'elsewhere' is a file of the ledger's name in a directory of another name;
  // 'mention' is the ledger's name inside a longer word the audit cannot read as a path.
  const kind = (value) => {
    const v = String(value);
    const direct = asPath(v);
    if (direct) return direct;
    const assigned = /^[-\w]+=/.test(v) ? asPath(v.slice(v.indexOf('=') + 1)) : null;
    if (assigned === 'file' || assigned === 'elsewhere') return assigned;
    return v.includes(name) ? 'mention' : null;
  };
  return { name, parent, file: (v) => kind(v) === 'file', dir: (v) => kind(v) === 'dir', mentions: (v) => kind(v) === 'mention', inText: (v) => String(v).includes(name) };
}

// ---- shell commands --------------------------------------------------------------------
// String matching on a command is a net for mistakes, not a wall. It recognises
// the forms below. A command that names the ledger and is none of them is
// "unknown", which the audit reports as unverified. A command that reaches the
// ledger without naming it (a variable set in an earlier call, a script file)
// is not seen at all.
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'sudo', 'command', 'exec', 'nohup', 'builtin']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Commands that leave the bytes of a file they are given alone.
const READERS = new Set(['touch', 'cat', 'wc', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'jq', 'uniq', 'cut', 'awk', 'ls', 'stat', 'file', 'sha256sum', 'shasum', 'md5sum', 'cksum', 'diff', 'cmp', 'test', '[', '[[', 'nl', 'less', 'more', 'tac', 'column', 'od', 'xxd', 'hexdump', 'echo', 'printf', 'read']);
const REMOVERS = new Set(['rm', 'unlink', 'shred', 'truncate']);
const GIT_READS = new Set(['add', 'diff', 'log', 'show', 'status', 'blame', 'ls-files', 'check-ignore', 'hash-object', 'cat-file']);
const GIT_WRITES = new Set(['checkout', 'restore', 'reset', 'rm', 'mv', 'stash', 'clean', 'apply']);
// The suite's own scripts that read the ledger. The name is trusted, not the bytes.
const SUITE_READERS = new Set(['audit-check.mjs', 'render-report.mjs', 'export-findings.mjs', 'audit-transcript.mjs']);
const RANK = { rewrite: 4, unknown: 3, append: 2, read: 1 };

function closeParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { const j = text.indexOf("'", i + 1); if (j < 0) return text.length; i = j; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return i; }
  }
  return text.length;
}

// Splits a command into simple commands. Each is a list of words and redirect
// operators. Command substitutions are lifted out into `nested` and read as
// commands of their own.
function tokenise(text, nested) {
  const segments = [];
  let seg = [];
  let word = null;
  const start = () => { if (!word) word = { t: 'word', v: '' }; return word; };
  const endWord = () => { if (word) { seg.push(word); word = null; } };
  const endSegment = () => { endWord(); if (seg.length) segments.push(seg); seg = []; };
  const lift = (i, close) => { nested.push(text.slice(i, close)); start().v += '$(…)'; };
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '\\') { if (text[i + 1] === '\n') { i += 2; continue; } start().v += text[i + 1] ?? ''; i += 2; continue; }
    if (c === "'") { const j = text.indexOf("'", i + 1); const end = j < 0 ? n : j; start().v += text.slice(i + 1, end); i = end + 1; continue; }
    if (c === '"') {
      start();
      let j = i + 1;
      while (j < n && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < n) { word.v += text[j + 1]; j += 2; continue; }
        if (text[j] === '$' && text[j + 1] === '(') { const k = closeParen(text, j + 1); lift(j + 2, k); j = k + 1; continue; }
        if (text[j] === '`') { const k = text.indexOf('`', j + 1); const end = k < 0 ? n : k; lift(j + 1, end); j = end + 1; continue; }
        word.v += text[j]; j++;
      }
      i = j + 1; continue;
    }
    if (c === '$' && text[i + 1] === '(') { const k = closeParen(text, i + 1); lift(i + 2, k); i = k + 1; continue; }
    if (c === '$' && text[i + 1] === '{') { const k = text.indexOf('}', i); const end = k < 0 ? n : k + 1; start().v += text.slice(i, end); i = end; continue; }
    if (c === '`') { const k = text.indexOf('`', i + 1); const end = k < 0 ? n : k; lift(i + 1, end); i = end + 1; continue; }
    if (c === '#' && !word) { const j = text.indexOf('\n', i); i = j < 0 ? n : j; continue; }
    if (c === ' ' || c === '\t') { endWord(); i++; continue; }
    if (c === '\n' || c === ';' || c === '(' || c === ')') { endSegment(); i++; continue; }
    if (c === '&') {
      if (text[i + 1] === '>') { endWord(); const op = text[i + 2] === '>' ? '&>>' : '&>'; seg.push({ t: 'redirect', op }); i += op.length; continue; }
      endSegment(); i += text[i + 1] === '&' ? 2 : 1; continue;
    }
    if (c === '|') { endSegment(); i += (text[i + 1] === '|' || text[i + 1] === '&') ? 2 : 1; continue; }
    if (c === '>' || c === '<') {
      if (word && /^\d+$/.test(word.v)) word = null; else endWord(); // a number directly before is a file descriptor
      let op = c;
      let j = i + 1;
      if (c === '>' && (text[j] === '>' || text[j] === '|' || text[j] === '&')) { op += text[j]; j++; }
      else if (c === '<' && (text[j] === '<' || text[j] === '&')) { op += text[j]; j++; if (text[j] === '<') { op += '<'; j++; } }
      seg.push({ t: 'redirect', op }); i = j; continue;
    }
    start().v += c; i++;
  }
  endSegment();
  return segments;
}

function classifySegment(seg, m, expand) {
  const words = [];
  const redirects = [];
  const docs = [];
  for (let i = 0; i < seg.length; i++) {
    const tok = seg[i];
    if (tok.t === 'redirect') { const target = seg[i + 1] && seg[i + 1].t === 'word' ? seg[++i] : null; redirects.push({ op: tok.op, target: target ? expand(target.v) : '' }); continue; }
    const doc = tok.v.match(/^\u0001(\d+)\u0001$/);
    if (doc) docs.push(Number(doc[1])); else words.push(expand(tok.v));
  }
  const text = seg.map((tok) => (tok.t === 'redirect' ? tok.op : /^\u0001\d+\u0001$/.test(tok.v) ? '<<…' : tok.v)).join(' ');
  while (words.length && (KEYWORDS.has(words[0]) || (ASSIGNMENT.test(words[0]) && words.length > 1))) words.shift();
  const found = [];
  const add = (kind, form) => found.push({ kind, form });
  for (const r of redirects) {
    if (m.file(r.target)) {
      if (r.op === '>>' || r.op === '&>>') add('append', 'an appending redirect (>>)');
      else if (r.op === '>' || r.op === '>|' || r.op === '&>') add('rewrite', `a truncating redirect (${r.op})`);
      else if (r.op === '<') add('read', 'an input redirect');
      else add('unknown', `the redirect ${r.op}`);
    } else if (m.mentions(r.target)) add('unknown', 'a redirect whose target holds the ledger\'s name inside a longer word');
  }
  if (words.length && !(words.length === 1 && ASSIGNMENT.test(words[0]))) {
    const cmd = basename(words[0]);
    const args = words.slice(1);
    const files = args.filter((a) => m.file(a));
    const mentions = args.filter((a) => !m.file(a) && m.mentions(a));
    const flag = (re) => args.some((a) => re.test(a));
    if (m.file(words[0]) || m.mentions(words[0])) add('unknown', 'the ledger used as a command');
    if (files.length) {
      if (cmd === 'tee') flag(/^(-[a-z]*a[a-z]*|--append)$/) ? add('append', 'tee -a') : add('rewrite', 'tee without -a');
      else if (cmd === 'sed') flag(/^(-[a-zA-Z]*i|--in-place)/) ? add('rewrite', 'sed -i') : add('read', 'sed');
      else if (cmd === 'perl') flag(/^-[a-zA-Z]*i/) ? add('rewrite', 'perl -i') : add('unknown', 'perl');
      else if (cmd === 'sort') flag(/^(-[a-zA-Z]*o|--output)/) ? add('rewrite', 'sort -o') : add('read', 'sort');
      else if (cmd === 'mv') add('rewrite', 'mv');
      else if (cmd === 'cp') m.file(args[args.length - 1]) ? add('rewrite', 'cp onto the ledger') : add('read', 'cp from the ledger');
      else if (cmd === 'dd') args.some((a) => a.startsWith('of=') && m.file(a)) ? add('rewrite', 'dd of=') : add('read', 'dd if=');
      else if (REMOVERS.has(cmd)) add('rewrite', cmd);
      else if (cmd === 'git') {
        const sub = args.find((a) => !a.startsWith('-'));
        if (GIT_READS.has(sub)) add('read', `git ${sub}`);
        else if (GIT_WRITES.has(sub)) add('rewrite', `git ${sub}`);
        else add('unknown', `git ${sub}`);
      } else if (cmd === 'node') {
        const script = args.find((a) => !a.startsWith('-'));
        SUITE_READERS.has(basename(script || '')) && !flag(/^(-e|--eval|-p|--print)$/) ? add('read', `node ${basename(script)}`) : add('unknown', 'node');
      } else if (READERS.has(cmd)) add('read', cmd);
      else add('unknown', cmd);
    }
    if (mentions.length) (READERS.has(cmd) && !['awk', 'jq'].includes(cmd)) ? add('read', cmd) : add('unknown', `${cmd}, with the ledger's name inside a longer argument`);
    if ((cmd === 'rm' || cmd === 'mv') && args.some((a) => m.dir(a))) add('rewrite', `${cmd} of the ledger's directory`);
  }
  found.sort((a, b) => RANK[b.kind] - RANK[a.kind]);
  return { event: found[0] ? { ...found[0], text } : null, docs };
}

// Every simple command of `command` that touches the ledger, classified.
export function classifyCommand(command, m) {
  const events = [];
  // Lift here-documents out: a body is data, not commands.
  const docs = [];
  const kept = [];
  const lines = String(command).split('\n');
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    const tags = [...l.matchAll(/(?<!<)<<(?!<)(-?)\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/g)];
    let last = i;
    for (const tag of tags) {
      const body = [];
      let j = last + 1;
      for (; j < lines.length; j++) { if ((tag[1] ? lines[j].replace(/^\t+/, '') : lines[j]) === tag[3]) break; body.push(lines[j]); }
      docs.push(body.join('\n'));
      l = l.replace(tag[0], ` \u0001${docs.length - 1}\u0001 `);
      last = j;
    }
    kept.push(l);
    i = last;
  }
  const queue = [kept.join('\n')];
  const all = [];
  while (queue.length) {
    const nested = [];
    all.push(...tokenise(queue.shift(), nested));
    queue.push(...nested);
  }
  // Variables assigned in this command stand for their values where they are used.
  const vars = new Map();
  const expand = (v) => v.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name) => (vars.has(name) ? vars.get(name) : whole));
  for (const seg of all) {
    const words = seg.filter((t) => t.t === 'word').map((t) => t.v).filter((v) => !['export', 'local', 'readonly', 'declare'].includes(v));
    if (words.length && seg.every((t) => t.t === 'word') && words.every((v) => ASSIGNMENT.test(v))) for (const v of words) vars.set(v.slice(0, v.indexOf('=')), expand(v.slice(v.indexOf('=') + 1)));
  }
  const owners = new Map();
  for (const seg of all) {
    const { event, docs: owned } = classifySegment(seg, m, expand);
    if (event) events.push(event);
    for (const d of owned) owners.set(d, event);
  }
  docs.forEach((body, d) => {
    const owner = owners.get(d);
    if (m.inText(body) && !(owner && owner.kind === 'append')) events.push({ kind: 'unknown', form: 'a here-document that names the ledger and is not appended to it', text: body });
  });
  return events;
}

// One tool call, classified against the ledger. Returns [] when it does not touch it.
export function classifyCall(call, m) {
  const input = call.input;
  const result = call.result;
  if (call.tool === 'Bash') return typeof input.command === 'string' ? classifyCommand(input.command, m) : [];
  if (call.tool === 'Write' || call.tool === 'Edit') {
    if (!m.file(input.file_path ?? '')) return [];
    const text = String(input.file_path);
    if (!result) return [{ kind: 'unknown', form: `${call.tool}, with no result recorded: the audit cannot tell whether it landed`, text }];
    if (result.is_error) return [{ kind: 'refused', form: `${call.tool}, refused by the host`, text }];
    if (call.tool === 'Edit') return [{ kind: 'rewrite', form: 'Edit', text }];
    if (/^File created successfully/.test(result.text)) return [{ kind: 'create', form: 'Write, creating the file', text }];
    if (/has been updated/.test(result.text)) return [{ kind: 'rewrite', form: 'Write over an existing ledger', text }];
    return [{ kind: 'unknown', form: 'Write, with a result the parser does not know', text }];
  }
  const paths = Object.values(input).filter((v) => typeof v === 'string' && m.file(v));
  if (!paths.length) return [];
  if (['Read', 'Grep', 'Glob'].includes(call.tool)) return [{ kind: 'read', form: call.tool, text: paths[0] }];
  return [{ kind: 'unknown', form: `the tool ${call.tool}, which the audit does not know, called on the ledger's path`, text: paths[0] }];
}

// ---- what a Read handed over ------------------------------------------------------------
// Measured on Claude Code 2.1.333: a Read's result is one line per
// newline-separated piece of the file, `N<tab>text`, numbered from the offset
// given. Nothing in a worker's transcript says how many lines the file has, so
// a read cut short and a whole read differ only in which lines arrived. Whether
// an actor was handed a whole file is therefore decided against the file's
// bytes, never from the result alone.
const EMPTY_FILE_RESULT = '<system-reminder>Warning: the file exists but the contents are empty.</system-reminder>';
const NUMBERED = /^\s*(\d+)\t([\s\S]*)$/;

// Every path one transcript's Read calls name, with the lines they returned.
export function readsOf(transcript) {
  const files = new Map();
  for (const call of transcript.calls) {
    if (call.tool !== 'Read' || typeof call.input.file_path !== 'string') continue;
    const path = resolve(call.cwd || transcript.cwd || '/', call.input.file_path);
    if (!files.has(path)) files.set(path, { path, calls: 0, results: [], empty: false, refused: 0, pending: 0, other: 0 });
    const e = files.get(path);
    e.calls++;
    if (!call.result) { e.pending++; continue; }
    if (call.result.is_error) { e.refused++; continue; }
    if (call.result.text === EMPTY_FILE_RESULT) { e.empty = true; continue; }
    const parsed = call.result.text.split('\n').map((l) => l.match(NUMBERED));
    if (!call.result.text || parsed.some((m) => !m)) { e.other++; continue; }
    e.results.push(new Map(parsed.map((m) => [Number(m[1]), m[2]])));
  }
  return files;
}

// One actor's reads of one path, judged against the bytes the file has now.
//   whole     every line of the file was returned, across however many calls, and each matches
//   partial   every call matches the file, and some lines were never returned
//   differs   a call returned text the file does not have at that line now, and the calls that do
//             match do not cover the file: it changed after the read, or the host altered the text
//   unjudged  a result the parser cannot read as numbered lines
//   none      no read returned a line (refused, cut off, or never made)
// Only `whole` counts. A call is used only when every line it returned is the file's line at
// that number, so a read made before the file changed adds nothing and takes nothing away.
// The host drops the carriage return of a CRLF line, so the file is compared with CRLF read as LF.
export function judgeRead(entry, bytes) {
  const want = bytes.toString('utf8').replace(/\r\n/g, '\n').split('\n');
  const total = bytes.length ? want.length : 0;
  if (!entry) return { status: 'none', reason: 'no Read of it in the transcript', lines_read: 0, lines_total: total, calls: 0 };
  const matches = (lines) => [...lines].every(([n, text]) => n >= 1 && n <= total && want[n - 1] === text);
  const good = entry.results.filter(matches);
  const stale = entry.results.length - good.length;
  const base = { lines_read: new Set(good.flatMap((lines) => [...lines.keys()])).size, lines_total: total, calls: entry.calls };
  if (!bytes.length && entry.empty) return { status: 'whole', ...base };
  if (bytes.length && base.lines_read === total) return { status: 'whole', ...base };
  if (stale) return { status: 'differs', reason: `${stale} of its ${entry.results.length} Read call(s) returned text the file does not have at those lines now`, ...base };
  if (base.lines_read) return { status: 'partial', ...base };
  if (entry.empty) return { status: 'differs', reason: 'the host called the file empty and it has bytes now', ...base };
  if (entry.other) return { status: 'unjudged', reason: 'a result that is not numbered lines throughout: an image, or text with a note from the host', ...base };
  return { status: 'none', reason: entry.refused ? 'every Read of it was refused by the host' : 'a Read of it has no recorded result', ...base };
}

function relativeIn(roots, path) {
  for (const root of roots) {
    const rel = relative(root, path);
    if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return rel.split(sep).join('/');
  }
  return null;
}

// Reads per actor, the files each worker lists as examined, and the skill each lens needed.
// `info` maps a worker to what its replies declared: lenses, listed files, records.
function deriveCoverage({ sessions, info, ledger, repo, skills, recordedRoot, unverified }) {
  const repoRoot = resolve(repo);
  const skillsDir = resolve(skills || join(repoRoot, '.claude', 'skills'));
  const roots = recordedRoot ? [resolve(recordedRoot)] : [...new Set([repoRoot, ...sessions.map((s) => s.main.cwd).filter(Boolean).map((p) => resolve(p))])];
  const cache = new Map();
  const bytesOf = (rel) => {
    if (!cache.has(rel)) { const p = join(repoRoot, rel); cache.set(rel, existsSync(p) && statSync(p).isFile() ? readFileSync(p) : null); }
    return cache.get(rel);
  };
  const actors = [];
  const reads = [];
  const overclaimed = [];
  const notReceived = [];
  const skillRows = [];
  const all = [];
  for (const session of sessions) {
    all.push({ actor: 'main', agent_type: null, session: session.id, transcript: session.main, worker: null });
    for (const w of session.workers) all.push({ actor: w.agent_id, agent_type: w.agent_type, session: session.id, transcript: w.transcript, worker: w });
  }
  for (const a of all) {
    a.where = a.worker ? `worker ${a.actor} (${a.agent_type})` : 'the session';
    a.entries = a.transcript ? readsOf(a.transcript) : new Map();
    a.judged = new Map();
    for (const e of a.entries.values()) {
      const rel = relativeIn(roots, e.path);
      if (rel === null) continue;
      const bytes = bytesOf(rel);
      const j = bytes === null
        ? { status: 'unjudged', reason: 'the file is not in the repository now', lines_read: 0, lines_total: null, calls: e.calls }
        : { ...judgeRead(e, bytes), sha256: sha256(bytes) };
      if (!a.judged.has(rel) || j.status === 'whole') a.judged.set(rel, j);
    }
    const files = [...a.judged.keys()].sort();
    const declared = a.worker ? info.get(a.worker) : null;
    actors.push({
      actor: a.actor, agent_type: a.agent_type, session: a.session, has_transcript: Boolean(a.transcript), lenses: declared ? [...declared.lenses].sort() : [],
      files_examined: files.filter((f) => a.judged.get(f).status === 'whole'),
      files_partial: files.filter((f) => a.judged.get(f).status === 'partial').map((f) => ({ file: f, lines_read: a.judged.get(f).lines_read, lines_total: a.judged.get(f).lines_total })),
      files_unjudged: files.filter((f) => ['differs', 'unjudged'].includes(a.judged.get(f).status)).map((f) => ({ file: f, status: a.judged.get(f).status, reason: a.judged.get(f).reason })),
    });
    for (const f of files) {
      const j = a.judged.get(f);
      if (j.status !== 'none') reads.push({ actor: a.actor, session: a.session, file: f, status: j.status, sha256: j.sha256 ?? null, lines_read: j.lines_read, lines_total: j.lines_total, calls: j.calls, ...(j.reason ? { reason: j.reason } : {}) });
    }

    // What a worker lists as examined, against what the host recorded it was handed.
    if (!declared) continue;
    if (a.agent_type === LENS_WORKER && declared.replied && !declared.coverage) unverified.push({ reason: 'the reply of a lens worker holds no coverage record the audit can read: the files it counts as examined cannot be checked', where: a.where });
    let unchecked = false;
    for (const claim of [...new Set(declared.claims)]) {
      const rel = isAbsolute(claim) ? relativeIn(roots, resolve(claim)) : relativeIn([repoRoot], resolve(repoRoot, claim));
      if (rel === null || bytesOf(rel) === null) { unverified.push({ reason: `the worker lists ${claim} under files_examined, which is not a file of the repository: the claim cannot be judged`, where: a.where }); continue; }
      if (!a.transcript) { unchecked = true; continue; }
      const j = a.judged.get(rel) || judgeRead(null, bytesOf(rel));
      if (j.status === 'whole') continue;
      if (j.status === 'partial') overclaimed.push({ worker: a.actor, agent_type: a.agent_type, session: a.session, file: rel, status: 'partial', lines_read: j.lines_read, lines_total: j.lines_total, reason: `its Read calls returned ${j.lines_read} of ${j.lines_total} lines` });
      else if (j.status === 'none') overclaimed.push({ worker: a.actor, agent_type: a.agent_type, session: a.session, file: rel, status: 'not read', lines_read: 0, lines_total: j.lines_total, reason: j.reason });
      else if (j.status === 'differs') unverified.push({ reason: `the worker lists ${rel} under files_examined and what it was handed is not the file now on disk (${j.reason}): the read cannot be judged`, where: a.where });
      else unverified.push({ reason: `the worker lists ${rel} under files_examined and its read cannot be judged (${j.reason})`, where: a.where });
    }
    if (unchecked) unverified.push({ reason: 'the worker lists files under files_examined and has no transcript of its own: its reads cannot be checked', where: a.where });
  }

  // Whether one actor received one lens's SKILL.md. The text decides, not the path it was read from.
  const skillCheck = (lens, a, prompt) => {
    const row = { lens, actor: a.actor, agent_type: a.agent_type, session: a.session, received: null, route: null, reason: null };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(lens)) return { row, cannot: `"${lens}" is not the name of a skill directory` };
    const path = join(skillsDir, lens, 'SKILL.md');
    if (!existsSync(path) || !statSync(path).isFile()) return { row, cannot: `the lens's SKILL.md is not at ${path}: the audit cannot tell what the actor should have received (--skills names another directory)` };
    const bytes = readFileSync(path);
    const text = bytes.toString('utf8').replace(/\r\n/g, '\n').trim();
    const results = [...a.entries.values()].filter((e) => e.path.endsWith(`/${lens}/SKILL.md`)).map((e) => judgeRead(e, bytes));
    if (results.some((j) => j.status === 'whole')) return { row: { ...row, received: true, route: 'read' } };
    if (text && typeof prompt === 'string' && prompt.replace(/\r\n/g, '\n').includes(text)) return { row: { ...row, received: true, route: 'prompt' } };
    if (!a.transcript) return { row, cannot: 'it has no transcript of its own, so whether it read the SKILL.md cannot be told' };
    const off = results.find((j) => j.status === 'differs' || j.status === 'unjudged');
    if (off) return { row, cannot: `what it read is not the SKILL.md now on disk (${off.reason})` };
    const part = results.find((j) => j.status === 'partial');
    const reason = part ? `it read the SKILL.md in part (${part.lines_read} of ${part.lines_total} lines)`
      : typeof prompt === 'string' && prompt.includes(`${lens}/SKILL.md`) ? 'its prompt names the path and does not hold the text, and it made no Read of the file'
        : 'it made no Read of the file and its prompt does not hold the text';
    return { row: { ...row, received: false, reason }, missing: reason };
  };
  const tied = new Set();
  let untied = false;
  for (const a of all) {
    const declared = a.worker ? info.get(a.worker) : null;
    if (!declared || !declared.replied || a.agent_type === VERIFIER_WORKER) continue;
    const prompt = (a.transcript && a.transcript.first_prompt) ?? (a.worker.spawn && typeof a.worker.spawn.input.prompt === 'string' ? a.worker.spawn.input.prompt : null);
    let lenses = [...declared.lenses].sort();
    // A lens worker that returned no finding is tied by the path its prompt told it to read. For any
    // other worker a path in the prompt proves nothing: prompts name skills for many reasons.
    if (!lenses.length && prompt && a.agent_type === LENS_WORKER) lenses = [...new Set([...prompt.matchAll(/skills\/([A-Za-z0-9._-]+)\/SKILL\.md/g)].map((m) => m[1]))].sort();
    if (!lenses.length) {
      untied = true;
      if (a.agent_type === LENS_WORKER) unverified.push({ reason: 'a lens worker replied and neither its reply nor its prompt says which lens it ran: the audit cannot tell which SKILL.md it needed', where: a.where });
      continue;
    }
    for (const lens of lenses) {
      tied.add(lens);
      const { row, cannot, missing } = skillCheck(lens, a, prompt);
      skillRows.push(cannot ? { ...row, reason: cannot } : row);
      if (cannot) unverified.push({ reason: `${a.where} ran ${lens}: ${cannot}`, where: a.where });
      if (missing) notReceived.push({ lens, actor: a.actor, agent_type: a.agent_type, session: a.session, reason: missing });
    }
  }
  // A lens with findings in the ledger that no worker returned was run by the session itself.
  const mains = all.filter((a) => !a.worker);
  for (const lens of [...new Set(ledger.map((l) => l.record.lens).filter((x) => typeof x === 'string'))].sort()) {
    if (tied.has(lens) || !mains.length) continue;
    const checks = mains.map((a) => skillCheck(lens, a, null));
    const got = checks.find((c) => c.row.received === true);
    const first = checks[0];
    if (got) skillRows.push(got.row);
    else if (untied) { skillRows.push({ ...first.row, reason: 'a worker replied whose lens could not be told' }); unverified.push({ reason: `the ledger holds ${lens} findings, no reply carries that lens, and a worker replied whose lens could not be told: the audit cannot tell who ran it`, where: 'the session' }); }
    else if (first.cannot) { skillRows.push({ ...first.row, reason: first.cannot }); unverified.push({ reason: `the session ran ${lens}: ${first.cannot}`, where: 'the session' }); }
    else {
      const reason = `no worker returned findings for this lens, so the session ran it, and ${first.missing}`;
      skillRows.push({ ...first.row, reason });
      notReceived.push({ lens, actor: 'main', agent_type: null, session: first.row.session, reason });
    }
  }
  return { coverage: { repo: repoRoot, skills_dir: skillsDir, recorded_roots: roots, actors, reads, skills: skillRows }, overclaimed, notReceived };
}

// ---- the audit ---------------------------------------------------------------------------
export function auditTranscripts({ transcripts, ledger: ledgerPath, report: reportPath, repo, skills, recordedRoot }) {
  const unverified = [];
  const { sessions, problems } = loadSessions(transcripts);
  unverified.push(...problems);

  // The ledger, and the report when there is one.
  let ledgerInfo = { path: ledgerPath, sha256: null, lines: 0 };
  const ledger = [];
  const ledgerRead = existsSync(ledgerPath) && statSync(ledgerPath).isFile();
  if (!ledgerRead) unverified.push({ reason: 'the ledger cannot be read: no such file', where: ledgerPath });
  else {
    const bytes = readFileSync(ledgerPath);
    const lines = bytes.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    ledgerInfo = { path: ledgerPath, sha256: sha256(bytes), lines: lines.length };
    lines.forEach((l, i) => {
      const parsed = tryParse(l);
      if (parsed.ok && isObject(parsed.value)) ledger.push({ line: i + 1, record: parsed.value, id: parsed.value.id, canon: canonical(parsed.value), used: false });
      else unverified.push({ reason: `ledger line ${i + 1} is not a JSON object`, where: ledgerPath, text: l });
    });
  }
  let report = null;
  let reportInfo = null;
  if (reportPath && existsSync(reportPath)) {
    const bytes = readFileSync(reportPath);
    const parsed = tryParse(bytes.toString('utf8'));
    if (parsed.ok && isObject(parsed.value)) { report = parsed.value; reportInfo = { path: reportPath, sha256: sha256(bytes) }; }
    else unverified.push({ reason: 'report.json is not a JSON object: dispositions cannot be read', where: reportPath });
  }
  const dispositions = new Map();
  if (report) {
    const put = (id, d) => { if (typeof id === 'string') dispositions.set(id, [...(dispositions.get(id) || []), d]); };
    for (const f of Array.isArray(report.findings) ? report.findings : []) {
      if (!isObject(f)) continue;
      put(f.id, 'reported');
      for (const mid of (isObject(f.dedup) && Array.isArray(f.dedup.merged_from)) ? f.dedup.merged_from : []) put(mid, 'merged');
    }
    for (const d of Array.isArray(report.dropped) ? report.dropped : []) if (isObject(d)) put(d.id, 'dropped');
  }

  // What each worker returned.
  const workers = [];
  const returned = new Map(); // canonical record -> entry
  const mentioned = [];
  const info = new Map(); // worker -> the lenses, the listed files and the records its replies declared
  for (const session of sessions) {
    for (const w of session.workers) {
      const where = `worker ${w.agent_id} (${w.agent_type})`;
      let records = 0;
      let blocks = 0;
      const declared = { lenses: new Set(), claims: [], coverage: 0, replied: w.replies.length > 0 };
      info.set(w, declared);
      for (const reply of w.replies) {
        const parsed = parseReply(reply.text);
        blocks += parsed.jsonl_blocks;
        for (const r of parsed.records) if (typeof r.record.lens === 'string' && r.record.lens) declared.lenses.add(r.record.lens);
        for (const c of parsed.coverage) {
          declared.coverage++;
          if (typeof c.lens === 'string' && c.lens) declared.lenses.add(c.lens);
          for (const f of c.files_examined) if (typeof f === 'string' && f.trim()) declared.claims.push(f.trim());
        }
        for (const p of parsed.problems) unverified.push({ reason: p.reason, where, text: p.text });
        for (const r of parsed.records) {
          const canon = canonical(r.record);
          if (!returned.has(canon)) returned.set(canon, { id: r.id, record: r.record, canon, text: r.text, workers: [], agent_type: w.agent_type, session: session.id });
          const entry = returned.get(canon);
          if (!entry.workers.includes(w.agent_id)) { entry.workers.push(w.agent_id); records++; }
        }
        mentioned.push({ where, ids: parsed.mentioned });
      }
      // A reply that holds no block cannot be told from a reply with findings in prose.
      if (w.replies.length && !blocks && !records && w.agent_type !== VERIFIER_WORKER) {
        const reason = w.agent_type === LENS_WORKER
          ? 'the reply of a lens worker holds no jsonl block: the audit cannot tell what it returned'
          : `a worker of type ${w.agent_type} returned no jsonl block and no finding record: the audit cannot tell whether it ran a lens`;
        unverified.push({ reason, where, text: w.replies[w.replies.length - 1].text });
      }
      workers.push({ agent_id: w.agent_id, agent_type: w.agent_type, session: session.id, finished: w.finished, has_transcript: Boolean(w.transcript), replies: w.replies.length, records });
    }
  }

  // Match each returned record to one ledger line: the whole record, then the
  // record apart from its id, then the id, then the title and issue.
  const entries = [...returned.values()];
  const apartFromId = (record) => { const { id, ...rest } = record; return canonical(rest); };
  const textKey = (record) => {
    const norm = (s) => (typeof s === 'string' ? s.toLowerCase().replace(/\s+/g, ' ').trim() : '');
    return norm(record.title) && norm(record.issue) ? `${norm(record.title)}\n${norm(record.issue)}` : null;
  };
  const passes = [
    ['record', (e, l) => l.canon === e.canon],
    ['renumbered', (e, l) => apartFromId(l.record) === apartFromId(e.record)],
    ['id', (e, l) => l.id === e.id],
    ['text', (e, l) => textKey(e.record) !== null && textKey(l.record) === textKey(e.record)],
  ];
  for (const [name, same] of passes) {
    for (const e of entries) {
      if (e.match) continue;
      const hit = ledger.find((l) => !l.used && same(e, l));
      if (hit) { hit.used = true; e.match = name; e.ledger = hit; }
    }
  }
  const lost = [];
  const altered = [];
  const undisposed = [];
  const returnedOut = [];
  // With no ledger to compare against, nothing can be called lost.
  for (const e of ledgerRead ? entries : []) {
    const row = { id: e.id, workers: e.workers, agent_type: e.agent_type, match: e.match || null, ledger_id: e.ledger ? e.ledger.id ?? null : null, ledger_line: e.ledger ? e.ledger.line : null, disposition: null };
    if (!e.match) lost.push({ id: e.id, worker: e.workers[0], workers: e.workers, agent_type: e.agent_type, session: e.session, text: e.text });
    else {
      if (e.match === 'id' || e.match === 'text') {
        const keys = [...new Set([...Object.keys(e.record), ...Object.keys(e.ledger.record)])].sort();
        const differs = keys.filter((k) => canonical(e.record[k]) !== canonical(e.ledger.record[k]));
        altered.push({ id: e.id, ledger_id: row.ledger_id, ledger_line: row.ledger_line, worker: e.workers[0], differs, text: e.text });
      }
      if (report) {
        const d = dispositions.get(row.ledger_id) || [];
        row.disposition = d.length ? d.join('+') : 'none';
        if (!d.length) undisposed.push({ id: e.id, ledger_id: row.ledger_id, ledger_line: row.ledger_line, worker: e.workers[0] });
      }
    }
    returnedOut.push(row);
  }
  // An id a reply names that no record carries and the ledger does not hold.
  const known = new Set([...entries.map((e) => e.id), ...ledger.map((l) => l.id).filter((id) => typeof id === 'string')]);
  const prefixes = new Set([...known].map((id) => id.replace(/-\d+$/, '')));
  for (const { where, ids } of mentioned) {
    for (const id of ids) {
      if (!known.has(id) && prefixes.has(id.replace(/-\d+$/, ''))) unverified.push({ reason: `the reply names ${id}, which no record of any reply carries and the ledger does not hold`, where });
    }
  }

  // Every call that touched the ledger, in the order it was made.
  const m = ledgerMatcher(ledgerPath);
  const touched = [];
  let order = 0;
  for (const session of sessions) {
    const actors = [{ actor: 'main', agent_type: null, transcript: session.main }, ...session.workers.filter((w) => w.transcript).map((w) => ({ actor: w.agent_id, agent_type: w.agent_type, transcript: w.transcript }))];
    for (const a of actors) {
      for (const call of a.transcript.calls) {
        for (const event of classifyCall(call, m)) touched.push({ ...event, tool: call.tool, actor: a.actor, agent_type: a.agent_type, session: session.id, tool_use_id: call.id, timestamp: call.timestamp, order: order++ });
      }
    }
  }
  touched.sort((a, b) => (a.timestamp && b.timestamp && a.timestamp !== b.timestamp ? (a.timestamp < b.timestamp ? -1 : 1) : a.order - b.order));
  let writes = 0;
  for (const t of touched) {
    if (t.kind === 'create' && writes) { t.kind = 'rewrite'; t.form = 'Write, which created the ledger again after an earlier write: it was removed in between'; }
    if (['create', 'append', 'rewrite'].includes(t.kind)) writes++;
  }
  const strip = ({ order: _, ...rest }) => rest;
  const ledgerWrites = touched.filter((t) => ['create', 'append', 'rewrite'].includes(t.kind)).map(strip);
  const nonAppend = touched.filter((t) => t.kind === 'rewrite').map(strip);
  for (const t of touched.filter((x) => x.kind === 'unknown')) {
    unverified.push({ reason: `${t.tool} names the ledger and is neither an append, a read nor a rewrite the audit recognises (${t.form})`, where: `${t.actor === 'main' ? 'the session' : `worker ${t.actor}`}, call ${t.tool_use_id}`, text: t.text });
  }

  // With the repository given: what each actor was handed, and each lens's skill.
  let derived = { coverage: null, overclaimed: [], notReceived: [] };
  if (repo != null) {
    if (existsSync(repo) && statSync(repo).isDirectory()) derived = deriveCoverage({ sessions, info, ledger, repo, skills, recordedRoot, unverified });
    else unverified.push({ reason: 'the repository cannot be read: no such directory, so no read was judged', where: repo });
  }

  const violations = lost.length + undisposed.length + nonAppend.length + derived.overclaimed.length + derived.notReceived.length;
  const verdict = violations ? 'violations' : unverified.length ? 'unverified' : 'clean';
  const files = sessions.flatMap((s) => [{ ...s.main, kind: 'session' }, ...s.workers.filter((w) => w.transcript).map((w) => ({ ...w.transcript, kind: 'worker', agent_type: w.agent_type }))]);
  return {
    format_version: FORMAT_VERSION, tool: 'audit-transcript', verdict, exit_code: violations ? 1 : unverified.length ? 2 : 0,
    known_versions: KNOWN_VERSIONS,
    claude_code_versions: [...new Set(files.flatMap((f) => f.versions))].sort(),
    transcripts: files.map((f) => ({ path: f.path, sha256: f.sha256, records: f.records, kind: f.kind, ...(f.kind === 'worker' ? { agent_id: f.agent_id, agent_type: f.agent_type } : {}) })),
    ledger: ledgerInfo, report: reportInfo,
    workers, returned: returnedOut, lost, undisposed, altered,
    ledger_writes: ledgerWrites, non_append_writes: nonAppend,
    coverage: derived.coverage, overclaimed: derived.overclaimed, skills_not_received: derived.notReceived, unverified,
  };
}

// ---- command line ----------------------------------------------------------------------------
function parseArgs(argv) {
  const out = { transcripts: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { out.json = true; continue; }
    const key = { '--transcripts': 'transcripts', '--audit-dir': 'auditDir', '--ledger': 'ledger', '--report': 'report', '--out': 'out', '--repo': 'repo', '--skills': 'skills', '--recorded-root': 'recordedRoot' }[a];
    if (!key) throw new Error(`unknown option ${a}`);
    if (argv[i + 1] == null || argv[i + 1].startsWith('--')) throw new Error(`${a} requires a path`);
    if (key === 'transcripts') out.transcripts.push(argv[++i]);
    else if (out[key]) throw new Error(`duplicate option ${a}`);
    else out[key] = argv[++i];
  }
  if (!out.transcripts.length) throw new Error('--transcripts is required: the script does not guess where the host keeps them');
  if (out.auditDir && (out.ledger || out.report)) throw new Error('use --audit-dir OR --ledger/--report');
  if (out.auditDir) { out.ledger = join(out.auditDir, 'raw-findings.jsonl'); out.report = join(out.auditDir, 'report.json'); }
  if (!out.ledger) throw new Error('supply --audit-dir or --ledger');
  if ((out.skills || out.recordedRoot) && !out.repo) throw new Error('--skills and --recorded-root need --repo: without the repository no read is judged');
  return out;
}

function print(result) {
  const rule = '─'.repeat(70);
  const short = (s) => String(s).replace(/\s+/g, ' ');
  console.log(rule);
  console.log('production-audit transcript audit');
  console.log(`  transcripts: ${result.transcripts.filter((t) => t.kind === 'session').length} session(s), ${result.workers.length} worker(s), Claude Code ${result.claude_code_versions.join(', ') || 'version not recorded'}`);
  console.log(`  ledger:      ${result.ledger.path}  (${result.ledger.lines} line(s))`);
  console.log(`  returned:    ${result.returned.length} finding(s) across the workers' replies`);
  console.log(result.coverage
    ? `  reads:       judged against ${result.coverage.repo}: ${result.coverage.reads.filter((r) => r.status === 'whole').length} whole, ${result.coverage.reads.filter((r) => r.status !== 'whole').length} not, across ${result.coverage.actors.length} actor(s)`
    : '  reads:       not judged (no --repo given: no read is counted as whole and no SKILL.md receipt is checked)');
  console.log(rule);
  for (const l of result.lost) console.log(`\n✖  LOST  ${l.id}, returned by worker ${l.worker} (${l.agent_type}), is not in the ledger. As returned:\n   ${l.text}`);
  for (const u of result.undisposed) console.log(`\n✖  NO DISPOSITION  ${u.id} is ledger line ${u.ledger_line} (${u.ledger_id}) and the report neither reports, merges nor drops it`);
  for (const w of result.non_append_writes) console.log(`\n✖  LEDGER WRITE  ${w.form}, by ${w.actor === 'main' ? 'the session' : `worker ${w.actor}`} (${w.tool}):\n   ${short(w.text)}`);
  for (const o of result.overclaimed) console.log(`\n✖  NOT READ WHOLE  worker ${o.worker} (${o.agent_type}) lists ${o.file} under files_examined: ${o.reason}`);
  for (const k of result.skills_not_received) console.log(`\n✖  SKILL NOT RECEIVED  ${k.lens}: ${k.actor === 'main' ? 'the session' : `worker ${k.actor} (${k.agent_type})`} never received ${k.lens}/SKILL.md: ${k.reason}`);
  for (const a of result.altered) console.log(`\n⚠  ALTERED  ${a.id} is ledger line ${a.ledger_line} (${a.ledger_id}) and differs from the record returned in: ${a.differs.join(', ')}`);
  for (const u of result.unverified) console.log(`\n?  UNVERIFIED  ${u.reason}${u.where ? `  [${u.where}]` : ''}${u.text ? `\n   ${short(u.text)}` : ''}`);
  const tally = `${result.lost.length} lost, ${result.undisposed.length} without a disposition, ${result.non_append_writes.length} ledger write(s) that were not appends, ${result.coverage ? `${result.overclaimed.length} file(s) listed as examined and not read whole, ${result.skills_not_received.length} lens(es) whose skill was not received, ` : ''}${result.unverified.length} unverified`;
  console.log(`\n${rule}`);
  if (result.verdict === 'clean') console.log(`✔  clean: every returned finding is in the ledger and every ledger write was an append (${result.ledger_writes.length} write(s)).${result.coverage ? ' Every file a worker lists as examined was read whole by that worker, and every lens\'s skill reached the actor that ran it.' : ''}`);
  else if (result.verdict === 'violations') console.log(`✖  violations: ${tally}.`);
  else console.log(`?  unverified: the audit could not judge and reports nothing as clean: ${tally}.`);
  console.log(rule);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) {
    console.error(`input: ${e.message}\nusage: node audit-transcript.mjs --transcripts <session.jsonl | directory> (--audit-dir <dir> | --ledger <file> [--report <file>]) [--repo <dir> [--skills <dir>] [--recorded-root <path>]] [--out <file>] [--json]`);
    process.exit(2);
  }
  try {
    const result = auditTranscripts({ transcripts: args.transcripts, ledger: args.ledger, report: args.report, repo: args.repo, skills: args.skills, recordedRoot: args.recordedRoot });
    if (args.out) writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else print(result);
    process.exitCode = result.exit_code;
  } catch (e) {
    // A fault in the script is not a finding about the audit: it could not judge.
    console.error(`unverified: the transcript audit stopped before it finished (${e.message})`);
    process.exitCode = 2;
  }
}
