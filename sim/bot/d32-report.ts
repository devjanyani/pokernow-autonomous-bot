// ============================================================
// Phase 3.2D: statistical validation of the self-play evaluator (suite `d32` of sim/bot/v4-bench.ts).
//
//   npx tsx sim/bot/d32-report.ts <run.jsonl> [...] [--out report.md]
//
// For every (mode, seed) group of runs: the paired difference control − v2 with
//   - the per-deal interval (the 3.2C method: every deal independent; a deal is one hand, or one deck under duplicate);
//   - the BATCH-MEANS interval (pre-registered for 3.2D): the paired per-deal differences, in play order, are cut into
//     K = 20 equal contiguous batches; the interval is mean ± t(0.975, K − 1) · sd(batch means) / √K. It allows for
//     dependence between nearby deals (Hero and the bots learn during a session);
// the effective per-hand variance (variance of the per-deal difference × hands per deal), the hands needed to detect a
// 50bb/100 difference (two-sided 5%, power 80%), wall time per hand, and the pre-registered validity rule.
// ============================================================

import * as fs from 'fs';
import { pairedDiff } from '../../src/bot/sim/table';
import type { CellResult } from './v4-bench';

export const K = 20;
/** Two-sided 97.5% Student t quantile for 19 degrees of freedom (K = 20 batches). */
export const T19 = 2.093;
const Z_ALPHA = 1.959964, Z_POWER = 0.841621;

/** Batch-means mean and 95% half-width of a series (per-deal values in bb per hand), both in bb/100. */
export function batchMeans(xs: readonly number[], k = K, t = T19): { bb100: number; ci95: number; batch: number } {
  const b = Math.floor(xs.length / k);
  if (b < 1) return { bb100: NaN, ci95: NaN, batch: 0 };
  const means: number[] = [];
  for (let i = 0; i < k; i++) { let s = 0; for (let j = i * b; j < (i + 1) * b; j++) s += xs[j]; means.push(s / b); }
  const m = means.reduce((a, x) => a + x, 0) / k;
  const v = means.reduce((a, x) => a + (x - m) ** 2, 0) / (k - 1);
  return { bb100: 100 * m, ci95: 100 * t * Math.sqrt(v / k), batch: b };
}

/** Hands needed to detect a difference of `deltaBB100` (two-sided 5%, power 80%) at per-hand variance `varPerHand` (bb²). */
export function requiredHands(varPerHand: number, deltaBB100 = 50): number {
  const d = deltaBB100 / 100;
  return Math.ceil(varPerHand * ((Z_ALPHA + Z_POWER) / d) ** 2);
}

/** Per-hand-equivalent variance of a paired per-deal difference series with `handsPerDeal` hands in each deal. */
export function varPerHand(diff: readonly number[], handsPerDeal: number): number {
  const n = diff.length, m = diff.reduce((a, x) => a + x, 0) / n;
  return (diff.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) * handsPerDeal;
}

const fmt = (d: { bb100: number; ci95: number }) => `${d.bb100 >= 0 ? '+' : ''}${d.bb100.toFixed(1)} ± ${d.ci95.toFixed(1)}`;

function main(): void {
  const args = process.argv.slice(2);
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args.splice(oi, 2)[1] : '';
  const rs: CellResult[] = [];
  for (const f of args) for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l.trim()) rs.push(JSON.parse(l));
  const groups = new Map<string, CellResult[]>();
  for (const r of rs) { const k = `${r.cell} seed ${r.seed} ${r.duplicate ? 'duplicate' : 'ordinary'}`; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
  const L: string[] = [];
  L.push('| Group | Control | Hands | Deals | v2 | Δ per-deal CI | Δ batch-means CI | Per-hand variance (bb²) | Hands for 50bb/100 | ms per hand (control / v2) | Illegal (v2 / control) |', '|---|---|---|---|---|---|---|---|---|---|---|');
  const verdict: string[] = [];
  for (const [g, xs] of groups) {
    const v2 = xs.find((r) => r.engine === 'v2');
    if (!v2) continue;
    const hpd = v2.duplicate ? (v2.hands ?? v2.deals) / v2.deals : 1;
    const pass: Record<string, boolean> = {};
    for (const e of ['neg-call-raise', 'neg-nit'] as const) {
      const c = xs.find((r) => r.engine === e);
      if (!c) continue;
      const diff = c.perDeal.map((x, i) => x - v2.perDeal[i]);
      const naive = pairedDiff(c.perDeal, v2.perDeal), bm = batchMeans(diff);
      const vh = varPerHand(diff, hpd);
      const hands = v2.hands ?? v2.deals;
      pass[e] = bm.bb100 + bm.ci95 < 0;
      L.push(`| ${g} | ${e} | ${hands} | ${v2.deals} | ${fmt(v2.result)} | ${fmt(naive)} | ${fmt(bm)} | ${vh.toFixed(0)} | ${requiredHands(vh).toLocaleString('en-US')} | ${((c.ms ?? NaN) / hands).toFixed(0)} / ${((v2.ms ?? NaN) / hands).toFixed(0)} | ${v2.stats.illegal} / ${c.stats.illegal} |`);
    }
    const ok = pass['neg-call-raise'] && pass['neg-nit'] && v2.stats.illegal === 0;
    verdict.push(`- ${g}: loose control punished (batch-means upper bound < 0): ${pass['neg-call-raise'] ? 'yes' : '**no**'}; tight control punished: ${pass['neg-nit'] ? 'yes' : '**no**'}; v2 illegal decisions: ${v2.stats.illegal} → **${ok ? 'PASS' : 'FAIL'}**.`);
  }
  L.push('', 'Δ = control − v2, bb/100, paired by deal. Validity rule (pre-registered): both controls\' batch-means 95% upper bounds below 0 and no illegal v2 decision.', '', ...verdict);
  const text = L.join('\n');
  if (out) fs.writeFileSync(out, text + '\n');
  console.log(text);
}

if (process.argv[1] && /d32-report\.ts$/.test(process.argv[1])) main();
