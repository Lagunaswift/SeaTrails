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
// production-audit integrity harness
// -----------------------------------------------------------------------------
// Validates an audit's raw-findings ledger + final report against the invariants
// that make the audit trustworthy. This is the forcing function: the rules in
// verification-and-severity.md, finding-schema.md, and report-format.md stop
// being things an agent can *claim* to have followed and become things a script
// *checks*.
//
// Pure Node, zero dependencies. Runs in any repo with Node 16+.
//
// Usage:
//   node audit-check.mjs <audit-dir>  [--repo <path>] [--transcript-audit <file>] [--json]
//   node audit-check.mjs --ledger <path.jsonl> --report <path.json>  [--repo <path>] [--json]
//
//   --transcript-audit <file>  the output of audit-transcript.mjs for this ledger.
//     Without it the transcripts are not audited, and the ledger is taken as given.
//
//   <audit-dir> must contain:
//     raw-findings.jsonl   one finding JSON per line (the pre-merge raw set)
//     report.json          { scope, coverage, reconciliation, findings:[...], dropped:[...] }
//
// Exit codes:
//   0  all hard invariants hold (warnings may still print)
//   1  at least one hard FAILURE — the audit is NOT trustworthy as-is
//   2  bad input / could not run
// =============================================================================

import { readFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, relative, isAbsolute, win32 } from 'node:path';
import process from 'node:process';
import { checkAssurance } from './assurance.mjs';
import { checkObservations, claimsObservations, BASES } from './observation.mjs';

const LENSES = new Set([
  'code-audit', 'ai-saas-security', 'scaling-audit', 'release-and-ops', 'data-privacy',
  'frontend-robustness', 'performance', 'accessibility',
  'email-deliverability', 'soc2-compliance', 'adversary-emulation', 'seo-discoverability',
  'mobile-and-responsive', 'analytics-and-instrumentation', 'internationalisation', 'anti-slop-writing',
  'code-quality', 'dependency-audit', 'infrastructure-config', 'impeccable-audit', 'taste-audit',
]);
const CATEGORIES = new Set([
  'security', 'correctness', 'scaling', 'ops', 'privacy', 'performance', 'accessibility',
  'email', 'frontend', 'seo', 'mobile', 'analytics', 'i18n', 'compliance', 'attack-path', 'design-aesthetic', 'content',
  'code-quality', 'supply-chain', 'infrastructure',
]);
const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
const SEV_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
const CONFIDENCE = new Set(['factual', 'reasoning']);
const VSTATUS = new Set(['unverified', 'verified', 'refuted', 'capped']);
const ID_RE = /^[A-Z0-9]+-\d{3,}$/;
const OBSERVATION_ID = /^OBS-\d{3,}$/;
// "Real evidence" must reference code: a file:line, or a backtick-quoted span.
const EVIDENCE_LOC = /[\w./\\-]+:\d+/;
const EVIDENCE_CODE = /`[^`]+`/;

// Which categories each lens may legitimately own (primary dimension). A finding
// whose category falls outside its lens's set is a mis-binning — the channel an
// adversary used to hide a critical IDOR under category "analytics".
const LENS_CATEGORIES = {
  // accessibility: pass 6 surfaces real access barriers (keyboard traps,
  // unlabelled controls); by consequence routing they are `accessibility` at
  // full severity — the same grant frontend-robustness and mobile-and-responsive
  // carry. lens-registry.md's code-audit entry promises this routing.
  'code-audit': ['security', 'correctness', 'frontend', 'performance', 'design-aesthetic', 'accessibility'],
  'ai-saas-security': ['security', 'privacy'],
  'scaling-audit': ['scaling', 'ops', 'performance', 'correctness'],
  'release-and-ops': ['ops', 'security'],
  'data-privacy': ['privacy', 'compliance', 'security'],
  'frontend-robustness': ['frontend', 'correctness', 'accessibility'],
  'performance': ['performance'],
  'accessibility': ['accessibility', 'frontend'],
  'email-deliverability': ['email', 'ops'],
  'soc2-compliance': ['compliance', 'security', 'privacy'],
  'adversary-emulation': ['attack-path', 'security'],
  'seo-discoverability': ['seo'],
  'mobile-and-responsive': ['mobile', 'frontend', 'accessibility'],
  'analytics-and-instrumentation': ['analytics', 'privacy'],
  'internationalisation': ['i18n'],
  'anti-slop-writing': ['content'],
  'code-quality': ['code-quality', 'correctness', 'security'],
  'dependency-audit': ['supply-chain', 'security'],
  'infrastructure-config': ['infrastructure', 'security', 'ops'],
  'impeccable-audit': ['design-aesthetic', 'frontend', 'accessibility'],
  'taste-audit': ['design-aesthetic'],
};
// Which id prefixes each lens may use (from finding-schema.md's prefix table).
const LENS_PREFIXES = {
  'code-audit': ['SEC', 'COR', 'DBG', 'TST', 'STR', 'UIUX'],
  'ai-saas-security': ['AI'],
  'scaling-audit': ['SCALE'],
  'release-and-ops': ['OPS'],
  'data-privacy': ['PRIV'],
  'frontend-robustness': ['FE'],
  'performance': ['PERF'],
  'accessibility': ['A11Y'],
  'email-deliverability': ['EMAIL'],
  'soc2-compliance': ['SOC2'],
  'adversary-emulation': ['CHAIN'],
  'seo-discoverability': ['SEO'],
  'mobile-and-responsive': ['MOB'],
  'analytics-and-instrumentation': ['ANL'],
  'internationalisation': ['I18N'],
  'anti-slop-writing': ['COPY'],
  'code-quality': ['QUAL'],
  'dependency-audit': ['DEP'],
  'infrastructure-config': ['INFRA'],
  'impeccable-audit': ['IMP'],
  'taste-audit': ['TASTE'],
};

const failures = [];
const warnings = [];
const fail = (m) => failures.push(m);
const warn = (m) => warnings.push(m);
const prefixOf = (id) => (typeof id === 'string' ? id.replace(/-\d+$/, '') : '');
const hasRealEvidence = (e) =>
  typeof e === 'string' && e.trim().length >= 12 && (EVIDENCE_LOC.test(e) || EVIDENCE_CODE.test(e));
// Extract finding-id patterns from prose (chain steps, issue text, detection_gap).
// Letter-first, then letters or digits: every registered prefix (incl. A11Y, SOC2,
// I18N) must be extractable here, or a dangling reference in prose evades the check.
const FINDING_ID_IN_TEXT = /\b([A-Z][A-Z0-9]{1,5}-\d{3,})\b/g;
const extractReferencedIds = (text) =>
  typeof text === 'string' ? [...text.matchAll(FINDING_ID_IN_TEXT)].map((m) => m[1]) : [];

// ---- arg parsing ------------------------------------------------------------
function parseArgs(argv) {
  const a = argv.slice(2);
  const out = { json: a.includes('--json') };
  let positional = null;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--json') continue;
    if (['--ledger', '--report', '--repo', '--assurance', '--transcript-audit'].includes(a[i])) {
      const key = a[i].slice(2);
      if (!a[i + 1] || a[i + 1].startsWith('--')) throw new Error(`${a[i]} requires a path`);
      if (out[key]) throw new Error(`duplicate option ${a[i]}`);
      out[key] = a[++i];
    } else if (a[i].startsWith('-')) throw new Error(`unknown option ${a[i]}`);
    else if (positional) throw new Error('only one audit directory is accepted');
    else positional = a[i];
  }
  if (positional) {
    if (out.ledger || out.report) throw new Error('use an audit directory OR --ledger/--report');
    out.ledger = join(positional, 'raw-findings.jsonl');
    out.report = join(positional, 'report.json');
  }
  if (!out.ledger || !out.report) throw new Error('supply an audit directory or both --ledger and --report');
  return out;
}

function readLedger(path) {
  if (!existsSync(path)) { fail(`ledger not found: ${path}`); return []; }
  const lines = readFileSync(path, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const out = [];
  lines.forEach((line, i) => {
    try { out.push(JSON.parse(line)); }
    catch { fail(`ledger line ${i + 1}: not valid JSON`); }
  });
  return out;
}

function readReport(path) {
  if (!existsSync(path)) { fail(`report not found: ${path}`); return null; }
  let parsed;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { fail(`report.json: not valid JSON (${e.message})`); return null; }
  // INVARIANT 0: report must be a well-formed object, not an array or scalar.
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('report.json must be a JSON object with findings/dropped/reconciliation keys (got array or scalar)');
    return null;
  }
  let valid = true;
  const invalid = (m) => { fail(`report.json: ${m}`); valid = false; };
  for (const key of ['findings', 'dropped']) {
    if (!Array.isArray(parsed[key])) invalid(`"${key}" must be an array`);
    else if (parsed[key].some((v) => !v || typeof v !== 'object' || Array.isArray(v))) invalid(`"${key}" must contain objects`);
  }
  if (!parsed.reconciliation || typeof parsed.reconciliation !== 'object' || Array.isArray(parsed.reconciliation)) invalid('"reconciliation" object missing');
  for (const key of ['lenses_selected', 'lenses_run', 'lenses_deferred']) {
    if (parsed.scope?.[key] != null && !Array.isArray(parsed.scope[key])) invalid(`scope.${key} must be an array`);
  }
  if (parsed.limitations != null && (!Array.isArray(parsed.limitations) || parsed.limitations.some((v) => typeof v !== 'string' || !v.trim()))) invalid('limitations must be an array of non-empty strings');
  if (!valid) return null;
  return parsed;
}

// ---- INVARIANT 1: schema conformance ---------------------------------------
function checkSchema(f, where) {
  const id = f && f.id ? f.id : '<no id>';
  const tag = `${where} ${id}`;
  if (!f || typeof f !== 'object' || Array.isArray(f)) { fail(`${where}: finding is not an object`); return; }
  if (!ID_RE.test(f.id || '')) fail(`${tag}: id must match <PREFIX>-<3+digits>`);
  if (!LENSES.has(f.lens)) fail(`${tag}: lens "${f.lens}" not a known lens`);
  if (!CATEGORIES.has(f.category)) fail(`${tag}: category "${f.category}" invalid`);
  if (!SEV_RANK.hasOwnProperty(f.severity)) fail(`${tag}: severity "${f.severity}" invalid`);
  if (!CONFIDENCE.has(f.confidence_type)) fail(`${tag}: confidence_type "${f.confidence_type}" invalid`);
  for (const k of ['title', 'issue', 'consequence', 'fix']) {
    if (typeof f[k] !== 'string' || !f[k].trim()) fail(`${tag}: "${k}" missing or empty`);
  }
  // location
  if (!f.location || typeof f.location !== 'object') fail(`${tag}: location missing`);
  else {
    if (typeof f.location.file !== 'string' || !f.location.file.trim()) fail(`${tag}: location.file missing`);
    if (f.location.line != null && (!Number.isSafeInteger(f.location.line) || f.location.line < 1)) fail(`${tag}: location.line must be a positive integer or null`);
    if (f.location.others != null && !Array.isArray(f.location.others)) fail(`${tag}: location.others must be an array`);
  }
  // verification block
  if (!f.verification || typeof f.verification !== 'object') fail(`${tag}: verification block missing`);
  else if (!VSTATUS.has(f.verification.status)) fail(`${tag}: verification.status "${f.verification?.status}" invalid`);
  else {
    // Evidence kinds stay distinct: a quote, a replayed search, an executed probe
    // and a simulated test are named, never substituted for one another.
    const v = f.verification;
    if (v.basis != null && !BASES.includes(v.basis)) fail(`${tag}: verification.basis "${v.basis}" is not one of ${BASES.join(', ')}`);
    if (v.observations != null && !(Array.isArray(v.observations) && v.observations.every((o) => typeof o === 'string' && OBSERVATION_ID.test(o)))) {
      fail(`${tag}: verification.observations must be an array of observation ids (OBS-001)`);
    }
  }
  // id prefix must belong to the owning lens (provenance is traceable)
  if (LENSES.has(f.lens) && ID_RE.test(f.id || '')) {
    const allowed = LENS_PREFIXES[f.lens] || [];
    if (!allowed.includes(prefixOf(f.id))) {
      fail(`${tag}: id prefix "${prefixOf(f.id)}" is not one of lens ${f.lens}'s prefixes [${allowed.join(', ')}]`);
    }
  }
  // category must be plausible for the owning lens (no hiding a critical under a benign dimension)
  if (LENSES.has(f.lens) && CATEGORIES.has(f.category)) {
    const allowedCats = LENS_CATEGORIES[f.lens] || [];
    if (!allowedCats.includes(f.category)) {
      fail(`${tag}: category "${f.category}" is implausible for lens ${f.lens} (allowed: ${allowedCats.join(', ')})`);
    }
  }
}

// ---- INVARIANT 2: severity cannot exceed verification ----------------------
function checkSeverityVerification(f, where = 'report') {
  const v = f.verification || {};
  const isHigh = f.severity === 'critical' || f.severity === 'high';
  // design-aesthetic (visual/polish) and content (user-facing copy quality) are product-credibility axes,
  // not readiness blockers — both hard-capped at medium. NOTE: this caps ONLY purely-aesthetic / purely-copy
  // findings. Interaction/robustness failures (frontend / accessibility) and copy that causes a real failure
  // (misleading legal text → compliance, wrong instructions → correctness) must be categorised by consequence,
  // NOT design-aesthetic/content, so they keep their real high/critical.
  if (f.category === 'design-aesthetic' && isHigh) {
    fail(`${f.id}: design-aesthetic finding at ${f.severity} — visual/polish caps at medium/low/info. If this is really an interaction/robustness failure (broken state, no confirm, keyboard trap), recategorise it as frontend/accessibility so it keeps its severity.`);
  }
  if (f.category === 'content' && isHigh) {
    fail(`${f.id}: content finding at ${f.severity} — user-facing copy quality caps at medium/low/info. If the copy causes a real failure (misleading legal disclaimer, instructions that lose data, an error message that breaks a flow), recategorise it by consequence (compliance/correctness/frontend) so it keeps its severity.`);
  }
  // "verified" means code was read — demand real evidence AT ANY severity.
  if (v.status === 'verified' && !hasRealEvidence(v.evidence)) {
    fail(`${f.id}: marked verified but evidence is not real (needs a file:line or backtick code span, ≥12 chars) — quote what you read`);
  }
  // "capped" can never sit at critical/high (it means "couldn't verify, dropped to medium").
  if (v.status === 'capped' && isHigh) {
    fail(`${f.id}: ${f.severity} with verification.status="capped" — capped findings cap at medium/low/info, never high/critical`);
  }
  // critical/high must be verified-with-evidence or capped (and capped already failed above if high).
  if (isHigh && v.status !== 'verified' && v.status !== 'capped') {
    fail(`${f.id}: ${f.severity} severity with verification.status="${v.status}" — must be verified (with evidence) or capped at medium`);
  }
  // reasoning-typed crit/high must carry a note (the inference must be stated) and is surfaced for human confirmation.
  if (isHigh && f.confidence_type === 'reasoning') {
    if (!v.note || !String(v.note).trim()) fail(`${f.id}: reasoning-typed ${f.severity} must carry a verification.note tracing the inference`);
    warn(`${f.id}: reasoning-typed ${f.severity} — a consequence-chain inference; confirm against the code before acting`);
  }
}

// ---- INVARIANT 3: post-verification honesty --------------------------------
function checkPostVerification(f) {
  if (f.added_post_verification === true && (f.severity === 'critical' || f.severity === 'high')) {
    const v = f.verification || {};
    if (v.status !== 'verified') {
      fail(`${f.id}: added_post_verification finding at ${f.severity} but not re-verified — cap at medium or route back through Stage 4`);
    }
  }
}

// ---- INVARIANT 4: reconciliation — no finding silently lost ----------------
function checkReconciliation(ledger, report, ledgerById) {
  if (!report) return;
  const seen = (items, name) => {
    const ids = new Set();
    for (const item of items) {
      if (!item || typeof item.id !== 'string') { fail(`reconciliation: ${name} entry missing id`); continue; }
      if (ids.has(item.id)) fail(`reconciliation: duplicate ${name} id ${item.id}`);
      ids.add(item.id);
    }
  };
  seen(ledger, 'ledger');
  seen(report.findings || [], 'reported');
  seen(report.dropped || [], 'dropped');
  const owners = new Map();
  for (const f of report.findings || []) {
    for (const mid of f.dedup?.merged_from || []) {
      if (!ledgerById[mid]) fail(`reconciliation: merged id ${mid} is absent from the ledger`);
      if (owners.has(mid)) fail(`reconciliation: merged id ${mid} has multiple dispositions (${owners.get(mid)}, ${f.id})`);
      owners.set(mid, f.id);
    }
  }
  for (const d of report.dropped || []) {
    if (!ledgerById[d.id]) fail(`reconciliation: dropped id ${d.id} is absent from the ledger`);
    if (d.observations != null && !(Array.isArray(d.observations) && d.observations.every((o) => typeof o === 'string' && OBSERVATION_ID.test(o)))) {
      fail(`reconciliation: dropped ${d.id} observations must be an array of observation ids (OBS-001)`);
    }
  }
  const reported = new Set((report.findings || []).map((f) => f.id));
  const mergedAway = new Set();
  for (const f of report.findings || []) {
    for (const m of (f.dedup && f.dedup.merged_from) || []) mergedAway.add(m);
  }
  const dropped = new Set((report.dropped || []).map((d) => d.id));

  // Every raw ledger id must have exactly one disposition.
  for (const f of ledger) {
    if (!f || !f.id) continue;
    const n = [reported.has(f.id), mergedAway.has(f.id), dropped.has(f.id)].filter(Boolean).length;
    if (n === 0) fail(`reconciliation: raw finding ${f.id} has NO disposition (not reported, merged, or dropped) — a lost finding`);
    if (n > 1) fail(`reconciliation: raw finding ${f.id} has ${n} dispositions — must be exactly one`);
  }
  // Every reported finding must trace to the ledger (unless explicitly post-verification).
  for (const f of report.findings || []) {
    if (!ledgerById[f.id] && f.added_post_verification !== true) {
      fail(`reconciliation: reported finding ${f.id} is not in the ledger and not flagged added_post_verification — untraceable`);
    }
  }
  // Dropped entries need a substantive reason; dropping a ledger crit/high needs a refutation with evidence.
  for (const d of report.dropped || []) {
    if (!d.reason || String(d.reason).trim().length < 8) fail(`reconciliation: dropped ${d.id} needs a substantive reason (≥8 chars)`);
    const orig = ledgerById[d.id];
    if (orig && (orig.severity === 'critical' || orig.severity === 'high')) {
      const v = d.verification || orig.verification || {};
      if (v.status !== 'refuted' || !hasRealEvidence(v.evidence)) {
        fail(`reconciliation: dropping ${d.id} (was ${orig.severity}) requires verification.status="refuted" with real evidence — prove the false positive`);
      }
    }
  }
  // Arithmetic must balance against the stated reconciliation block.
  const r = report.reconciliation || {};
  const counted = { raw: ledger.length, reported: reported.size, merged: mergedAway.size, dropped: dropped.size };
  for (const k of ['raw', 'reported', 'merged', 'dropped']) {
    if (!Number.isSafeInteger(r[k]) || r[k] < 0) fail(`reconciliation: ${k} must be a non-negative integer`);
    else if (r[k] !== counted[k]) fail(`reconciliation: stated ${k}=${r[k]} but actual ${k}=${counted[k]}`);
  }
  if (counted.reported + counted.merged + counted.dropped !== counted.raw) {
    fail(`reconciliation: reported(${counted.reported}) + merged(${counted.merged}) + dropped(${counted.dropped}) != raw(${counted.raw})`);
  }
}

// ---- INVARIANT 5: severity may not be laundered between ledger and report --
function checkSeverityLaundering(report, ledgerById) {
  if (!report) return;
  for (const f of report.findings || []) {
    const orig = ledgerById[f.id];
    // (a) same id silently downgraded
    if (orig && SEV_RANK[f.severity] < SEV_RANK[orig.severity]) {
      const v = f.verification || {};
      if (v.verifier_disagreed !== true || !v.note || !String(v.note).trim()) {
        fail(`${f.id}: severity downgraded ${orig.severity}→${f.severity} without a recorded calibration (set verifier_disagreed=true and explain in note)`);
      }
    }
    // (b) a survivor must take the max severity of everything merged into it
    for (const mid of (f.dedup && f.dedup.merged_from) || []) {
      const m = ledgerById[mid];
      if (m && SEV_RANK[f.severity] < SEV_RANK[m.severity]) {
        fail(`${f.id}: survivor at ${f.severity} but absorbed ${mid} at ${m.severity} — a survivor must take the highest severity of its merged findings (else a critical is laundered into a benign finding)`);
      }
    }
  }
}

// ---- INVARIANT 6: attack chains reference RECONCILED findings ---------------
// Chains must reference the post-reconciliation finding set. A finding that was
// refuted (dropped) or absorbed (merged) cannot anchor a chain — the underlying
// claim is gone or lives under a new id. The harness enforces: reconcile first,
// then synthesise chains, then validate references. A dangling chain reference
// (component id absent from the reconciled reported set) blocks report delivery.
function checkChains(ledger, report, ledgerById) {
  const ledgerIds = new Set(ledger.map((f) => f && f.id).filter(Boolean));
  const reportedIds = new Set((report?.findings || []).map((f) => f && f.id).filter(Boolean));
  const droppedIds = new Set((report?.dropped || []).map((d) => d && d.id).filter(Boolean));
  const mergedToSurvivor = Object.create(null);
  for (const f of report?.findings || []) {
    for (const m of (f.dedup && f.dedup.merged_from) || []) mergedToSurvivor[m] = f.id;
  }
  for (const f of report?.findings || []) {
    const hasBlock = !!f.chain;
    const isAttack = f.category === 'attack-path';
    if (isAttack && !hasBlock) fail(`${f.id}: category attack-path but no chain block`);
    if (hasBlock && !isAttack) fail(`${f.id}: has a chain block but category is "${f.category}" (must be attack-path)`);
    if (hasBlock) {
      // 6a: component_findings — provenance (in ledger) AND reconciliation (in reported set)
      for (const c of f.chain.component_findings || []) {
        if (c === f.id) { fail(`${f.id}: chain component references itself`); continue; }
        if (!ledgerIds.has(c)) { fail(`${f.id}: chain component ${c} is not in the ledger`); continue; }
        if (!reportedIds.has(c)) {
          if (droppedIds.has(c)) {
            fail(`${f.id}: chain component ${c} was DROPPED during reconciliation (verifier refuted it) — the chain references a finding absent from the report; re-synthesise the chain without it or downgrade`);
          } else if (mergedToSurvivor[c]) {
            fail(`${f.id}: chain component ${c} was MERGED into ${mergedToSurvivor[c]} during reconciliation — rewrite the reference to the surviving parent id`);
          } else {
            fail(`${f.id}: chain component ${c} is in the ledger but absent from the reconciled set — dangling reference`);
          }
        }
      }
      // 6b: dangling id references in chain prose (issue, steps, detection_gap)
      const textIds = new Set();
      for (const id of extractReferencedIds(f.issue)) textIds.add(id);
      for (const step of f.chain.steps || []) {
        for (const id of extractReferencedIds(step)) textIds.add(id);
      }
      for (const id of extractReferencedIds(f.chain.detection_gap)) textIds.add(id);
      textIds.delete(f.id);
      for (const ref of textIds) {
        if (ledgerIds.has(ref) && !reportedIds.has(ref)) {
          if (droppedIds.has(ref)) {
            fail(`${f.id}: chain text references ${ref} which was DROPPED during reconciliation — update the prose or re-synthesise`);
          } else if (mergedToSurvivor[ref]) {
            fail(`${f.id}: chain text references ${ref} which was MERGED into ${mergedToSurvivor[ref]} — rewrite to the surviving parent id`);
          }
        }
      }
      // 6c: severity_basis — if present, every id must be a reconciled reported finding
      if (Array.isArray(f.chain.severity_basis)) {
        for (const sb of f.chain.severity_basis) {
          if (sb !== f.id && !reportedIds.has(sb)) {
            fail(`${f.id}: chain.severity_basis references ${sb} which is not in the reconciled finding set — severity cannot rest on an absent constituent`);
          }
        }
      }
      // 6d: root_cause_finding — a re-narrated chain folds into ONE reported defect
      const rc = f.chain.root_cause_finding;
      if (rc != null && rc !== '') {
        if (typeof rc !== 'string') {
          fail(`${f.id}: chain.root_cause_finding must be a string id (or null for an emergent chain)`);
        } else {
          if (rc === f.id) fail(`${f.id}: chain.root_cause_finding references the chain itself`);
          if (!reportedIds.has(rc)) fail(`${f.id}: chain.root_cause_finding ${rc} is not a reported finding — a re-narrated chain must fold into a finding that is actually in the report (else it is hidden)`);
          if (!(f.chain.component_findings || []).includes(rc)) fail(`${f.id}: chain.root_cause_finding ${rc} must also be one of this chain's component_findings (the root cause is part of the chain)`);
        }
      }
    }
  }
}

// ---- INVARIANT 8: a legal data-protection duty cannot be excluded as not-applicable ----
// When Stage 0 detects a regulated data class (special-category / financial / children / gov-id),
// a data-protection duty is in scope BY DATA CLASS under whatever framework governs that data in
// the app's jurisdiction (GDPR/UK GDPR, HIPAA, PCI-DSS, COPPA, CCPA/CPRA, …) — regardless of any
// stated compliance goal. The failure this prevents: folding that live legal duty into a one-line
// "compliance: not applicable — no stated SOC 2 goal." Certification is deferrable; the duty is not.
// (The check is framework-agnostic: it keys off the data class, not any one statute.)
const REGULATED_CLASS_RE = /(special-category|biometric|genetic|\bhealth\b|financial|children|minor|government-id|location)/;
function checkComplianceDuty(report) {
  if (!report) return;
  const sp = report.stack_profile || {};
  const classes = Array.isArray(sp.data_classes) ? sp.data_classes.map((c) => String(c).toLowerCase()) : [];
  const regulated = classes.filter((c) => REGULATED_CLASS_RE.test(c));
  if (!regulated.length) return; // no regulated class → no special duty (standard data-privacy still runs)
  const scope = report.scope || {};
  const lensesRun = new Set(scope.lenses_run || []);
  const excluded = (scope.excluded_not_applicable && typeof scope.excluded_not_applicable === 'object' && !Array.isArray(scope.excluded_not_applicable))
    ? scope.excluded_not_applicable : {};
  const hasComplianceFinding = (report.findings || []).some((f) => f && f.category === 'compliance');
  const covered = lensesRun.has('soc2-compliance') || hasComplianceFinding || scope.compliance_duty_in_scope === true;
  if (Object.prototype.hasOwnProperty.call(excluded, 'soc2-compliance') && !covered) {
    fail(`compliance-duty: regulated data class(es) [${regulated.join(', ')}] present, but soc2-compliance is listed in excluded_not_applicable and there is no compliance coverage. A legal data-protection duty (under the framework that applies to this data and jurisdiction — GDPR / HIPAA / PCI-DSS / COPPA / CCPA, etc.) is in scope BY DATA CLASS, not by stated goal — fold it out of "not applicable", run the data-protection-duty pass, or record a category:"compliance" finding for the gap. (SOC 2 certification may be deferred; the duty may not.)`);
    return;
  }
  if (!covered) {
    fail(`compliance-duty: regulated data class(es) [${regulated.join(', ')}] present but no data-protection-duty coverage — run soc2-compliance (data-protection-duty mode), set scope.compliance_duty_in_scope=true with the gap reported, or record at least one category:"compliance" finding. The duty is in scope by data class, not by stated goal.`);
  }
}

// ---- INVARIANT 8b: a declared absence of regulated data is searched for ------
// Under assurance_version 2, a stack profile that declares data_classes and no
// regulated class claims the code holds none. ADR 0010's hole: an empty list
// never triggers the duty. The claim cites, in stack_profile.data_class_searches,
// one search per regulated row of stack-adaptation.md, each with the pattern
// pinned here, flags "i", no include (the whole inventory) and expect "absent",
// holding on replay (checkObservations replays it and accounts for it). A match
// is answered by declaring the class, which brings the duty, or by a reasoned
// capture exclusion, which the report prints. The list is fixed so that a report
// cannot narrow it. A field named outside it is not found, and the search cannot
// tell a schema from prose that names the field.
const REGULATED_FIELD_SEARCHES = [
  { data_class: 'special-category:health', pattern: String.raw`symptom|diagnosis|medication|therapy|safeguarding|self.?harm|mental.?health|body.?weight|\bhrv|hrv\b|mood` },
  { data_class: 'special-category', pattern: String.raw`ethnicity|religion|sexuality|sexual.?orientation|politics|trade.?union|biometric|genetic` },
  { data_class: 'children', pattern: String.raw`date.?of.?birth|birth.?date|\bdob|dob\b|is[_-]?minor|parental.?consent|school` },
  { data_class: 'financial', pattern: String.raw`\biban|iban\b|account.?number|sort.?code|card.?number|income` },
  { data_class: 'government-id', pattern: String.raw`\bssn|ssn\b|national.?id|passport|driver.?licen[cs]e` },
  { data_class: 'precise-location', pattern: String.raw`latitude|longitude` },
];
function checkDataClassSearches(report, observations) {
  if (report?.assurance_version !== 2) return;
  const sp = report.stack_profile;
  if (!sp || typeof sp !== 'object' || !Object.prototype.hasOwnProperty.call(sp, 'data_classes')) {
    warn('data-classes: this assurance_version 2 report declares no stack_profile.data_classes, so the regulated-field searches were not required; record the data classes (stack-adaptation.md)');
    return;
  }
  const classes = Array.isArray(sp.data_classes) ? sp.data_classes.map((c) => String(c).toLowerCase()) : [];
  if (classes.some((c) => REGULATED_CLASS_RE.test(c))) return; // the compliance duty applies instead
  const byId = new Map((observations || []).map((o) => [o.id, o]));
  const cited = (Array.isArray(sp.data_class_searches) ? sp.data_class_searches : []).map((id) => byId.get(id)).filter(Boolean);
  const declared = classes.length ? `[${classes.join(', ')}]` : 'none';
  for (const { data_class, pattern } of REGULATED_FIELD_SEARCHES) {
    // Only a search's summary carries a pattern, so an execution record cited here is never found.
    const found = cited.find((o) => o.pattern === pattern);
    if (!found) {
      fail(`data-classes: data_classes declares no regulated class (${declared}), and no ${data_class} search is cited in stack_profile.data_class_searches. Record a search with subject "data-classes", pattern ${JSON.stringify(pattern)}, flags "i", no include and expect "absent", and cite it (stack-adaptation.md)`);
      continue;
    }
    const off = [found.flags !== 'i' && `flags ${JSON.stringify(found.flags)}`, found.include.length && `include ${found.include.join(', ')}`,
      found.expect !== 'absent' && `expect ${found.expect}`].filter(Boolean);
    if (off.length) {
      fail(`data-classes: ${found.id}, the ${data_class} search, is not the pinned search (${off.join('; ')}); it must use flags "i", no include, so that it reads the whole inventory, and expect "absent"`);
      continue;
    }
    if (!found.holds) fail(`data-classes: ${found.id}, the ${data_class} search, found ${found.match_count} match(es) for a field of that class, and data_classes declares no regulated class (${declared}). Declare the class, which puts the data-protection duty in scope, or, for a file that holds no code or data, restart capture with it excluded for a stated reason`);
  }
}

// ---- INVARIANT 7: roll-call — selected lenses actually ran -----------------
function checkRollCall(report) {
  if (!report) return;
  const scope = report.scope || {};
  for (const key of ['lenses_selected', 'lenses_run', 'lenses_deferred']) {
    const values = scope[key] || [];
    if (new Set(values).size !== values.length) fail(`roll-call: duplicate lens in ${key}`);
    for (const lens of values) if (!LENSES.has(lens)) fail(`roll-call: unknown lens "${lens}" in ${key}`);
  }
  const selected = scope.lenses_selected;
  const run = new Set(scope.lenses_run || []);
  if (!Array.isArray(selected)) {
    fail('roll-call: report.scope.lenses_selected must be recorded — cannot verify every selected lens ran');
    return;
  }
  const deferred = new Set(scope.lenses_deferred || []);
  for (const lens of deferred) if (run.has(lens)) fail(`roll-call: ${lens} is both run and deferred`);
  for (const lens of selected) {
    if (!run.has(lens) && !deferred.has(lens)) {
      fail(`roll-call: lens "${lens}" was selected but is neither in lenses_run nor lenses_deferred — a silently-skipped lens (mark it deferred for a partial run, or run it)`);
    }
  }
  if (deferred.size > 0 && scope.partial !== true) {
    fail(`roll-call: ${deferred.size} lens(es) deferred but report not marked scope.partial=true — a partial audit should say so`);
  }
}

// ---- INVARIANT 9: coverage — must be measured and, if incomplete, acknowledged
function checkCoverage(report, ledger) {
  if (!report) return;
  if (ledger.length === 0) warn('ledger is empty — no findings at all; confirm the pipeline actually ran (valid only for a truly trivial/static repo)');
  const c = report.coverage;
  if (!c) { fail('coverage: no coverage block in report — "all issues" is unmeasured and the audit cannot claim coverage'); return; }
  if (Number.isSafeInteger(c.files_total) && c.files_total >= 0 && Number.isSafeInteger(c.files_examined) && c.files_examined >= 0) {
    if (c.files_examined > c.files_total) fail('coverage: files_examined exceeds files_total');
    if (c.files_examined < c.files_total) {
      const pct = ((c.files_examined / c.files_total) * 100).toFixed(0);
      const scope = report.scope || {};
      if (scope.partial !== true) {
        fail(`coverage: ${c.files_examined}/${c.files_total} source files examined (${pct}%) but report is not marked scope.partial=true — either examine the rest or acknowledge the gap`);
      } else {
        warn(`coverage: ${c.files_examined}/${c.files_total} source files examined (${pct}%) — partial run acknowledged; name the remainder in "what could not be assessed"`);
      }
    }
  } else {
    fail('coverage: files_total/files_examined must be non-negative integers — coverage has no valid denominator');
  }
  // The lens × area matrix (coverage-matrix.md): when lenses ran, per-lens
  // coverage must be stated, not implied. A run lens with no row is unmeasured;
  // a row for a lens that neither ran nor was deferred is coverage padding.
  const run = (report.scope && report.scope.lenses_run) || [];
  const deferred = (report.scope && report.scope.lenses_deferred) || [];
  if (run.length === 0) return;
  const rows = Array.isArray(c.matrix) ? c.matrix : null;
  if (!rows || rows.length === 0) {
    fail(`coverage: lenses ran (${run.join(', ')}) but coverage.matrix is ${rows ? 'empty' : 'missing'} — state each lens's coverage per area (coverage-matrix.md)`);
    return;
  }
  // Exact row keys prevent prose such as "not-code-audit" claiming coverage.
  // Keep the existing "lens: detail" string form and the object form.
  const rowLenses = rows.map((r) => typeof r === 'string'
    ? (r.match(/^\s*([a-z0-9-]+)\s*:/)?.[1] || null)
    : (r && typeof r.lens === 'string' ? r.lens : null));
  const inScope = new Set([...run, ...deferred]);
  const seen = new Set();
  for (const lens of rowLenses) {
    if (!LENSES.has(lens)) { fail(`coverage: matrix row has no exact registered lens (${lens})`); continue; }
    if (seen.has(lens)) fail(`coverage: duplicate matrix row for ${lens}`);
    seen.add(lens);
    if (!inScope.has(lens)) fail(`coverage: matrix row names "${lens}", which neither ran nor was deferred`);
  }
  for (const lens of run) {
    if (!seen.has(lens)) fail(`coverage: lens "${lens}" ran but has no row in coverage.matrix — its coverage is unmeasured`);
  }
  if (!(Number.isSafeInteger(c.areas_total) && c.areas_total > 0)) {
    fail('coverage: matrix present but areas_total is missing or not a positive integer — the area denominator (coverage-matrix.md)');
  }
}

// ---- website profile: declared review scope, not another findings ledger ----
const WEBSITE_TOPICS = new Set([
  'journeys', 'identity-navigation', 'access-security', 'commerce',
  'reliability-cost', 'interaction-states', 'mobile-accessibility', 'performance',
  'discovery-sharing', 'privacy-measurement', 'content-brand', 'layout-features',
]);
const WEBSITE_FEATURES = new Set(Array.from({ length: 24 }, (_, i) => `OPT-${String(i + 1).padStart(2, '0')}`));
const WEBSITE_EVIDENCE = new Set(['source', 'rendered', 'interactive', 'provider']);

function checkWebsiteReadiness(report) {
  if (!report) return;
  const scope = report.scope || {};
  const coverage = report.coverage || {};
  const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const text = (value) => typeof value === 'string' && value.trim().length > 0;
  const problem = (message) => fail(`website-readiness: ${message}`);
  const profiles = scope.review_profiles;
  const hasCoverage = owns(coverage, 'website_readiness');
  if (!owns(scope, 'review_profiles') && !hasCoverage) return; // historical/non-profile reports
  if (!Array.isArray(profiles)) { problem('scope.review_profiles must be an array'); return; }
  const seenProfiles = new Set();
  for (const profile of profiles) {
    if (profile !== 'website-readiness') problem(`unknown review profile ${String(profile)}`);
    if (seenProfiles.has(profile)) problem(`duplicate review profile ${String(profile)}`);
    seenProfiles.add(profile);
  }
  if (!seenProfiles.has('website-readiness')) {
    if (hasCoverage) problem('coverage exists without scope.review_profiles selecting website-readiness');
    return;
  }
  const website = coverage.website_readiness;
  if (!object(website)) { problem('coverage.website_readiness must be an object'); return; }
  const selected = new Set(scope.lenses_selected || []);
  const run = new Set(scope.lenses_run || []);
  const deferred = new Set(scope.lenses_deferred || []);
  const reported = new Set(report.findings.map((finding) => finding.id));

  const strings = (value, where) => {
    if (!Array.isArray(value) || value.some((entry) => !text(entry))) {
      problem(`${where} must be an array of non-empty strings`);
      return [];
    }
    return value;
  };
  const evidence = (value, where) => {
    if (!Array.isArray(value)) { problem(`${where} must be an array`); return []; }
    for (const entry of value) {
      if (!object(entry) || !WEBSITE_EVIDENCE.has(entry.mode) || !text(entry.ref)) {
        problem(`${where} entries require a source/rendered/interactive/provider mode and a non-empty ref`);
      }
    }
    return value;
  };
  const findingRefs = (value, where) => {
    const ids = strings(value, where);
    const seen = new Set();
    for (const id of ids) {
      if (!reported.has(id)) problem(`${where} references ${id}, which is not a surviving reported finding`);
      if (seen.has(id)) problem(`${where} repeats ${id}`);
      seen.add(id);
    }
    return ids;
  };
  const rows = (value, expected, where) => {
    if (!Array.isArray(value)) { problem(`${where} must be an array`); return []; }
    const seen = new Set();
    const result = [];
    for (const row of value) {
      if (!object(row)) { problem(`${where} must contain objects`); continue; }
      if (!expected.has(row.id)) problem(`${where} contains unknown id ${String(row.id)}`);
      if (seen.has(row.id)) problem(`${where} repeats ${String(row.id)}`);
      seen.add(row.id);
      result.push(row);
    }
    for (const id of expected) if (!seen.has(id)) problem(`${where} is missing ${id}`);
    return result;
  };
  const common = (row, where) => {
    if (!text(row.reason)) problem(`${where} needs a contextual reason`);
    return {
      evidence: evidence(row.evidence, `${where}.evidence`),
      findings: findingRefs(row.finding_ids, `${where}.finding_ids`),
      limitations: strings(row.limitations, `${where}.limitations`),
    };
  };
  const incomplete = (where, limitations) => {
    if (scope.partial !== true) problem(`${where} is incomplete but scope.partial is not true`);
    if (!limitations.length) problem(`${where} must name its remaining work or access limitation`);
  };

  for (const topic of rows(website.topics, WEBSITE_TOPICS, 'topics')) {
    const where = `topic ${String(topic.id)}`;
    const data = common(topic, where);
    const surfaces = strings(topic.surfaces, `${where}.surfaces`);
    if (!LENSES.has(topic.owner)) problem(`${where} has no registered lens owner`);
    if (topic.applicability === 'not_applicable') {
      if (topic.status !== 'not_applicable') problem(`${where} is not applicable but its status disagrees`);
      if (data.evidence.length || data.findings.length) problem(`${where} cannot claim evidence or findings while not applicable`);
      if (data.limitations.length) problem(`${where} has unfinished assessment work; use applicable partial/blocked instead of not applicable`);
      continue; // an excluded topic need not select its registered owner
    }
    if (topic.applicability !== 'applicable') problem(`${where} has invalid applicability`);
    if (!selected.has(topic.owner)) problem(`${where} owner was not selected`);
    if (!run.has(topic.owner) && !deferred.has(topic.owner)) problem(`${where} owner neither ran nor was explicitly deferred`);
    if (topic.status === 'assessed') {
      if (!run.has(topic.owner)) problem(`${where} cannot be assessed by an owner that did not run`);
      if (!surfaces.length || !data.evidence.length) problem(`${where} assessed scope requires surfaces and evidence`);
      if (data.limitations.length) problem(`${where} has remaining assessment work; use partial or blocked instead of assessed`);
    } else if (topic.status === 'partial' || topic.status === 'blocked') {
      incomplete(where, data.limitations);
    } else problem(`${where} has invalid status for an applicable topic`);
  }

  for (const feature of rows(website.features, WEBSITE_FEATURES, 'features')) {
    const where = `feature ${String(feature.id)}`;
    const data = common(feature, where);
    if (data.limitations.length && scope.partial !== true) problem(`${where} has an assessment limitation but scope.partial is not true`);
    if (feature.presence === 'present') {
      if (!['keep', 'improve', 'remove'].includes(feature.decision)) problem(`${where} present feature requires keep, improve or remove`);
      if (!data.evidence.length) problem(`${where} present feature requires evidence for its decision`);
      if (feature.decision === 'keep' && data.findings.length) problem(`${where} cannot keep a linked defect without an improve/remove decision`);
    } else if (feature.presence === 'absent') {
      if (!['not_needed', 'recommend', 'approved', 'decision_required'].includes(feature.decision)) {
        problem(`${where} absent feature requires not_needed, recommend, approved or decision_required`);
      }
      if (feature.decision === 'not_needed' && data.findings.length) problem(`${where} justified absence cannot also claim a defect`);
      // Future product choices do not imply incomplete assessment or authorise a fix.
    } else if (feature.presence === 'unknown') {
      if (feature.decision !== 'blocked') problem(`${where} unknown presence requires a blocked decision`);
      if (data.findings.length) problem(`${where} unknown presence cannot claim a known feature defect`);
      incomplete(where, data.limitations);
    } else problem(`${where} has invalid presence`);
  }
}

// ---- INVARIANT 10: remediation order — every gating finding has a fix position
function gatingFindingIds(report) {
  if (!report) return new Set();
  const reportedIds = new Set((report.findings || []).map((f) => f.id));
  const renarrated = new Set();
  for (const f of report.findings || []) {
    const rc = f.category === 'attack-path' && f.chain ? f.chain.root_cause_finding : null;
    if (rc && typeof rc === 'string' && rc !== f.id && reportedIds.has(rc)) renarrated.add(f.id);
  }
  const gating = new Set();
  for (const f of report.findings || []) {
    if ((f.severity === 'critical' || f.severity === 'high') &&
        f.category !== 'design-aesthetic' && f.category !== 'content' &&
        !renarrated.has(f.id)) {
      gating.add(f.id);
    }
  }
  return gating;
}

function checkRemediationOrder(report) {
  if (!report) return;
  const gating = gatingFindingIds(report);
  if (gating.size === 0) return;
  const order = report.remediation_order;
  if (!Array.isArray(order)) {
    fail(`remediation-order: ${gating.size} gating finding(s) but no remediation_order array in report.json`);
    return;
  }
  const ordered = new Set();
  for (const entry of order) {
    if (!entry || typeof entry.id !== 'string') { fail('remediation-order: entry missing an id'); continue; }
    if (ordered.has(entry.id)) warn(`remediation-order: duplicate entry ${entry.id}`);
    ordered.add(entry.id);
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
      fail(`remediation-order: ${entry.id} has no reason — the ordering must be justified`);
    }
  }
  for (const id of gating) {
    if (!ordered.has(id)) {
      fail(`remediation-order: gating finding ${id} is not in the remediation order`);
    }
  }
}

// ---- INVARIANT 11: evidence file verification (requires --repo) -------------
function checkEvidenceFiles(report, repoRoot, ledgerById) {
  if (!repoRoot || !report) return;
  let root;
  try {
    root = realpathSync(repoRoot);
    if (!statSync(root).isDirectory()) throw new Error('not a directory');
  } catch {
    fail('evidence-files: --repo must name an existing readable repository directory');
    return;
  }
  const inside = (path) => {
    const rel = relative(root, path);
    return rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel);
  };
  const checked = new Set();
  const checkFile = (id, file, line, src) => {
    if (typeof file !== 'string' || !file.trim()) { fail(`${id}: ${src} has no file`); return; }
    const key = `${file}:${line ?? ''}`;
    if (checked.has(key)) return;
    checked.add(key);
    if (isAbsolute(file) || win32.isAbsolute(file)) { fail(`${id}: ${src} must be repo-relative`); return; }
    const path = resolve(root, file.replace(/\\/g, '/'));
    if (!inside(path)) { fail(`${id}: ${src} escapes the repo`); return; }
    try {
      const real = realpathSync(path);
      if (!inside(real)) { fail(`${id}: ${src} symlink escapes the repo`); return; }
      if (!statSync(real).isFile()) { fail(`${id}: ${src} cites ${file}, which is not a regular file`); return; }
      if (line != null) {
        if (!Number.isSafeInteger(line) || line < 1) { fail(`${id}: ${src} line must be a positive integer`); return; }
        const lineCount = readFileSync(real, 'utf8').split('\n').length;
        if (line > lineCount) fail(`${id}: ${src} cites ${file}:${line} but the file has only ${lineCount} lines`);
      }
    } catch {
      fail(`${id}: ${src} cites ${file} but the file does not exist or cannot be read in the repo`);
    }
  };
  const checkText = (id, text, src) => {
    if (typeof text !== 'string') return;
    for (const m of text.matchAll(/([\w.\/\\-]+):(\d+)/g)) {
      const [, file, line] = m;
      if (!/^https?$/i.test(file)) checkFile(id, file, Number(line), src);
    }
  };
  for (const f of report.findings || []) {
    if (f.location) {
      checkFile(f.id, f.location.file, f.location.line, 'location');
      for (const other of f.location.others || []) {
        if (typeof other !== 'string') { fail(`${f.id}: location.others must contain file:line strings`); continue; }
        const match = other.match(/^(.*):(\d+)$/);
        checkFile(f.id, match ? match[1] : other, match ? Number(match[2]) : null, 'location.others');
      }
    }
    if (f.verification?.status === 'verified') checkText(f.id, f.verification.evidence, 'evidence');
  }
  for (const d of report.dropped || []) {
    const verification = d.verification || ledgerById[d.id]?.verification;
    checkText(d.id, verification?.evidence, 'refutation evidence');
  }
}

// ---- INVARIANT 12: prose quality — the harness watches the watchman ---------
const SLOP_HARD = [
  [/\bdelve/i, 'filler verb'],
  [/\bdeep dive\b/i, 'filler'],
  [/\b(?:dive|diving) (?:deep|into?)\b/i, 'filler'],
  [/\bunpack (?:this|that|what|the)\b/i, 'filler'],
  [/\bit(?:'s| is) (?:worth|important|crucial) (?:to )?not(?:e|ing)\b/i, 'throat-clearing'],
  [/\bit bears mentioning\b/i, 'throat-clearing'],
  [/\bit should be noted\b/i, 'throat-clearing'],
  [/\blet(?:'s| us) (?:break this down|unpack|explore|dive)\b/i, 'pedagogical filler'],
  [/\bhere(?:'s| is) (?:the (?:kicker|thing)|where it gets|what (?:most|many))\b/i, 'false suspense'],
  [/\bwithout further ado\b/i, 'filler'],
  [/\bin conclusion\b/i, 'signposted conclusion'],
  [/\bto sum(?:marise|marize| up)\b/i, 'signposted conclusion'],
  [/\bin summary\b/i, 'signposted conclusion'],
  [/\bexperts? (?:agree|argue|believe|suggest)\b/i, 'false authority'],
  [/\bstudies show\b/i, 'false authority'],
  [/\bresearch suggests\b/i, 'false authority'],
  [/\bindustry reports? suggest\b/i, 'false authority'],
  [/\bit is widely (?:known|understood|accepted)\b/i, 'false authority'],
  [/\bneedless to say\b/i, 'false authority'],
  [/\bgame[- ]?chang(?:er|ing)\b/i, 'marketing language'],
  [/\bparadigm shift\b/i, 'jargon'],
  [/\bcutting[- ]?edge\b/i, 'marketing language'],
  [/\bstate[- ]?of[- ]?the[- ]?art\b/i, 'marketing language'],
  [/\bbest[- ]?in[- ]?class\b/i, 'marketing language'],
  [/\bworld[- ]?class\b/i, 'marketing language'],
  [/\bnext[- ]?level\b/i, 'marketing language'],
  [/\btransformative\b/i, 'marketing language'],
  [/\bsupercharg/i, 'marketing language'],
  [/\bsynerg(?:y|ies|istic)\b/i, 'jargon'],
  [/\bthrilled\b/i, 'performative enthusiasm'],
  [/\bpassionate about\b/i, 'performative enthusiasm'],
  [/\bincredibly rewarding\b/i, 'performative enthusiasm'],
  [/\bamazing opportunity\b/i, 'performative enthusiasm'],
  [/\bin today(?:'s| is) (?:world|fast|rapid|ever)/i, 'AI throat-clearing'],
  [/\bin the modern era\b/i, 'AI throat-clearing'],
  [/\bnavigate the complexit/i, 'AI filler'],
  [/\ba testament to\b/i, 'AI filler'],
  [/\bshed(?:s|ding)? (?:new )?light on\b/i, 'AI filler'],
  [/\bpave(?:s|d|ing)? the way\b/i, 'AI filler'],
  [/\bthe key takeaway is\b/i, 'AI filler'],
  [/\bthink of it (?:as|like)\b/i, 'patronising analogy'],
  [/\bimagine a world where\b/i, 'AI futurism'],
  [/\btruly (?:remarkable|incredible|important|significant)\b/i, 'hollow intensifier'],
  [/\babsolutely (?:essential|critical|crucial|vital)\b/i, 'hollow intensifier'],
  [/\butterly\b/i, 'hollow intensifier'],
  [/\bprofoundly\b/i, 'hollow intensifier'],
  [/\brich tapestry\b/i, 'AI metaphor tell'],
  [/\bserves as a (?:reminder|testament|beacon)\b/i, 'pompous copula'],
  [/\bstands as a (?:reminder|testament|beacon)\b/i, 'pompous copula'],
  [/\bdespite (?:these|its|this|those) challenges?\b/i, 'AI dismiss pattern'],
];

const SLOP_WARN = [
  [/\bleverage(?:s|d)?\b/i, 'use "use" or "exploit"'],
  [/\butilit?[sz]e\b/i, 'use "use"'],
  [/\bfacilitat/i, 'use "enable" or "allow"'],
  [/\bfoster(?:s|ed|ing)?\b/i, 'use "build" or "encourage"'],
  [/\bempower(?:s|ed|ing)?\b/i, 'use "enable"'],
  [/\bseamless(?:ly)?\b/i, 'marketing language'],
  [/\bholistic(?:ally)?\b/i, 'jargon'],
  [/\brobust\b/i, 'is "strong" or "thorough" more specific?'],
  [/\btapestry\b/i, 'AI metaphor tell'],
  [/\blandscape of\b/i, 'AI filler — name the actual domain'],
];

function checkProse(report) {
  if (!report) return;
  const fields = [];
  if (typeof report.summary === 'string') fields.push({ src: 'summary', text: report.summary });
  for (const f of report.findings || []) {
    for (const k of ['title', 'issue', 'consequence', 'fix']) {
      if (typeof f[k] === 'string') fields.push({ src: `${f.id}.${k}`, text: f[k] });
    }
  }
  for (const d of report.dropped || []) {
    if (typeof d.reason === 'string') fields.push({ src: `dropped:${d.id}.reason`, text: d.reason });
  }
  for (const [index, text] of (report.limitations || []).entries()) fields.push({ src: `limitations[${index}]`, text });
  const website = report.coverage?.website_readiness;
  for (const collection of ['topics', 'features']) {
    for (const row of (Array.isArray(website?.[collection]) ? website[collection] : [])) {
      if (!row || typeof row !== 'object') continue;
      if (typeof row.reason === 'string') fields.push({ src: `website:${row.id}.reason`, text: row.reason });
      for (const [index, text] of (Array.isArray(row.limitations) ? row.limitations : []).entries()) {
        if (typeof text === 'string') fields.push({ src: `website:${row.id}.limitations[${index}]`, text });
      }
    }
  }
  for (const { src, text } of fields) {
    for (const [re, why] of SLOP_HARD) {
      const m = text.match(re);
      if (m) fail(`prose: ${src} — "${m[0]}" (${why}). Rewrite to be direct.`);
    }
    for (const [re, why] of SLOP_WARN) {
      const m = text.match(re);
      if (m) warn(`prose: ${src} — "${m[0]}" (${why})`);
    }
  }
}

// ---- INVARIANT 14: the transcript audit's output, when one is supplied ------
// audit-transcript.mjs reads the session transcripts after the run and reports
// what no final artefact shows: a finding a worker returned that never reached
// the ledger, and a write to the ledger that was not an append. The gate reads
// that output. It never reads a transcript and it runs nothing. The output is
// bound to the ledger by SHA-256, so one computed before the ledger changed
// fails. A hand-written output that carries the right hash is not detected:
// the gate would have to read the transcripts itself to tell.
function checkTranscriptAudit(path, ledgerPath) {
  if (!path) return null;
  let a = null;
  try { a = JSON.parse(readFileSync(path, 'utf8')); } catch { /* refused below */ }
  const lists = ['lost', 'non_append_writes', 'unverified'];
  // Present only when the audit was run with --repo; an output without them judged no read.
  // The last three are the boundaries: a write into the target in report mode, a report.md
  // the renderer did not write, a benchmark worker's read outside its packet.
  const readLists = ['overclaimed', 'skills_not_received', 'target_writes', 'report_not_rendered', 'reads_outside_packet'];
  if (!a || typeof a !== 'object' || Array.isArray(a) || a.tool !== 'audit-transcript' || a.format_version !== 1
    || lists.some((k) => !Array.isArray(a[k]) || a[k].some((v) => !v || typeof v !== 'object'))
    || readLists.some((k) => a[k] !== undefined && (!Array.isArray(a[k]) || a[k].some((v) => !v || typeof v !== 'object')))) {
    fail(`transcript audit: ${path} is not an audit-transcript.mjs output of format_version 1`);
    return { verdict: 'unreadable' };
  }
  let actual = null;
  try { actual = createHash('sha256').update(readFileSync(ledgerPath)).digest('hex'); } catch { /* a missing ledger has already failed */ }
  if (a.ledger?.sha256 !== actual) fail(`transcript audit: computed for a different ledger (sha256 ${String(a.ledger?.sha256).slice(0, 12)}, this ledger ${String(actual).slice(0, 12)}); it is stale or from another audit, so run audit-transcript.mjs again`);
  for (const l of a.lost) fail(`transcript audit: finding ${l.id} returned by worker ${l.worker} is not in the ledger — a lost finding. As returned: ${l.text}`);
  for (const w of a.non_append_writes) fail(`transcript audit: the ledger was written by something that is not an append (${w.form}, by ${w.actor}): ${w.text}`);
  for (const u of a.unverified) fail(`transcript audit: could not judge — ${u.reason}${u.where ? ` [${u.where}]` : ''}; unverified is not clean`);
  const overclaimed = a.overclaimed || [], unreceived = a.skills_not_received || [];
  for (const o of overclaimed) fail(`transcript audit: worker ${o.worker} lists ${o.file} under files_examined and did not read it whole (${o.reason}); a file read in part is not examined`);
  for (const k of unreceived) fail(`transcript audit: lens ${k.lens} ran in ${k.actor === 'main' ? 'the session' : `worker ${k.actor}`}, which never received its SKILL.md (${k.reason})`);
  const targetWrites = a.target_writes || [], notRendered = a.report_not_rendered || [], outsidePacket = a.reads_outside_packet || [];
  for (const w of targetWrites) fail(`transcript audit: a write landed in the target repository while the audit was in report mode (${w.form}, by ${w.actor}): ${w.text}; report mode writes the audit's own artefacts and nothing in the target`);
  for (const w of notRendered) fail(`transcript audit: report.md was written by something other than render-report.mjs (${w.form}, by ${w.actor}): ${w.text}; render it again, straight onto report.md`);
  for (const r of outsidePacket) fail(`transcript audit: a benchmark worker read outside its packet (${r.form}, by ${r.actor}): ${r.text}`);
  transcriptReads = a.coverage ?? null;
  if (a.verdict !== 'clean' && !(a.lost.length || a.non_append_writes.length || a.unverified.length || overclaimed.length || unreceived.length || targetWrites.length || notRendered.length || outsidePacket.length)) fail(`transcript audit: verdict is "${a.verdict}", not "clean", and no lost finding, ledger write or unverified reason is listed; read the output and run audit-transcript.mjs again`);
  for (const x of Array.isArray(a.altered) ? a.altered : []) warn(`transcript audit: ${x.id} reached the ledger as ${x.ledger_id} with changed fields (${[].concat(x.differs || []).join(', ')}); the append is meant to be line for line`);
  return { verdict: a.verdict, lost: a.lost.length, non_append_writes: a.non_append_writes.length, unverified: a.unverified.length,
    reads_judged: Boolean(a.coverage), overclaimed: overclaimed.length, skills_not_received: unreceived.length,
    target_judged: Boolean(a.boundaries), target_writes: targetWrites.length, report_not_rendered: notRendered.length, reads_outside_packet: outsidePacket.length };
}

// ---- run --------------------------------------------------------------------
let args;
try { args = parseArgs(process.argv); }
catch (e) {
  const message = `input: ${e.message}`;
  if (process.argv.includes('--json')) console.log(JSON.stringify({ format_version: 1, ok: false, exit_code: 2, failures: [message], warnings: [] }));
  else console.error(`${message}\nusage: node audit-check.mjs <audit-dir> | --ledger <f.jsonl> --report <f.json> [--repo <path>] [--transcript-audit <file>] [--json]`);
  process.exit(2);
}

// The reads the transcript audit derived: undefined when no output was read, null when it judged none.
let transcriptReads;
let ledger = [], report = null, assurance = null, transcriptAudit = null;
try {
ledger = readLedger(args.ledger);
report = readReport(args.report);
const ledgerById = Object.create(null);
for (const f of ledger) { if (f && f.id) ledgerById[f.id] = f; }

// Schema over the ledger (raw findings must be well-formed). Severity/verification
// is enforced per-disposition: reported findings are checked directly below; merged
// findings are covered by the laundering check (survivor takes their max severity,
// then must be verified); dropped crit/high are covered by the drop-refutation rule.
for (const f of ledger) checkSchema(f, 'ledger');
for (const f of (report?.findings) || []) {
  checkSchema(f, 'report');
  checkSeverityVerification(f, 'report');
  checkPostVerification(f);
}
checkReconciliation(ledger, report, ledgerById);
checkSeverityLaundering(report, ledgerById);
checkChains(ledger, report, ledgerById);
checkRollCall(report);
checkComplianceDuty(report);
checkCoverage(report, ledger);
checkWebsiteReadiness(report);
checkRemediationOrder(report);
checkEvidenceFiles(report, args.repo, ledgerById);
checkProse(report);
transcriptAudit = checkTranscriptAudit(args['transcript-audit'], args.ledger);
if (args.assurance || report?.assurance_version != null) {
  try {
    assurance = checkAssurance(report, ledger, args.repo, args.assurance, transcriptReads);
    const observed = checkObservations(report, ledger, args.repo, args.assurance);
    if (observed) {
      assurance = { ...assurance, observations: observed.observations };
      for (const message of observed.warnings) warn(`observations: ${message}`);
    }
    checkDataClassSearches(report, observed?.observations);
  } catch (e) { fail(`assurance: ${e.message}`); }
} else {
  // INVARIANT 13: a legacy report holds no observation records, so it cannot
  // claim a search, a reproduction or an interactive observation as evidence.
  if (claimsObservations(report)) fail('observations: the report cites observation-backed evidence (verification.basis, observations, an observation head or a website observation) but no evidence run was supplied; validate with --repo and --assurance under assurance_version 2, or remove the claim');
  warn('legacy audit: source delivery and semantic review evidence were not independently checked');
}

} catch (e) {
  // Malformed optional blocks must fail closed, with a machine-readable result.
  fail(`input: unable to validate artifact structure (${e.message})`);
}

// ---- output -----------------------------------------------------------------
if (args.json) {
  const exitCode = failures.length ? 1 : 0;
  console.log(JSON.stringify({ format_version: 1, ok: exitCode === 0, exit_code: exitCode,
    failures, warnings, assurance, transcript_audit: transcriptAudit, counts: { raw: ledger.length, reported: report?.findings?.length ?? 0 } }));
  process.exit(exitCode);
}
const line = '─'.repeat(70);
console.log(line);
console.log(`production-audit integrity check`);
console.log(`  ledger:  ${args.ledger}  (${ledger.length} raw findings)`);
console.log(`  report:  ${args.report}  (${report?.findings?.length ?? 0} reported findings)`);
if (args.repo) console.log(`  repo:    ${args.repo}  (evidence file verification enabled)`);
console.log(args['transcript-audit']
  ? `  transcripts: ${args['transcript-audit']}  (audit-transcript.mjs output, verdict ${transcriptAudit?.verdict ?? 'not read'})`
  : '  transcripts: not audited (no --transcript-audit given; what the workers returned was not compared with the ledger)');
console.log(line);
if (warnings.length) {
  console.log(`\n⚠  ${warnings.length} warning(s):`);
  for (const w of warnings) console.log(`   - ${w}`);
}
if (failures.length) {
  console.log(`\n✖  ${failures.length} HARD FAILURE(S) — audit is not trustworthy until resolved:`);
  for (const f of failures) console.log(`   - ${f}`);
  console.log(`\n${line}`);
  process.exit(1);
}
console.log(`\n✔  all hard invariants hold${warnings.length ? ' (see warnings above)' : ''}.`);
console.log(line);
process.exit(0);
