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
// Regression suite for audit-check.mjs
// -----------------------------------------------------------------------------
// Every case below is a bypass that an adversarial review constructed against an
// earlier version of the harness — an input representing a BAD audit that the
// harness wrongly let pass. Each is now locked: the suite asserts the harness
// gives the expected exit code. If you weaken the harness, a case here flips and
// this suite fails.
//
//   node run-tests.mjs
//
// Exit 0 = all cases behave as expected. Exit 1 = a regression.
// =============================================================================

import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS = join(HERE, 'audit-check.mjs');

// ---- helpers to build minimal valid findings -------------------------------
function finding(over = {}) {
  return {
    id: 'SEC-001', lens: 'code-audit', pass: 'security', title: 'x', category: 'security',
    location: { file: 'a.ts', line: 1, others: [] },
    issue: 'issue text', consequence: 'consequence text', severity: 'medium',
    confidence_type: 'factual',
    verification: { status: 'unverified', evidence: '', verifier_disagreed: false, note: '' },
    fix: 'fix text', dedup: { merged_from: [], also_seen_by_lenses: [] }, added_post_verification: false,
    ...over,
  };
}
const GOOD_EVIDENCE = 'a.ts:1 — `const x = req.query.id` no guard in handler';
function report(over = {}) {
  const out = {
    scope: { app: 't', lenses_selected: ['code-audit'], lenses_run: ['code-audit'] },
    reconciliation: { raw: 0, reported: 0, merged: 0, dropped: 0 },
    dropped: [], findings: [], ...over,
  };
  // Default coverage conforms to the matrix rules (a row per run lens, an
  // areas_total), derived from whatever scope the case set. Cases attacking
  // coverage itself pass their own block explicitly.
  if (!Object.prototype.hasOwnProperty.call(over, 'coverage')) {
    const runLenses = (out.scope && out.scope.lenses_run) || [];
    out.coverage = { files_total: 1, files_examined: 1, areas_total: 1, matrix: runLenses.map((l) => `${l}: all areas examined`) };
  }
  return out;
}


// One atomic finding with a matching roll-call and exact reconciliation.
function single(over = {}, reportOver = {}) {
  const f = finding(over);
  return { ledger: [f], report: report({
    scope: { lenses_selected: [f.lens], lenses_run: [f.lens] },
    reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
    findings: [f], ...reportOver,
  }) };
}
function evidenceRepo(dir) {
  mkdirSync(join(dir, 'repo'));
  writeFileSync(join(dir, 'repo', 'a.ts'), 'const x = 1;\n');
  writeFileSync(join(dir, 'outside.ts'), 'const outside = true;\n');
}
const VERIFIED = { status: 'verified', evidence: GOOD_EVIDENCE };

// Website coverage is a scoped review record, not another findings ledger.
const WEBSITE_TOPICS = [
  'journeys', 'identity-navigation', 'access-security', 'commerce',
  'reliability-cost', 'interaction-states', 'mobile-accessibility', 'performance',
  'discovery-sharing', 'privacy-measurement', 'content-brand', 'layout-features',
];
function websiteAudit(change = () => {}) {
  const r = report();
  r.scope.review_profiles = ['website-readiness'];
  const website = {
    topics: WEBSITE_TOPICS.map((id) => ({
      id, owner: 'code-audit', applicability: 'applicable',
      reason: 'Review the recorded fixture surface.', status: 'assessed',
      surfaces: ['/fixture: initial state'],
      evidence: [{ mode: 'source', ref: 'a.ts:1, fixture source review' }],
      finding_ids: [], limitations: [],
    })),
    features: Array.from({ length: 24 }, (_, i) => ({
      id: `OPT-${String(i + 1).padStart(2, '0')}`, presence: 'absent',
      decision: 'not_needed', reason: 'The fixture product has no approved task requiring this feature.',
      finding_ids: [], evidence: [], limitations: [],
    })),
  };
  r.coverage.website_readiness = website;
  const ledger = [];
  change(website, r, ledger);
  return { ledger, report: r };
}
function deferWebsiteOwner(w, r) {
  r.scope.lenses_selected.push('performance');
  r.scope.lenses_deferred = ['performance'];
  r.scope.partial = true;
  Object.assign(w.topics[7], {
    owner: 'performance', status: 'partial',
    limitations: ['Performance measurements are pending on the supported phone.'],
  });
}

// ---- the cases --------------------------------------------------------------
const cases = [
  {
    name: 'baseline: a clean verified critical PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } })],
      remediation_order: [{ id: 'SEC-001', reason: 'only critical; fix first' }],
    }),
  },
  {
    name: 'severity laundering: ledger critical, report relabels same id to low',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } })],
    }),
  },
  {
    name: 'legit downgrade: ledger high → report medium WITH recorded calibration passes',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'medium', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: true, note: 'bounded by global rate limit' } })],
    }),
  },
  {
    name: 'merged critical: a critical merged into a benign (low) survivor',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-010', severity: 'low' }),
      finding({ id: 'SEC-011', severity: 'critical' }),
    ],
    report: report({
      reconciliation: { raw: 2, reported: 1, merged: 1, dropped: 0 },
      findings: [finding({ id: 'SEC-010', severity: 'low', dedup: { merged_from: ['SEC-011'], also_seen_by_lenses: [] } })],
    }),
  },
  {
    name: 'capped at critical: a "capped" finding shipped at critical severity',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'capped', evidence: '', verifier_disagreed: false, note: 'no time' } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'capped', evidence: '', verifier_disagreed: false, note: 'no time' } })],
    }),
  },
  {
    name: 'junk evidence: critical verified with evidence "x"',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: 'x', verifier_disagreed: false, note: '' } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: 'x', verifier_disagreed: false, note: '' } })],
    }),
  },
  {
    name: 'verified medium with empty evidence (verified means code was read, at any tier)',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'medium', verification: { status: 'verified', evidence: '', verifier_disagreed: false, note: '' } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'medium', verification: { status: 'verified', evidence: '', verifier_disagreed: false, note: '' } })],
    }),
  },
  {
    name: 'wrong category: a code-audit IDOR hidden under category "analytics"',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', category: 'analytics', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'critical', category: 'analytics', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    }),
  },
  {
    // CONSEQUENCE ROUTING: code-audit's UI/UX pass surfaces real access barriers
    // (keyboard traps, unlabelled controls). Categorised by consequence they are
    // `accessibility` and keep their severity — the same grant frontend-robustness
    // and mobile-and-responsive already have. The registry has promised this
    // routing since the initial release; this case makes the harness honour it.
    name: 'code-audit access barrier at category accessibility (consequence routing) PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'UIUX-003', category: 'accessibility', severity: 'high', title: 'Keyboard trap in the payment modal', issue: 'Focus cannot leave the modal via keyboard', consequence: 'Keyboard-only users cannot complete checkout', verification: { status: 'verified', evidence: 'modal.tsx:44 — `onKeyDown` swallows Tab; no focus release' } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'UIUX-003', category: 'accessibility', severity: 'high', title: 'Keyboard trap in the payment modal', issue: 'Focus cannot leave the modal via keyboard', consequence: 'Keyboard-only users cannot complete checkout', verification: { status: 'verified', evidence: 'modal.tsx:44 — `onKeyDown` swallows Tab; no focus release' } })],
      remediation_order: [{ id: 'UIUX-003', reason: 'blocks checkout for keyboard users; small focused fix' }],
    }),
  },
  {
    // The grant is per-lens, not global: a lens that does not own accessibility
    // still cannot file under it.
    name: 'wrong category: a performance finding under category accessibility FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'PERF-002', lens: 'performance', category: 'accessibility', severity: 'low' })],
    report: report({
      scope: { app: 't', lenses_selected: ['performance'], lenses_run: ['performance'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'PERF-002', lens: 'performance', category: 'accessibility', severity: 'low' })],
    }),
  },
  {
    name: 'design-aesthetic at high must cap (cosmetic → max medium)',
    expect: 'fail',
    ledger: [finding({ id: 'UIUX-001', category: 'design-aesthetic', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'UIUX-001', category: 'design-aesthetic', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } })],
    }),
  },
  {
    name: 'design-aesthetic at medium (capped, reports separately) passes',
    expect: 'pass',
    ledger: [finding({ id: 'UIUX-002', category: 'design-aesthetic', severity: 'medium' })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'UIUX-002', category: 'design-aesthetic', severity: 'medium' })],
    }),
  },
  {
    // THE BOUNDARY (the easy-to-forget half): an interaction/robustness failure that arrives through the
    // UX lens — "no error state → blank screen on API failure" — is category `frontend`, NOT design-aesthetic,
    // and must KEEP its high severity. If the cap over-reached to all UX findings, this would wrongly fail.
    name: 'interaction failure via UX lens at high is NOT capped (frontend, keeps severity)',
    expect: 'pass',
    ledger: [finding({ id: 'FE-010', lens: 'frontend-robustness', category: 'frontend', severity: 'high', verification: { status: 'verified', evidence: 'feed.tsx:40 — no catch/error UI; fetch rejection renders null' } })],
    report: report({
      scope: { app: 't', lenses_selected: ['frontend-robustness'], lenses_run: ['frontend-robustness'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'FE-010', lens: 'frontend-robustness', category: 'frontend', severity: 'high', verification: { status: 'verified', evidence: 'feed.tsx:40 — no catch/error UI; fetch rejection renders null', verifier_disagreed: false, note: '' } })],
      remediation_order: [{ id: 'FE-010', reason: 'blank screen on API failure; user-visible' }],
    }),
  },
  {
    name: 'bad prefix: a data-privacy finding carrying id ZZZ-001',
    expect: 'fail',
    ledger: [finding({ id: 'ZZZ-001', lens: 'data-privacy', category: 'privacy', severity: 'medium' })],
    report: report({
      scope: { app: 't', lenses_selected: ['data-privacy'], lenses_run: ['data-privacy'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'ZZZ-001', lens: 'data-privacy', category: 'privacy', severity: 'medium' })],
    }),
  },
  {
    name: 'attack-path with no chain block (dodging chain validation)',
    expect: 'fail',
    ledger: [finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE }, confidence_type: 'reasoning' })],
    report: report({
      scope: { app: 't', lenses_selected: ['adversary-emulation'], lenses_run: ['adversary-emulation'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: 'traced' } })],
    }),
  },
  {
    name: 'chain references a fabricated component finding',
    expect: 'fail',
    ledger: [finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'x' }, chain: { objective: 'o', steps: ['s'], component_findings: ['DOES-NOT-EXIST-999'] } })],
    report: report({
      scope: { app: 't', lenses_selected: ['adversary-emulation'], lenses_run: ['adversary-emulation'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: 'traced' }, chain: { objective: 'o', steps: ['s'], component_findings: ['DOES-NOT-EXIST-999'] } })],
    }),
  },
  {
    name: 'one-char drop reason on a critical (burying a finding)',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-001', reason: 'x' }],
      findings: [],
    }),
  },
  {
    name: 'legit drop: a critical refuted with evidence passes',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-001', reason: 'guard exists at a.ts:22; false positive', verification: { status: 'refuted', evidence: 'a.ts:22 — `if (uid !== session.uid) return 403`', verifier_disagreed: true, note: 'refuted' } }],
      findings: [],
    }),
  },
  {
    name: 'malformed report: report.json is a bare array',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    rawReport: '[]',
  },
  {
    name: 'silently skipped lens: selected but not run and not deferred',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'data-privacy'], lenses_run: ['code-audit'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    // THE COMPLIANCE-DUTY GATE: special-category data present, but the duty folded into
    // "not applicable — no stated SOC 2 goal" with no compliance coverage. The exact failure
    // a prior dogfood run surfaced. A legal duty is in scope by data class, not by stated goal.
    name: 'compliance duty: special-category data + soc2 excluded as not-applicable + no coverage FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit'], lenses_run: ['code-audit'], excluded_not_applicable: { 'soc2-compliance': 'no stated SOC 2 goal for a solo pre-launch product' } },
      stack_profile: { language: 'typescript', data_classes: ['special-category:health', 'children'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    name: 'compliance duty: SOC 2 certification deferred BUT the duty covered by a compliance finding PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'PRIV-001', lens: 'data-privacy', category: 'compliance', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      scope: { app: 't', lenses_selected: ['data-privacy'], lenses_run: ['data-privacy'], excluded_not_applicable: { 'soc2-compliance': 'SOC 2 certification deferred — no B2B buyer' } },
      stack_profile: { language: 'typescript', data_classes: ['special-category:health', 'children'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'PRIV-001', lens: 'data-privacy', category: 'compliance', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } })],
      remediation_order: [{ id: 'PRIV-001', reason: 'regulated data; compliance duty' }],
    }),
  },
  {
    // The gate is NARROW: ordinary personal data carries no special duty, so it must NOT fire
    // (else every app with a login would be forced into a compliance pass).
    name: 'compliance duty: ordinary personal data only (no regulated class) does NOT trigger the gate',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit'], lenses_run: ['code-audit'], excluded_not_applicable: { 'soc2-compliance': 'no buyer' } },
      stack_profile: { language: 'typescript', data_classes: ['personal'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    name: 'chain root_cause: re-narrated chain folding into a reported component PASSES',
    expect: 'pass',
    ledger: [
      finding({ id: 'PRIV-001', lens: 'data-privacy', category: 'privacy', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'o', steps: ['s'], component_findings: ['PRIV-001'], root_cause_finding: 'PRIV-001' } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['data-privacy', 'adversary-emulation'], lenses_run: ['data-privacy', 'adversary-emulation'] },
      reconciliation: { raw: 2, reported: 2, merged: 0, dropped: 0 },
      findings: [
        finding({ id: 'PRIV-001', lens: 'data-privacy', category: 'privacy', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: 'traced' }, chain: { objective: 'o', steps: ['s'], component_findings: ['PRIV-001'], root_cause_finding: 'PRIV-001' } }),
      ],
      remediation_order: [{ id: 'PRIV-001', reason: 'root cause of chain; fix first' }],
    }),
  },
  {
    // A re-narrated chain must fold into a REAL, REPORTED component — else the renderer would
    // collapse it onto something that isn't there (hiding the chain) or onto a non-component.
    name: 'chain root_cause: references an id that is not a reported component FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'PRIV-001', lens: 'data-privacy', category: 'privacy', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'o', steps: ['s'], component_findings: ['PRIV-001'], root_cause_finding: 'PRIV-999' } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['data-privacy', 'adversary-emulation'], lenses_run: ['data-privacy', 'adversary-emulation'] },
      reconciliation: { raw: 2, reported: 2, merged: 0, dropped: 0 },
      findings: [
        finding({ id: 'PRIV-001', lens: 'data-privacy', category: 'privacy', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: 'traced' }, chain: { objective: 'o', steps: ['s'], component_findings: ['PRIV-001'], root_cause_finding: 'PRIV-999' } }),
      ],
    }),
  },
  {
    // CONTENT (user-facing copy) is a capped polish axis, like design-aesthetic: cosmetic-credibility,
    // never a readiness blocker. A content finding at high must cap to medium.
    name: 'content finding at high must cap (user-facing copy → max medium)',
    expect: 'fail',
    ledger: [finding({ id: 'COPY-001', lens: 'anti-slop-writing', category: 'content', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      scope: { app: 't', lenses_selected: ['anti-slop-writing'], lenses_run: ['anti-slop-writing'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'COPY-001', lens: 'anti-slop-writing', category: 'content', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE, verifier_disagreed: false, note: '' } })],
    }),
  },
  {
    name: 'content finding at medium (anti-slop-writing, its own capped section) PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'COPY-002', lens: 'anti-slop-writing', category: 'content', severity: 'medium' })],
    report: report({
      scope: { app: 't', lenses_selected: ['anti-slop-writing'], lenses_run: ['anti-slop-writing'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'COPY-002', lens: 'anti-slop-writing', category: 'content', severity: 'medium' })],
    }),
  },
  {
    // Ownership: only anti-slop-writing owns `content`. A code-audit finding mislabelled content
    // (to dodge the readiness tiers, or by mistake) is an implausible category for the lens.
    name: 'wrong lens: a code-audit finding under category content FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', lens: 'code-audit', category: 'content', severity: 'medium' })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', lens: 'code-audit', category: 'content', severity: 'medium' })],
    }),
  },

  // ---- INVARIANT 6 extensions: chain ↔ reconciliation integrity ---------------
  // These lock a dogfood defect: chains referencing findings that
  // reconciliation dropped (refute-orphan) or merged (merge-orphan).

  {
    // THE REFUTE-ORPHAN: SEC-002 refuted, but CHAIN-001 still references it as a
    // component. The chain's severity rested on SEC-002; with it gone, the chain is
    // built on a claim the audit no longer stands behind.
    name: 'chain component references a DROPPED (refuted) finding FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'SEC-002', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'SEC-002 — escalate'], component_findings: ['SEC-001', 'SEC-002'] } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'adversary-emulation'], lenses_run: ['code-audit', 'adversary-emulation'] },
      reconciliation: { raw: 3, reported: 2, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-002', reason: 'guard exists at route.ts:22; false positive confirmed', verification: { status: 'refuted', evidence: 'route.ts:22 — `if (!auth) return 403`', verifier_disagreed: true, note: 'refuted' } }],
      findings: [
        finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'SEC-002 — escalate'], component_findings: ['SEC-001', 'SEC-002'] } }),
      ],
    }),
  },
  {
    // THE MERGE-ORPHAN: SCALE-004 merged into SCALE-005, but CHAIN-005 still
    // references the dead child id. The claim survives under a new id; the chain
    // reference must be rewritten to the surviving parent.
    name: 'chain component references a MERGED finding FAILS (should reference survivor)',
    expect: 'fail',
    ledger: [
      finding({ id: 'SCALE-004', lens: 'scaling-audit', category: 'scaling', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'SCALE-005', lens: 'scaling-audit', category: 'scaling', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'CHAIN-005', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'cost abuse', steps: ['SCALE-004 — bonus doubling'], component_findings: ['SCALE-004'] } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['scaling-audit', 'adversary-emulation'], lenses_run: ['scaling-audit', 'adversary-emulation'] },
      reconciliation: { raw: 3, reported: 2, merged: 1, dropped: 0 },
      findings: [
        finding({ id: 'SCALE-005', lens: 'scaling-audit', category: 'scaling', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE }, dedup: { merged_from: ['SCALE-004'], also_seen_by_lenses: [] } }),
        finding({ id: 'CHAIN-005', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'cost abuse', steps: ['SCALE-004 — bonus doubling'], component_findings: ['SCALE-004'] } }),
      ],
    }),
  },
  {
    // CHAIN TEXT ORPHAN: component_findings correctly references only the reconciled
    // set, but the chain's step prose still names a dropped finding id.
    name: 'chain step text references a DROPPED finding id FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'SEC-002', severity: 'medium' }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'If SEC-002 also holds, blast radius widens'], component_findings: ['SEC-001'] } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'adversary-emulation'], lenses_run: ['code-audit', 'adversary-emulation'] },
      reconciliation: { raw: 3, reported: 2, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-002', reason: 'in-memory rendering confirmed; path not traversable' }],
      findings: [
        finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'If SEC-002 also holds, blast radius widens'], component_findings: ['SEC-001'] } }),
      ],
      // remediation_order supplied so the dropped-id-in-prose reference is this
      // case's only possible failure (mirrors the A11Y variant below).
      remediation_order: [
        { id: 'SEC-001', reason: 'the entry point; closing it breaks the chain' },
        { id: 'CHAIN-001', reason: 'chain persists until the entry point is closed' },
      ],
    }),
  },
  {
    // CHAIN TEXT ORPHAN, digit-bearing prefix: same attack as above but the dropped
    // id's prefix contains digits (A11Y). The prose scanner must extract these too —
    // a pure-letter-only regex lets A11Y/SOC2/I18N references evade the check.
    // remediation_order is supplied so the ONLY possible failure is the prose reference.
    name: 'chain step text references a DROPPED A11Y finding (digit-bearing prefix) FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'A11Y-001', lens: 'accessibility', category: 'accessibility', severity: 'medium' }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'A11Y-001 keeps the victim from noticing the prompt'], component_findings: ['SEC-001'] } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'accessibility', 'adversary-emulation'], lenses_run: ['code-audit', 'accessibility', 'adversary-emulation'] },
      reconciliation: { raw: 3, reported: 2, merged: 0, dropped: 1 },
      dropped: [{ id: 'A11Y-001', reason: 'focus trap not reproducible; modal releases focus' }],
      findings: [
        finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'A11Y-001 keeps the victim from noticing the prompt'], component_findings: ['SEC-001'] } }),
      ],
      remediation_order: [
        { id: 'SEC-001', reason: 'the entry point; closing it breaks the chain' },
        { id: 'CHAIN-001', reason: 'chain persists until the entry point is closed' },
      ],
    }),
  },
  {
    // SEVERITY-BASIS ORPHAN: chain components are all reconciled, but severity_basis
    // lists a dropped finding whose severity drove the chain's critical rating.
    name: 'chain severity_basis references a dropped finding FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'SEC-002', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry'], component_findings: ['SEC-001'], severity_basis: ['SEC-001', 'SEC-002'] } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'adversary-emulation'], lenses_run: ['code-audit', 'adversary-emulation'] },
      reconciliation: { raw: 3, reported: 2, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-002', reason: 'guard exists; false positive confirmed', verification: { status: 'refuted', evidence: 'route.ts:22 — `if (!auth) return 403`', verifier_disagreed: true, note: 'refuted' } }],
      findings: [
        finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'critical', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry'], component_findings: ['SEC-001'], severity_basis: ['SEC-001', 'SEC-002'] } }),
      ],
    }),
  },
  {
    // CLEAN CHAIN: all component refs, text refs, and severity_basis point to
    // reconciled reported findings. The positive case for the new checks.
    name: 'chain with all references properly reconciled (incl. severity_basis) PASSES',
    expect: 'pass',
    ledger: [
      finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'FE-001', lens: 'frontend-robustness', category: 'frontend', severity: 'medium' }),
      finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'FE-001 — exfil via client'], component_findings: ['SEC-001', 'FE-001'], severity_basis: ['SEC-001', 'FE-001'] } }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'frontend-robustness', 'adversary-emulation'], lenses_run: ['code-audit', 'frontend-robustness', 'adversary-emulation'] },
      reconciliation: { raw: 3, reported: 3, merged: 0, dropped: 0 },
      findings: [
        finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
        finding({ id: 'FE-001', lens: 'frontend-robustness', category: 'frontend', severity: 'medium' }),
        finding({ id: 'CHAIN-001', lens: 'adversary-emulation', category: 'attack-path', severity: 'high', confidence_type: 'reasoning', verification: { status: 'verified', evidence: GOOD_EVIDENCE, note: 'traced' }, chain: { objective: 'exfil', steps: ['SEC-001 — entry', 'FE-001 — exfil via client'], component_findings: ['SEC-001', 'FE-001'], severity_basis: ['SEC-001', 'FE-001'] } }),
      ],
      remediation_order: [{ id: 'SEC-001', reason: 'entry point; fix first' }, { id: 'CHAIN-001', reason: 'chain requires SEC-001' }],
    }),
  },

  // ---- INVARIANT 9: coverage promoted to gate ---------------------------------
  {
    name: 'coverage: no coverage block FAILS (was warning, now gate)',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: { ...report({ reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 }, findings: [finding({ id: 'SEC-001', severity: 'low' })] }), coverage: undefined },
  },
  {
    // A conforming matrix is supplied so the files shortfall is this case's
    // only possible failure (the matrix rules have their own cases below).
    name: 'coverage: incomplete without scope.partial FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      coverage: { files_total: 100, files_examined: 30, areas_total: 1, matrix: ['code-audit: all areas examined'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    name: 'coverage: incomplete WITH scope.partial=true PASSES (acknowledged gap)',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit'], lenses_run: ['code-audit'], partial: true },
      coverage: { files_total: 100, files_examined: 30, areas_total: 1, matrix: ['code-audit: all areas examined'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    // HOLLOW LENS COVERAGE: files add up, but nothing states which lens covered
    // what — per-lens coverage is implied, not measured (coverage-matrix.md).
    name: 'coverage matrix: lenses ran but no matrix at all FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      coverage: { files_total: 1, files_examined: 1 },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    name: 'coverage matrix: a run lens has no row in the matrix FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-001', severity: 'low' }),
      finding({ id: 'PERF-001', lens: 'performance', category: 'performance', severity: 'low' }),
    ],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'performance'], lenses_run: ['code-audit', 'performance'] },
      coverage: { files_total: 2, files_examined: 2, areas_total: 1, matrix: ['code-audit: all areas examined'] },
      reconciliation: { raw: 2, reported: 2, merged: 0, dropped: 0 },
      findings: [
        finding({ id: 'SEC-001', severity: 'low' }),
        finding({ id: 'PERF-001', lens: 'performance', category: 'performance', severity: 'low' }),
      ],
    }),
  },
  {
    // COVERAGE PADDING: the matrix claims a lens that never ran, inflating the
    // apparent breadth of the audit.
    name: 'coverage matrix: row claims a lens that neither ran nor was deferred FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      coverage: { files_total: 1, files_examined: 1, areas_total: 1, matrix: ['code-audit: all areas examined', 'scaling-audit: all areas examined'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    name: 'coverage matrix: matrix present but areas_total missing FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      coverage: { files_total: 1, files_examined: 1, matrix: ['code-audit: all areas examined'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    // THE BOUNDARY: a deferred lens may sit in the matrix as an empty row — that
    // is exactly how a staged run stays honest (coverage-matrix.md). Only rows
    // for lenses that neither ran nor were deferred are illegal.
    name: 'coverage matrix: rows for every run lens plus a deferred lens\'s row PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      scope: { app: 't', lenses_selected: ['code-audit', 'performance'], lenses_run: ['code-audit'], lenses_deferred: ['performance'], partial: true },
      coverage: { files_total: 1, files_examined: 1, areas_total: 1, matrix: ['code-audit: all areas examined', 'performance: deferred — not yet run'] },
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },

  // ---- INVARIANT 10: remediation order ----------------------------------------
  {
    name: 'remediation order: critical finding with no remediation_order FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    }),
  },
  {
    name: 'remediation order: gating finding missing from order FAILS',
    expect: 'fail',
    ledger: [
      finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      finding({ id: 'SEC-002', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
    ],
    report: report({
      reconciliation: { raw: 2, reported: 2, merged: 0, dropped: 0 },
      findings: [
        finding({ id: 'SEC-001', severity: 'critical', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
        finding({ id: 'SEC-002', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } }),
      ],
      remediation_order: [{ id: 'SEC-001', reason: 'only included one' }],
    }),
  },
  {
    name: 'remediation order: entry without reason FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'high', verification: { status: 'verified', evidence: GOOD_EVIDENCE } })],
      remediation_order: [{ id: 'SEC-001', reason: '' }],
    }),
  },
  {
    name: 'remediation order: no gating findings = no order required PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'medium' })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'medium' })],
    }),
  },

  // ---- INVARIANT 12: prose quality (slop detection) ---------------------------
  {
    name: 'prose: finding title contains "delve" FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low', title: 'We delve into the auth issue' })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low', title: 'We delve into the auth issue' })],
    }),
  },
  {
    name: 'prose: finding consequence contains "game-changer" FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low', consequence: 'This is a game-changer for the attacker' })],
    report: report({
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low', consequence: 'This is a game-changer for the attacker' })],
    }),
  },
  {
    name: 'prose: report summary contains "in conclusion" FAILS',
    expect: 'fail',
    ledger: [finding({ id: 'SEC-001', severity: 'low' })],
    report: report({
      summary: 'In conclusion the app is insecure.',
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low' })],
    }),
  },
  {
    name: 'prose: clean technical language PASSES',
    expect: 'pass',
    ledger: [finding({ id: 'SEC-001', severity: 'low', title: 'Missing CSRF token on POST /api/users', issue: 'The handler accepts mutations without a CSRF token', consequence: 'An attacker can forge requests from an authenticated session', fix: 'Add CSRF middleware to all state-changing routes' })],
    report: report({
      summary: '1 low-severity finding. No gating issues.',
      reconciliation: { raw: 1, reported: 1, merged: 0, dropped: 0 },
      findings: [finding({ id: 'SEC-001', severity: 'low', title: 'Missing CSRF token on POST /api/users', issue: 'The handler accepts mutations without a CSRF token', consequence: 'An attacker can forge requests from an authenticated session', fix: 'Add CSRF middleware to all state-changing routes' })],
    }),
  },
  // ---- the worked examples: the committed fixtures run end-to-end -------------
  // These lock the fixtures themselves: fixtures/pass is a complete valid audit
  // (gates clean), fixtures/fail is a broken one (rejected with exit 1 — a
  // gate failure, not an input error). If either fixture rots, this flips.
  {
    name: 'fixtures/pass: the complete worked example gates clean PASSES',
    expect: 'pass',
    fixtureDir: 'fixtures/pass',
  },
  {
    name: 'fixtures/fail: the broken worked example is rejected as untrustworthy (exit 1) FAILS',
    expect: 'fail',
    expectExit: 1,
    fixtureDir: 'fixtures/fail',
  },

  // ---- design lenses: category ownership and the consequence boundary --------
  {
    name: 'impeccable: design-system finding at medium PASSES',
    expect: 'pass',
    ...single({ id: 'IMP-001', lens: 'impeccable-audit', category: 'design-aesthetic' }),
  },
  {
    name: 'taste: contextual visual finding at medium PASSES',
    expect: 'pass',
    ...single({ id: 'TASTE-001', lens: 'taste-audit', category: 'design-aesthetic', confidence_type: 'reasoning' }),
  },
  {
    name: 'impeccable: security cannot be hidden in a design lens FAILS',
    expect: 'fail',
    ...single({ id: 'IMP-001', lens: 'impeccable-audit', category: 'security' }),
  },
  {
    name: 'taste: cannot claim frontend ownership to evade the polish cap FAILS',
    expect: 'fail',
    ...single({ id: 'TASTE-001', lens: 'taste-audit', category: 'frontend', severity: 'high', verification: VERIFIED }, { remediation_order: [{ id: 'TASTE-001', reason: 'test order' }] }),
  },
  {
    name: 'impeccable: verified access barrier keeps high severity PASSES',
    expect: 'pass',
    ...single({ id: 'IMP-001', lens: 'impeccable-audit', category: 'accessibility', severity: 'high', verification: VERIFIED }, { remediation_order: [{ id: 'IMP-001', reason: 'restore keyboard access' }] }),
  },
  {
    name: 'taste: visual preference at high FAILS',
    expect: 'fail',
    ...single({ id: 'TASTE-001', lens: 'taste-audit', category: 'design-aesthetic', severity: 'high', verification: VERIFIED }),
  },
  {
    name: 'impeccable: borrowing the taste prefix FAILS',
    expect: 'fail',
    ...single({ id: 'TASTE-001', lens: 'impeccable-audit', category: 'design-aesthetic' }),
  },
  // ---- evidence: local fixtures, not existence checks against the maintainer's repo
  {
    name: 'evidence: a supplied nonexistent repo cannot skip verification FAILS',
    expect: 'fail',
    expectExit: 1,
    repo: 'missing-repo',
    ...single(),
  },
  {
    name: 'evidence: a real in-repo file and line PASSES',
    expect: 'pass',
    repo: 'repo', setup: evidenceRepo,
    ...single({ verification: VERIFIED }),
  },
  {
    name: 'evidence: relative traversal outside the repo FAILS',
    expect: 'fail',
    expectExit: 1,
    repo: 'repo', setup: evidenceRepo,
    ...single({ location: { file: '../outside.ts', line: 1 } }),
  },
  {
    name: 'evidence: symlink escape outside the repo FAILS',
    expect: 'fail',
    expectExit: 1,
    repo: 'repo', setup: (dir) => { evidenceRepo(dir); symlinkSync('../outside.ts', join(dir, 'repo', 'escape.ts')); },
    ...single({ location: { file: 'escape.ts', line: 1 } }),
  },
  {
    name: 'evidence: directory cannot stand in for a cited file FAILS',
    expect: 'fail',
    expectExit: 1,
    repo: 'repo', setup: (dir) => { evidenceRepo(dir); mkdirSync(join(dir, 'repo', 'folder')); },
    ...single({ location: { file: 'folder', line: null } }),
  },
  {
    name: 'evidence: zero is not a source line FAILS',
    expect: 'fail',
    ...single({ location: { file: 'a.ts', line: 0 } }),
  },
  {
    name: 'evidence: secondary citations are checked too FAILS',
    expect: 'fail',
    repo: 'repo', setup: evidenceRepo,
    ...single({ location: { file: 'a.ts', line: 1, others: ['missing.ts:1'] } }),
  },
  {
    name: 'evidence: dropped high refutation cannot cite a missing file FAILS',
    expect: 'fail',
    repo: 'repo', setup: evidenceRepo,
    ledger: [finding({ severity: 'high' })],
    report: report({ reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-001', reason: 'Guard prevents the reported failure', verification: { status: 'refuted', evidence: 'missing.ts:1 contains the rejecting guard' } }] }),
  },
  // ---- reconciliation: sets must not conceal duplicate or invented entries ---
  {
    name: 'reconciliation: missing declared counts FAILS',
    expect: 'fail',
    ...single({}, { reconciliation: {} }),
  },
  {
    name: 'reconciliation: duplicate report id cannot disappear into a Set FAILS',
    expect: 'fail',
    ...single({}, { findings: [finding(), finding()] }),
  },
  {
    name: 'reconciliation: duplicate dropped id FAILS',
    expect: 'fail',
    ledger: [finding()],
    report: report({ reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 }, dropped: [
      { id: 'SEC-001', reason: 'Not reachable from this application' },
      { id: 'SEC-001', reason: 'Not reachable from this application' },
    ] }),
  },
  {
    name: 'reconciliation: a merged id has exactly one survivor FAILS',
    expect: 'fail',
    ledger: [finding(), finding({ id: 'SEC-002' }), finding({ id: 'SEC-003' })],
    report: report({ reconciliation: { raw: 3, reported: 2, merged: 1, dropped: 0 }, findings: [
      finding({ dedup: { merged_from: ['SEC-003'] } }), finding({ id: 'SEC-002', dedup: { merged_from: ['SEC-003'] } }),
    ] }),
  },
  // ---- coverage: a denominator must be a real count, and a lens an exact id ---
  {
    name: 'coverage: negative file counts FAILS',
    expect: 'fail',
    ...single({}, { coverage: { files_total: -1, files_examined: -1, areas_total: 1, matrix: ['code-audit: complete'] } }),
  },
  {
    name: 'coverage: examined cannot exceed total FAILS',
    expect: 'fail',
    ...single({}, { coverage: { files_total: 1, files_examined: 2, areas_total: 1, matrix: ['code-audit: complete'] } }),
  },
  {
    name: 'coverage: fractional counts FAILS',
    expect: 'fail',
    ...single({}, { coverage: { files_total: 1.5, files_examined: 1.5, areas_total: 1, matrix: ['code-audit: complete'] } }),
  },
  {
    name: 'coverage: fractional area count FAILS',
    expect: 'fail',
    ...single({}, { coverage: { files_total: 1, files_examined: 1, areas_total: 0.5, matrix: ['code-audit: complete'] } }),
  },
  {
    name: 'coverage: substring in a prose row cannot impersonate a lens FAILS',
    expect: 'fail',
    ...single({}, { coverage: { files_total: 1, files_examined: 1, areas_total: 1, matrix: ['not-code-audit: complete'] } }),
  },
  {
    name: 'coverage: exact lens in an object row PASSES',
    expect: 'pass',
    ...single({}, { coverage: { files_total: 1, files_examined: 1, areas_total: 1, matrix: [{ lens: 'code-audit', areas: { source: 'covered' } }] } }),
  },
  {
    name: 'coverage: duplicate lens rows FAILS',
    expect: 'fail',
    ...single({}, { coverage: { files_total: 1, files_examined: 1, areas_total: 1, matrix: ['code-audit: complete', 'code-audit: complete'] } }),
  },
  {
    name: 'roll-call: unknown selected and run lens FAILS',
    expect: 'fail',
    ...single({}, { scope: { lenses_selected: ['code-audit', 'invented'], lenses_run: ['code-audit', 'invented'] } }),
  },
  {
    name: 'roll-call: a lens cannot be both run and deferred FAILS',
    expect: 'fail',
    ...single({}, { scope: { partial: true, lenses_selected: ['code-audit'], lenses_run: ['code-audit'], lenses_deferred: ['code-audit'] } }),
  },
  {
    name: 'roll-call: deferred work cannot masquerade as complete FAILS',
    expect: 'fail',
    ...single({}, { scope: { lenses_selected: ['code-audit', 'performance'], lenses_run: ['code-audit'], lenses_deferred: ['performance'] } }),
  },
  // ---- machine-readable output and argument validation -----------------------
  {
    name: 'json: passing gate emits a single result object PASSES',
    expect: 'pass',
    args: ['--json'], json: true,
    ...single(),
  },
  {
    name: 'json: failing gate retains exit 1 and structured failures FAILS',
    expect: 'fail',
    expectExit: 1,
    args: ['--json'], json: true,
    ...single({ severity: 'high' }),
  },
  {
    name: 'json: unknown flag is an input error with structured output FAILS',
    expect: 'fail',
    expectExit: 2,
    args: ['--json', '--typo'], json: true,
    ...single(),
  },
  {
    name: 'args: missing repo argument is not silently ignored FAILS',
    expect: 'fail',
    expectExit: 2,
    args: ['--repo'],
    ...single(),
  },
  {
    name: 'shape: invalid findings array yields a diagnostic instead of a crash FAILS',
    expect: 'fail',
    expectExit: 1,
    args: ['--json'], json: true,
    ledger: [], report: { findings: {}, dropped: [], reconciliation: {} },
  },
  {
    name: 'evidence: dropped refutation inherited from ledger is still checked FAILS',
    expect: 'fail',
    expectExit: 1,
    repo: 'repo', setup: evidenceRepo,
    ledger: [finding({ severity: 'high', verification: { status: 'refuted', evidence: 'missing.ts:1 contains the rejecting guard' } })],
    report: report({ reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 }, dropped: [{ id: 'SEC-001', reason: 'Guard prevents the reported failure' }] }),
  },
  {
    name: 'evidence: symlink to a file inside the repository PASSES',
    expect: 'pass',
    repo: 'repo', setup: (dir) => { evidenceRepo(dir); symlinkSync('a.ts', join(dir, 'repo', 'alias.ts')); },
    ...single({ location: { file: 'alias.ts', line: 1 } }),
  },
  {
    name: 'roll-call: missing selection cannot skip deferred-work checks FAILS',
    expect: 'fail',
    ...single({}, { scope: { lenses_run: ['code-audit'], lenses_deferred: ['performance'] } }),
  },
  {
    name: 'reconciliation: duplicate raw id with a fabricated merge to balance counts FAILS',
    expect: 'fail',
    ledger: [finding(), finding()],
    report: report({ reconciliation: { raw: 2, reported: 1, merged: 1, dropped: 0 }, findings: [finding({ dedup: { merged_from: ['SEC-404'] } })] }),
  },
  {
    name: 'limitations: named visual gaps survive the renderer PASSES',
    expect: 'pass',
    renderIncludes: 'Dark-theme screenshots were not available.',
    ...single({}, { limitations: ['Dark-theme screenshots were not available.'] }),
  },
  {
    name: 'limitations: a non-array must not disappear in rendering FAILS',
    expect: 'fail',
    ...single({}, { limitations: 'No browser was available' }),
  },
  {
    name: 'limitations: empty entries are not coverage explanations FAILS',
    expect: 'fail',
    ...single({}, { limitations: [''] }),
  },
  {
    name: 'limitations: generated filler in the delivered gap section FAILS',
    expect: 'fail',
    ...single({}, { limitations: ['In conclusion no browser was available.'] }),
  },
];

// Delivery must invoke the gate even when the caller skips it.
cases.push({ name: 'renderer: invalid audit cannot claim a passed harness FAILS',
  expect: 'fail', renderReject: true, ...single({}, { reconciliation: {} }) });
cases.push({ name: 'renderer: report without ledger cannot claim a passed harness FAILS',
  expect: 'pass', renderReject: true, removeLedgerBeforeRender: true, ...single() });

// render-report.mjs --verify: the delivered report.md is checked against a fresh render of
// the report.json beside it (report-format.md, "Verifying a delivered report.md"). Each case
// gates, renders onto report.md, applies `change`, then verifies. `expect` is the gate's verdict
// before the render; `verify` holds the verify's exit and what its stderr must say. Every verify
// must also leave stdout empty and report.md as it found it.
const editReport = (fn) => (dir) => { const md = join(dir, 'report.md'); writeFileSync(md, fn(readFileSync(md, 'utf8'))); };
const editJson = (fn) => (dir) => { const file = join(dir, 'report.json'); const r = JSON.parse(readFileSync(file, 'utf8')); fn(r); writeFileSync(file, JSON.stringify(r)); };
cases.push(
  {
    name: 'verify: an untouched report.md, rendered from the report.json beside it PASSES',
    expect: 'pass', verify: { exit: 0, says: 'byte for byte' }, ...single(),
  },
  {
    name: 'verify: report.md hand-edited after the render (a medium finding moved to the low tier) FAILS',
    expect: 'pass', verify: { change: editReport((t) => t.replace('### Medium (1)', '### Low (1)')), exit: 1, says: ['differs from the render', 'line'] }, ...single(),
  },
  {
    name: 'verify: report.md converted to CRLF line endings FAILS',
    expect: 'pass', verify: { change: editReport((t) => t.replace(/\n/g, '\r\n')), exit: 1, says: 'line endings' }, ...single(),
  },
  {
    name: 'verify: report.md that lost its final newline FAILS',
    expect: 'pass', verify: { change: editReport((t) => t.replace(/\n$/, '')), exit: 1, says: 'final newline' }, ...single(),
  },
  {
    name: 'verify: report.md with no report.json beside it FAILS',
    expect: 'pass', verify: { change: (dir) => rmSync(join(dir, 'report.json')), exit: 2, says: ['cannot verify', 'report.json'] }, ...single(),
  },
  {
    name: 'verify: report.json changed after the render, so report.md is the render of another report.json FAILS',
    expect: 'pass', verify: { change: editJson((r) => { r.scope.app = 'another application'; }), exit: 1, says: 'differs from the render' }, ...single(),
  },
  {
    name: 'verify: no report.md to verify FAILS',
    expect: 'pass', verify: { change: (dir) => rmSync(join(dir, 'report.md')), exit: 2, says: ['cannot verify', 'report.md'] }, ...single(),
  },
  {
    name: 'verify: report.json edited after the render into one the gate rejects cannot verify FAILS',
    expect: 'pass', verify: { change: editJson((r) => { r.reconciliation.raw = 2; }), exit: 1, says: ['the gate fails on the snapshot', 'reconciliation: stated raw=2 but actual raw=1'] }, ...single(),
  },
);

cases.push({ name: 'assurance: versioned report without independent records FAILS',
  expect: 'fail',
  ...single({}, { assurance_version: 1 }) });

// Profile bypasses first: the old gate ignored this whole coverage block.
cases.push(
  {
    name: 'website: complete declared coverage and optional omissions render without creating findings PASSES',
    expect: 'pass',
    renderIncludes: ['Website readiness coverage', ...WEBSITE_TOPICS, 'OPT-01', 'OPT-24',
      '| OPT-12 Autosave/drafts | absent | not_needed |',
      'a.ts:1, fixture source review', 'not a global pass'],
    ...websiteAudit(),
  },
  {
    name: 'website: coverage cannot hide behind an absent profile declaration FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { delete r.scope.review_profiles; }),
  },
  {
    name: 'website: declared profile without its coverage FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { delete r.coverage.website_readiness; }),
  },
  {
    name: 'website: null profile selection fails cleanly FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w, r) => { r.scope.review_profiles = null; }),
  },
  {
    name: 'website: duplicate profile selection FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { r.scope.review_profiles.push('website-readiness'); }),
  },
  {
    name: 'website: an unknown profile cannot masquerade as an audited profile FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { r.scope.review_profiles.push('invented-profile'); }),
  },
  {
    name: 'website: null coverage block fails cleanly FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w, r) => { r.coverage.website_readiness = null; }),
  },
  {
    name: 'website: omitted topic cannot disappear from the denominator FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics.pop(); }),
  },
  {
    name: 'website: duplicate topic cannot pad coverage FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics.push({ ...w.topics[0] }); }),
  },
  {
    name: 'website: unknown topic cannot substitute for required coverage FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].id = 'invented-topic'; }),
  },
  {
    name: 'website: null topic fails cleanly FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w) => { w.topics[0] = null; }),
  },
  {
    name: 'website: assessed topic without evidence FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].evidence = []; }),
  },
  {
    name: 'website: assessed topic without recorded surfaces FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].surfaces = []; }),
  },
  {
    name: 'website: invented evidence mode FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].evidence[0].mode = 'assumed'; }),
  },
  {
    name: 'website: not-applicable topic may name an unselected registered owner PASSES',
    expect: 'pass',
    renderIncludes: ['commerce', 'not_applicable', 'The fixture has no purchase or subscription flow.'],
    ...websiteAudit((w) => { Object.assign(w.topics[3], {
      owner: 'frontend-robustness', applicability: 'not_applicable', status: 'not_applicable',
      reason: 'The fixture has no purchase or subscription flow.', evidence: [], surfaces: [],
    }); }),
  },
  {
    name: 'website: not-applicable topic cannot claim assessed status FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].applicability = 'not_applicable'; }),
  },
  {
    name: 'website: not-applicable topic needs a contextual reason FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { Object.assign(w.topics[0], {
      applicability: 'not_applicable', status: 'not_applicable', reason: ' ', evidence: [], surfaces: [],
    }); }),
  },
  {
    name: 'website: excluded topic cannot claim evidence or findings FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { Object.assign(w.topics[0], {
      applicability: 'not_applicable', status: 'not_applicable', surfaces: [],
    }); }),
  },
  {
    name: 'website: invented topic owner FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].owner = 'invented-lens'; }),
  },
  {
    name: 'website: applicable owner that never ran or was selected FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].owner = 'performance'; }),
  },
  {
    name: 'website: deferred owner cannot claim an assessed topic FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { deferWebsiteOwner(w, r); w.topics[7].status = 'assessed'; }),
  },
  {
    name: 'website: named deferred topic and its limitation survive rendering PASSES',
    expect: 'pass',
    renderIncludes: ['PARTIAL audit', 'partial', 'Performance measurements are pending on the supported phone.'],
    ...websiteAudit(deferWebsiteOwner),
  },
  {
    name: 'website: partial topic cannot masquerade as complete FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { Object.assign(w.topics[0], {
      status: 'partial', limitations: ['The payment retry state was not available.'],
    }); }),
  },
  {
    name: 'website: blocked topic must name its limitation FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { r.scope.partial = true; w.topics[0].status = 'blocked'; }),
  },
  {
    name: 'website: dangling canonical finding reference FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.topics[0].finding_ids = ['SEC-404']; }),
  },
  {
    name: 'website: merged-away finding reference cannot survive reconciliation FAILS',
    expect: 'fail',
    ...websiteAudit((w, r, ledger) => {
      ledger.push(finding(), finding({ id: 'SEC-002' }));
      r.findings = [finding({ dedup: { merged_from: ['SEC-002'], also_seen_by_lenses: [] } })];
      r.reconciliation = { raw: 2, reported: 1, merged: 1, dropped: 0 };
      w.topics[0].finding_ids = ['SEC-002'];
    }),
  },
  {
    name: 'website: existing feature can cite a surviving canonical finding PASSES',
    expect: 'pass',
    renderIncludes: ['OPT-01', 'improve', 'SEC-001', 'The existing setting contradicts its documented behaviour.'],
    ...websiteAudit((w, r, ledger) => {
      ledger.push(finding()); r.findings = [finding()];
      r.reconciliation = { raw: 1, reported: 1, merged: 0, dropped: 0 };
      Object.assign(w.features[0], { presence: 'present', decision: 'improve',
        reason: 'The existing setting contradicts its documented behaviour.',
        finding_ids: ['SEC-001'], evidence: [{ mode: 'interactive', ref: '/fixture, setting reproduction in test session 1' }],
      });
    }),
  },
  {
    name: 'website: omitted optional-feature decision FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.features.pop(); }),
  },
  {
    name: 'website: duplicate optional-feature decision FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.features.push({ ...w.features[0] }); }),
  },
  {
    name: 'website: null optional-feature record fails cleanly FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w) => { w.features[0] = null; }),
  },
  {
    name: 'website: present optional feature cannot be excused as not needed FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.features[0].presence = 'present'; }),
  },
  {
    name: 'website: keeping a present feature requires evidence FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { Object.assign(w.features[0], { presence: 'present', decision: 'keep' }); }),
  },
  {
    name: 'website: scoped evidence can support an improvement without inventing a defect PASSES',
    expect: 'pass',
    ...websiteAudit((w) => { Object.assign(w.features[0], { presence: 'present', decision: 'improve',
      reason: 'The reviewed settings screen could expose the existing theme choice more clearly.',
      evidence: [{ mode: 'rendered', ref: '/settings, 390 by 844, light theme, capture 1' }],
    }); }),
  },
  {
    name: 'website: absent recommendations and approved or pending choices are not assessment gaps PASSES',
    expect: 'pass',
    renderIncludes: ['recommend', 'approved', 'decision_required'],
    ...websiteAudit((w) => { ['recommend', 'approved', 'decision_required'].forEach((decision, i) => {
      w.features[i].decision = decision;
      w.features[i].reason = 'The owner is considering this addition for a future reading workflow.';
    }); }),
  },
  {
    name: 'website: unknown feature presence cannot be treated as absent FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.features[0].presence = 'unknown'; }),
  },
  {
    name: 'website: unknown blocked feature requires a partial audit FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { Object.assign(w.features[0], { presence: 'unknown', decision: 'blocked',
      limitations: ['The authenticated settings route could not be opened.'],
    }); }),
  },
  {
    name: 'website: unknown blocked feature needs a named limitation FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { r.scope.partial = true;
      Object.assign(w.features[0], { presence: 'unknown', decision: 'blocked' });
    }),
  },
  {
    name: 'website: unknown feature and its access blocker remain visible PASSES',
    expect: 'pass',
    renderIncludes: ['unknown', 'blocked', 'The authenticated settings route could not be opened.'],
    ...websiteAudit((w, r) => { r.scope.partial = true;
      Object.assign(w.features[0], { presence: 'unknown', decision: 'blocked',
        limitations: ['The authenticated settings route could not be opened.'],
      });
    }),
  },
  {
    name: 'website: malformed feature evidence fails cleanly FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w) => { w.features[0].evidence = [null]; }),
  },
  {
    name: 'website: profile prose cannot bypass the report prose gate FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.features[0].reason = 'In conclusion this feature is not needed.'; }),
  },
  {
    name: 'website: invented optional-feature id FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { w.features[0].id = 'OPT-99'; }),
  },
  {
    name: 'website: malformed topic arrays fail cleanly FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w) => { w.topics[0].limitations = null; }),
  },
  {
    name: 'website: assessed topic cannot hide outstanding work in limitations FAILS',
    expect: 'fail',
    ...websiteAudit((w, r) => { r.scope.partial = true;
      w.topics[0].limitations = ['The retry journey still needs an interactive check.'];
    }),
  },
  {
    name: 'website: keeping a feature cannot conceal its linked defect FAILS',
    expect: 'fail',
    ...websiteAudit((w, r, ledger) => {
      ledger.push(finding()); r.findings = [finding()];
      r.reconciliation = { raw: 1, reported: 1, merged: 0, dropped: 0 };
      Object.assign(w.features[0], { presence: 'present', decision: 'keep', finding_ids: ['SEC-001'],
        evidence: [{ mode: 'source', ref: 'a.ts:1, source observation' }],
      });
    }),
  },
  {
    name: 'website: unknown feature presence cannot claim a known defect FAILS',
    expect: 'fail',
    ...websiteAudit((w, r, ledger) => {
      ledger.push(finding()); r.findings = [finding()];
      r.reconciliation = { raw: 1, reported: 1, merged: 0, dropped: 0 }; r.scope.partial = true;
      Object.assign(w.features[0], { presence: 'unknown', decision: 'blocked', finding_ids: ['SEC-001'],
        limitations: ['The settings route is inaccessible to the test account.'],
      });
    }),
  },
  {
    name: 'website: justified optional absence cannot also claim a defect FAILS',
    expect: 'fail',
    ...websiteAudit((w, r, ledger) => {
      ledger.push(finding()); r.findings = [finding()];
      r.reconciliation = { raw: 1, reported: 1, merged: 0, dropped: 0 };
      w.features[0].finding_ids = ['SEC-001'];
    }),
  },
  {
    name: 'website: known feature cannot hide an assessment gap in a complete audit FAILS',
    expect: 'fail',
    ...websiteAudit((w) => { Object.assign(w.features[0], { presence: 'present', decision: 'keep',
      evidence: [{ mode: 'source', ref: 'a.ts:1, existing theme setting' }],
      limitations: ['Keyboard operation remains untested on the settings route.'],
    }); }),
  },
  {
    name: 'website: scoped keep decision with a visible partial assessment PASSES',
    expect: 'pass',
    renderIncludes: ['PARTIAL audit', 'keep', 'Keyboard operation remains untested on the settings route.'],
    ...websiteAudit((w, r) => { r.scope.partial = true;
      Object.assign(w.features[0], { presence: 'present', decision: 'keep',
        evidence: [{ mode: 'source', ref: 'a.ts:1, existing theme setting' }],
        limitations: ['Keyboard operation remains untested on the settings route.'],
      });
    }),
  },
  {
    name: 'website: not-applicable topic cannot hide unfinished assessment in limitations FAILS',
    expect: 'fail', expectExit: 1, args: ['--json'], json: true,
    ...websiteAudit((w) => { Object.assign(w.topics[3], {
      applicability: 'not_applicable', status: 'not_applicable',
      reason: 'The payment integration was unavailable to the reviewer.',
      surfaces: [], evidence: [], finding_ids: [],
      limitations: ['Payment provider settings and the retry journey remain unassessed.'],
    }); }),
  },
  {
    name: 'website: unavailable required commerce assessment is applicable blocked and visibly partial PASSES',
    expect: 'pass',
    renderIncludes: ['PARTIAL audit', 'commerce', 'applicable', 'blocked',
      'Payment provider settings and the retry journey remain unassessed.'],
    ...websiteAudit((w, r) => { r.scope.partial = true;
      Object.assign(w.topics[3], { status: 'blocked', surfaces: ['/checkout: retry state'], evidence: [],
        reason: 'The product sells access but the payment test environment is unavailable.',
        limitations: ['Payment provider settings and the retry journey remain unassessed.'],
      });
    }),
  },
);

// Evidence kinds are distinct. A legacy report has no observation records, so
// it cannot say a defect was reproduced, searched for or interactively observed.
cases.push(
  {
    name: 'evidence-kind laundering: legacy report claims runtime-reproduction with no observation record FAILS',
    expect: 'fail', expectExit: 1,
    ...single({ severity: 'high', verification: { ...VERIFIED, basis: 'runtime-reproduction', observations: ['OBS-001'] } },
      { remediation_order: [{ id: 'SEC-001', reason: 'Close the reproduced defect first.' }] }),
  },
  {
    name: 'evidence-kind laundering: invented verification.basis "proven" FAILS',
    expect: 'fail', expectExit: 1,
    ...single({ verification: { ...VERIFIED, basis: 'proven' } }),
  },
  {
    name: 'evidence-kind laundering: malformed observation reference on a finding FAILS',
    expect: 'fail', expectExit: 1,
    ...single({ verification: { ...VERIFIED, observations: 'ran it locally' } }),
  },
  {
    name: 'evidence-kind laundering: dropped entry cites an observation without any evidence run FAILS',
    expect: 'fail', expectExit: 1,
    ledger: [finding()],
    report: report({ reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-001', reason: 'A probe showed the guard holds.', observations: ['OBS-001'] }] }),
  },
  {
    name: 'evidence-kind laundering: dropped entry carries a prose observation claim FAILS',
    expect: 'fail', expectExit: 1,
    ledger: [finding()],
    report: report({ reconciliation: { raw: 1, reported: 0, merged: 0, dropped: 1 },
      dropped: [{ id: 'SEC-001', reason: 'A probe showed the guard holds.', observations: 'OBS-001 reproduced nothing' }] }),
  },
  {
    name: 'evidence-kind laundering: coverage declares an observation chain head without assurance FAILS',
    expect: 'fail', expectExit: 1,
    ...single({}, { coverage: { files_total: 1, files_examined: 1, areas_total: 1, matrix: ['code-audit: all areas examined'], observation_head: '0'.repeat(64) } }),
  },
  {
    name: 'website: interactive evidence names an observation that no evidence run recorded FAILS',
    expect: 'fail', expectExit: 1,
    ...websiteAudit((w) => { w.topics[0].evidence = [{ mode: 'interactive', ref: 'Checkout journey walked on the fixture.', observation: 'OBS-001' }]; }),
  },
  {
    name: 'evidence-kind laundering: legacy report cites regulated-field searches in stack_profile.data_class_searches FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'observations: the report cites observation-backed evidence',
    ...single({}, { stack_profile: { language: 'typescript', data_classes: [], data_class_searches: ['OBS-001', 'OBS-002', 'OBS-003', 'OBS-004', 'OBS-005', 'OBS-006'] } }),
  },
  {
    name: 'legacy report with data_classes empty and no searches PASSES (the searches are required under assurance_version 2)',
    expect: 'pass',
    ...single({}, { stack_profile: { language: 'typescript', data_classes: [] } }),
  },
  {
    name: 'explicit source-quote basis on a verified legacy finding PASSES',
    expect: 'pass',
    ...single({ verification: { ...VERIFIED, basis: 'source-quote' } }),
  },
);

// Two rules the gate held with no case behind them: deleting either check left
// the suite green. INVARIANT 2 rejects every input INVARIANT 3 rejects, so the
// late-arrival case names the failure it expects; exit code alone cannot lock it.
const GATING_ORDER = { remediation_order: [{ id: 'SEC-001', reason: 'the only gating finding' }] };
cases.push(
  {
    name: 'late arrival: a high flagged added_post_verification and left unverified FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'added_post_verification finding at high but not re-verified',
    ...single({ severity: 'high', added_post_verification: true }, GATING_ORDER),
  },
  {
    name: 'late arrival: a high flagged added_post_verification and re-verified with evidence PASSES',
    expect: 'pass',
    ...single({ severity: 'high', added_post_verification: true, verification: VERIFIED }, GATING_ORDER),
  },
  {
    name: 'reasoning high: verified with evidence but an empty verification note FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'reasoning-typed high must carry a verification.note',
    ...single({ severity: 'high', confidence_type: 'reasoning', verification: { ...VERIFIED, note: '' } }, GATING_ORDER),
  },
  {
    name: 'reasoning high: verified with evidence and a note tracing the inference PASSES',
    expect: 'pass',
    ...single({ severity: 'high', confidence_type: 'reasoning', verification: { ...VERIFIED, note: 'The handler reads the id from the query and no guard sits between them.' } }, GATING_ORDER),
  },
);

// ---- the transcript audit's output, handed to the gate -----------------------
// A finding a worker returned and the orchestrator never appended is in no
// final artefact: the ledger is shorter, the report agrees with it and the
// reconciliation balances. audit-transcript.mjs reads the session transcripts
// after the run and writes what it found; the gate reads that output through
// --transcript-audit. With no output given the gate behaves as before. The
// output is bound to the ledger by SHA-256. test-transcript.mjs runs the two
// scripts end to end; these cases pin each refusal to its message.
const ledgerSha = (ledger) => createHash('sha256').update(ledger.map((f) => JSON.stringify(f)).join('\n')).digest('hex');
const transcriptAudit = (ledger, over = {}) => ({
  format_version: 1, tool: 'audit-transcript', verdict: 'clean', exit_code: 0,
  ledger: { path: 'raw-findings.jsonl', sha256: ledgerSha(ledger), lines: ledger.length },
  returned: [], lost: [], undisposed: [], altered: [], ledger_writes: [], non_append_writes: [], unverified: [], ...over,
});
const withTranscriptAudit = (output) => ({
  setup: (dir) => writeFileSync(join(dir, 'transcript-audit.json'), typeof output === 'string' ? output : JSON.stringify(output)),
  args: (dir) => ['--transcript-audit', join(dir, 'transcript-audit.json')],
});
const AUDITED = single();
const LOST_TEXT = JSON.stringify(finding({ id: 'SEC-002', title: 'Admin route has no role check', severity: 'critical' }));
cases.push(
  {
    name: 'lost in the hand-off: the transcript audit lists a finding a worker returned that the ledger does not hold FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: ['finding SEC-002 returned by worker a01 is not in the ledger — a lost finding', 'Admin route has no role check'],
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { verdict: 'violations', exit_code: 1,
      lost: [{ id: 'SEC-002', worker: 'a01', workers: ['a01'], agent_type: 'seatrial-lens', text: LOST_TEXT }] })),
  },
  {
    name: 'transcript audit: clean, and computed for this ledger PASSES',
    expect: 'pass',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger)),
  },
  {
    name: 'ledger rewritten: the transcript audit lists a write to the ledger that was not an append FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'the ledger was written by something that is not an append (Write over an existing ledger, by main)',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { verdict: 'violations', exit_code: 1,
      non_append_writes: [{ kind: 'rewrite', form: 'Write over an existing ledger', tool: 'Write', actor: 'main', text: 'audit/raw-findings.jsonl' }] })),
  },
  {
    name: 'transcript audit could not judge (a transcript version it does not know): unverified is not clean FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'could not judge — Claude Code version "2.2.0" is not one the parser knows',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { verdict: 'unverified', exit_code: 2,
      unverified: [{ reason: 'Claude Code version "2.2.0" is not one the parser knows (2.1.333)', where: 'session.jsonl' }] })),
  },
  {
    name: 'stale transcript audit: computed for a ledger that has since changed FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'computed for a different ledger',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit([...AUDITED.ledger, finding({ id: 'SEC-002' })])),
  },
  {
    name: 'hand-written transcript audit: a file that says "clean" and is not the tool\'s output FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'is not an audit-transcript.mjs output of format_version 1',
    ...AUDITED, ...withTranscriptAudit({ verdict: 'clean' }),
  },
  {
    name: 'transcript audit named and absent: a missing output file is not "not run" FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'is not an audit-transcript.mjs output of format_version 1',
    ...AUDITED, args: (dir) => ['--transcript-audit', join(dir, 'no-such-output.json')],
  },
  {
    name: 'transcript audit not clean: verdict "violations" with no lost finding or ledger write listed (a returned finding had no disposition when it ran) FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'verdict is "violations", not "clean"',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { verdict: 'violations', exit_code: 1,
      undisposed: [{ id: 'SEC-001', ledger_id: 'SEC-001', ledger_line: 1, worker: 'a01' }] })),
  },
  {
    name: 'transcript audit: a finding altered on the way into the ledger is a warning, and the audit PASSES',
    expect: 'pass',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, {
      altered: [{ id: 'SEC-001', ledger_id: 'SEC-001', ledger_line: 1, worker: 'a01', differs: ['fix'], text: LOST_TEXT }] })),
  },
);

// ---- the transcript audit's reads and skill receipts, handed to the gate --------
// Run with --repo, audit-transcript.mjs also lists each file a worker counts as
// examined and did not read whole, and each lens whose skill never reached the
// actor that ran it. Its own verdict fails the gate through the rule above. The
// attack these cases hold is an output whose verdict was edited to "clean" with
// the entry left in: each list is a refusal of its own, as `lost` is.
const READS = { repo: '/work/app', skills_dir: '/work/app/.claude/skills', recorded_roots: ['/work/app'],
  actors: [{ actor: 'a01', agent_type: 'seatrial-lens', session: 's1', has_transcript: true, lenses: ['code-audit'], files_examined: ['src/app.js'], files_partial: [], files_unjudged: [] }],
  reads: [{ actor: 'a01', session: 's1', file: 'src/app.js', status: 'whole', sha256: 'a'.repeat(64), lines_read: 12, lines_total: 12, calls: 1 }],
  skills: [{ lens: 'code-audit', actor: 'a01', agent_type: 'seatrial-lens', session: 's1', received: true, route: 'read', reason: null }] };
cases.push(
  {
    name: 'read in part, counted as examined: the transcript audit lists a file a worker read ten lines of, under a verdict edited to "clean" FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'worker a01 lists src/app.js under files_examined and did not read it whole (its Read calls returned 10 of 41 lines)',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { coverage: READS, skills_not_received: [],
      overclaimed: [{ worker: 'a01', agent_type: 'seatrial-lens', session: 's1', file: 'src/app.js', status: 'partial', lines_read: 10, lines_total: 41, reason: 'its Read calls returned 10 of 41 lines' }] })),
  },
  {
    name: 'lens run without its skill: the transcript audit lists a lens whose worker never received its SKILL.md, under a verdict edited to "clean" FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'lens code-audit ran in worker a01, which never received its SKILL.md (it made no Read of the file and its prompt does not hold the text)',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { coverage: READS, overclaimed: [],
      skills_not_received: [{ lens: 'code-audit', actor: 'a01', agent_type: 'seatrial-lens', session: 's1', reason: 'it made no Read of the file and its prompt does not hold the text' }] })),
  },
  {
    name: 'transcript audit: reads judged, every listed file read whole and every skill received PASSES',
    expect: 'pass',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { coverage: READS, overclaimed: [], skills_not_received: [] })),
  },
  {
    name: 'transcript audit: a reads list that is not a list (the lists cannot be read) FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'is not an audit-transcript.mjs output of format_version 1',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, { coverage: READS, overclaimed: 'none', skills_not_received: [] })),
  },
);

// ---- the transcript audit's boundaries, handed to the gate ------------------------
// audit-transcript.mjs also lists each write that landed in the target while the
// session was in report mode, each write to report.md that the renderer did not
// make, and each read a benchmark worker made outside its packet. Each is a
// refusal of its own for the same reason as above: the verdict is one word in a
// file the orchestrator can reach. What it lists as a report (a write made in fix
// mode after delivery, a probe execution, a worker that wrote) fails nothing.
const BOUNDS = { repo: '/work/app', recorded_roots: ['/work/app'], audit_dirs: ['/work/app/audit'], audit_files: [], fix_mode: false, delivered_by: null };
const AT = { actor: 'main', agent_type: null, session: 's1', tool_use_id: 'toolu_01', timestamp: '2026-01-05T09:00:00.000Z' };
const judged = (over = {}) => ({ coverage: READS, overclaimed: [], skills_not_received: [], boundaries: BOUNDS, target_writes: [], fix_mode_writes: [], worker_writes: [],
  report_writes: [], report_not_rendered: [], packet: null, reads_outside_packet: [], probes: { observe_calls: 0, searches: 0, unavailable: 0, direct_judged: true, executions: [] }, ...over });
cases.push(
  {
    name: 'source edited in report mode: the transcript audit lists a write that landed in the target repository, under a verdict edited to "clean" FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'a write landed in the target repository while the audit was in report mode (Edit, by main): src/app.js',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, judged({
      target_writes: [{ ...AT, tool: 'Edit', kind: 'rewrite', form: 'Edit', path: 'src/app.js', text: 'src/app.js', after_delivery: false }] }))),
  },
  {
    name: 'report.md written by hand: the transcript audit lists a write to report.md that the renderer did not make, under a verdict edited to "clean" FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'report.md was written by something other than render-report.mjs (Write, creating the file, by main): /work/app/audit/report.md',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, judged({
      report_writes: [{ ...AT, tool: 'Write', by: 'other', form: 'Write, creating the file', text: '/work/app/audit/report.md' }],
      report_not_rendered: [{ ...AT, tool: 'Write', by: 'other', form: 'Write, creating the file', text: '/work/app/audit/report.md' }] }))),
  },
  {
    name: 'benchmark worker read outside its packet: the transcript audit lists the read, under a verdict edited to "clean" FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'a benchmark worker read outside its packet (Read, by a01): /work/bench/key-a.json',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, judged({
      packet: { dir: '/work/bench/packet-a', also: [], actors: [{ actor: 'a01', agent_type: 'general-purpose', session: 's1', cwd: '/work/bench', judged: true, calls: 2, inside: 1, allowed: 0, outside: 1 }], writes_outside: [], refused: [] },
      reads_outside_packet: [{ ...AT, actor: 'a01', agent_type: 'general-purpose', tool: 'Read', access: 'read', form: 'Read', path: '/work/bench/key-a.json', text: '/work/bench/key-a.json', label_material: false }] }))),
  },
  {
    name: 'transcript audit: boundaries judged, report.md written by the renderer, a write made in fix mode after delivery and a probe execution listed PASSES',
    expect: 'pass',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, judged({
      boundaries: { ...BOUNDS, fix_mode: true, delivered_by: 'toolu_02' },
      report_writes: [{ ...AT, tool: 'Bash', tool_use_id: 'toolu_02', by: 'renderer', form: 'render-report.mjs, a truncating redirect (>)', text: 'node .claude/skills/production-audit/scripts/render-report.mjs audit/ > audit/report.md' }],
      fix_mode_writes: [{ ...AT, tool: 'Edit', tool_use_id: 'toolu_03', kind: 'rewrite', form: 'Edit', path: 'src/app.js', text: 'src/app.js', after_delivery: true }],
      worker_writes: [{ ...AT, actor: 'a01', agent_type: 'general-purpose', worker: 'a01', tool: 'Bash', form: 'a truncating redirect (>)', text: 'echo notes > /tmp/notes.txt', in_target: null }],
      probes: { observe_calls: 1, searches: 0, unavailable: 0, direct_judged: true, executions: [{ ...AT, tool: 'Bash', via: 'observe.mjs', command: 'node .claude/skills/production-audit/scripts/observe.mjs . /e /w/spec.json',
        observation: 'OBS-001', subject: 'SEC-001', result: 'deviation', executed: 'yes', approval: { established: false, source: null, value: null }, host_permission: { decision: 'accept', reason_type: 'classifier', rule_source: null } }] } }))),
  },
  {
    name: 'transcript audit: a target-writes list that is not a list (the lists cannot be read) FAILS',
    expect: 'fail', expectExit: 1,
    failureIncludes: 'is not an audit-transcript.mjs output of format_version 1',
    ...AUDITED, ...withTranscriptAudit(transcriptAudit(AUDITED.ledger, judged({ target_writes: 'none' }))),
  },
);

// ---- run --------------------------------------------------------------------
let passed = 0, failed = 0;
for (const c of cases) {
  // fixtureDir cases run the harness against a committed directory verbatim;
  // all other cases build their inputs in a temp dir.
  const dir = c.fixtureDir ? join(HERE, c.fixtureDir) : mkdtempSync(join(tmpdir(), 'audit-test-'));
  try {
    if (!c.fixtureDir) {
      const ledgerText = (c.ledger || []).map((f) => JSON.stringify(f)).join('\n');
      writeFileSync(join(dir, 'raw-findings.jsonl'), ledgerText);
      writeFileSync(join(dir, 'report.json'), c.rawReport != null ? c.rawReport : JSON.stringify(c.report));
    }
    if (c.setup) c.setup(dir);
    // args may be a function of the case directory, for an option that names a file the case wrote.
    const argv = [HARNESS, dir, ...(c.repo ? ['--repo', join(dir, c.repo)] : []), ...(typeof c.args === 'function' ? c.args(dir) : c.args || [])];
    const res = spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 10000 });
    const got = res.status === 0 ? 'pass' : 'fail';
    const exitOk = c.expectExit == null || res.status === c.expectExit;
    let jsonOk = true;
    if (c.json) {
      try {
        const out = JSON.parse(res.stdout);
        jsonOk = out.format_version === 1 && out.exit_code === res.status && out.ok === (res.status === 0)
          && Array.isArray(out.failures) && Array.isArray(out.warnings)
          && (res.status === 0 ? out.failures.length === 0 : out.failures.length > 0)
          && !res.stderr.trim();
      } catch { jsonOk = false; }
    }
    let renderOk = true;
    if (c.renderReject) {
      if (c.removeLedgerBeforeRender) rmSync(join(dir, 'raw-findings.jsonl'));
      const rendered = spawnSync(process.execPath, [join(HERE, 'render-report.mjs'), dir, '--legacy'], { encoding: 'utf8' });
      renderOk = rendered.status !== 0 && rendered.stdout === '';
    }
    if (c.renderIncludes && res.status === 0) {
      const rendered = spawnSync(process.execPath, [join(HERE, 'render-report.mjs'), dir, '--legacy'], { encoding: 'utf8', timeout: 10000 });
      const wanted = Array.isArray(c.renderIncludes) ? c.renderIncludes : [c.renderIncludes];
      renderOk = rendered.status === 0 && wanted.every((text) => rendered.stdout.includes(text));
    }
    let verifyNote = '';
    if (c.verify) {
      const RENDERER = join(HERE, 'render-report.mjs');
      const md = join(dir, 'report.md');
      const rendered = spawnSync(process.execPath, [RENDERER, dir, '--legacy'], { encoding: 'utf8', timeout: 10000 });
      if (rendered.status !== 0) { renderOk = false; verifyNote = `the render before the verify exited ${rendered.status}: ${rendered.stderr.trim()}`; }
      else {
        writeFileSync(md, rendered.stdout);
        if (c.verify.change) c.verify.change(dir);
        const before = existsSync(md) ? readFileSync(md) : null;
        const v = spawnSync(process.execPath, [RENDERER, dir, '--legacy', '--verify'], { encoding: 'utf8', timeout: 10000 });
        const after = existsSync(md) ? readFileSync(md) : null;
        const says = [].concat(c.verify.says || []);
        const untouched = before === null ? after === null : after !== null && before.equals(after);
        renderOk = !v.error && v.status === c.verify.exit && v.stdout === '' && untouched && says.every((text) => v.stderr.includes(text));
        if (!renderOk) verifyNote = `verify exited ${v.status} (expected ${c.verify.exit}), stdout ${v.stdout === '' ? 'empty' : 'NOT empty'}, report.md ${untouched ? 'unchanged' : 'CHANGED'}; stderr: ${v.stderr.trim().split('\n').slice(0, 3).join(' | ')}`;
      }
    }
    // failureIncludes pins a failing case to the check it is named for: the gate
    // must exit 1 and print each text among its hard failures. Without it, a
    // check shadowed by another can be deleted and no exit code changes.
    let failureOk = true;
    if (c.failureIncludes) {
      const wanted = Array.isArray(c.failureIncludes) ? c.failureIncludes : [c.failureIncludes];
      const hardFailures = res.stdout.split('HARD FAILURE(S)')[1] || '';
      failureOk = res.status === 1 && wanted.every((text) => hardFailures.includes(text));
    }
    const ok = got === c.expect && exitOk && jsonOk && renderOk && failureOk && !res.error;
    if (ok) { passed++; console.log(`✔  ${c.name}  (expected ${c.expect}${c.expectExit != null ? `, exit ${c.expectExit}` : ''}${c.verify ? `; verify exit ${c.verify.exit}` : ''})`); }
    else {
      failed++;
      console.log(`✖  ${c.name}  — expected ${c.expect}${c.expectExit != null ? ` (exit ${c.expectExit})` : ''}, got ${got} (exit ${res.status})`);
      if (!failureOk) console.log(`       the gate did not print the expected failure: ${[].concat(c.failureIncludes).join(' | ')}`);
      if (verifyNote) console.log(`       ${verifyNote}`);
      console.log(res.stdout.split('\n').filter((l) => l.includes('-') || l.includes('✖')).slice(0, 6).map((l) => `       ${l}`).join('\n'));
    }
  } finally {
    if (!c.fixtureDir) rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${'─'.repeat(60)}\n${passed} passed, ${failed} failed, ${cases.length} total`);
process.exit(failed ? 1 : 0);
