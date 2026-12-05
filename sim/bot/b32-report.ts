// ============================================================
// Phase 3.2B: report of the `b32` suite of sim/bot/v4-bench.ts from its JSON lines, with the pre-registered decision
// rule of reports/V4_PREREGISTERED_SEEDS.md (Phase 3.2B section) applied mechanically.
//
//   npx tsx sim/bot/b32-report.ts <run.jsonl> [<run.jsonl> ...] [--title T] [--out report.md]
// ============================================================

import * as fs from 'fs';
import { bb100, pairedDiff } from '../../src/bot/sim/table';
import { CellResult, EngineId, report } from './v4-bench';

const PUNISHING = ['b-six-punish-100', 'b-nine-punish-100-huge', 'b-six-self-100', 'b-nine-self-100-huge'];
const MATERIAL = -10;

const args = process.argv.slice(2);
const opt = (f: string) => { const i = args.indexOf(`--${f}`); return i >= 0 ? args.splice(i, 2)[1] : ''; };
const title = opt('title') || 'Phase 3.2B suite b32';
const out = opt('out');
const results: CellResult[] = [];
for (const f of args) for (const line of fs.readFileSync(f, 'utf8').split('\n')) if (line.trim()) results.push(JSON.parse(line));
// Keep cell order as in cells32b(): sort by seed.
results.sort((a, b) => a.seed - b.seed || a.engine.localeCompare(b.engine));

const get = (c: string, e: EngineId) => results.find((r) => r.cell === c && r.engine === e);
const fmt = (d: { bb100: number; ci95: number }) => `${d.bb100 >= 0 ? '+' : ''}${d.bb100.toFixed(1)} ± ${d.ci95.toFixed(1)}`;
const lines: string[] = [`# ${title}`, '', ...report(results, `Results (${new Set(results.map((r) => r.cell)).size} cells)`)];

lines.push('## Pre-registered decision rule', '');
const verdicts: string[] = [];
const valid: string[] = [];
let stop = false;
lines.push('| punishing cell | neg-call-any − v2 | neg-loose-call − v2 | valid (neg-call-any upper bound < 0) | control significantly positive |', '|---|---|---|---|---|');
for (const c of PUNISHING) {
  const v2 = get(c, 'v2'), any = get(c, 'neg-call-any'), loose = get(c, 'neg-loose-call');
  if (!v2 || !any || !loose) { lines.push(`| ${c} | missing | missing | – | – |`); continue; }
  const da = pairedDiff(any.perDeal, v2.perDeal), dl = pairedDiff(loose.perDeal, v2.perDeal);
  const ok = da.bb100 + da.ci95 < 0;
  const pos = da.bb100 - da.ci95 > 0 || dl.bb100 - dl.ci95 > 0;
  if (ok && !pos) valid.push(c);
  if (pos) stop = true;
  lines.push(`| ${c} | ${fmt(da)} | ${fmt(dl)} | ${ok ? 'yes' : 'no'} | ${pos ? '**yes**' : 'no'} |`);
}
lines.push('');
if (!valid.length) { stop = true; verdicts.push('Gate 1 FAILS: no punishing cell is valid (the loose-calling control is not detectably punished).'); }
if (stop && valid.length) verdicts.push('Gate 1 FAILS: a negative control is significantly REWARDED on a punishing cell.');
if (!stop) verdicts.push(`Gate 1 passes: valid cells ${valid.join(', ')}.`);
// Gate 2 on valid cells
if (valid.length) {
  const a: number[] = [], b: number[] = [], ar: number[] = [], br: number[] = [];
  let cellFail = false;
  lines.push('| valid cell | v2-ctx − v2 | v2-ctx − v2 (rake) |', '|---|---|---|');
  for (const c of valid) {
    const x = get(c, 'v2-ctx')!, y = get(c, 'v2')!;
    const d = pairedDiff(x.perDeal, y.perDeal), dr = pairedDiff(x.perDealRaked, y.perDealRaked);
    if (d.bb100 + d.ci95 < 0 || dr.bb100 + dr.ci95 < 0) cellFail = true;
    a.push(...x.perDeal); b.push(...y.perDeal); ar.push(...x.perDealRaked); br.push(...y.perDealRaked);
    lines.push(`| ${c} | ${fmt(d)} | ${fmt(dr)} |`);
  }
  const p = pairedDiff(a, b), pr = pairedDiff(ar, br);
  lines.push(`| **pooled valid cells** | ${fmt(p)} | ${fmt(pr)} |`, '');
  const pooledOk = p.bb100 - p.ci95 > MATERIAL && pr.bb100 - pr.ci95 > MATERIAL;
  verdicts.push(cellFail ? 'Gate 2 FAILS: a valid cell shows v2-ctx significantly worse than v2.' : pooledOk ? `Gate 2 passes: no valid cell significantly worse; pooled lower bound above ${MATERIAL} bb/100.` : `Gate 2 FAILS: pooled lower bound at or below ${MATERIAL} bb/100.`);
  if (p.bb100 - p.ci95 > 0) verdicts.push('Pooled difference on valid cells excludes 0 (improvement on these seeds).'); else verdicts.push('Pooled difference on valid cells does not exclude 0: no improvement is claimed.');
  void bb100;
}
const ctx = results.filter((r) => r.engine === 'v2-ctx');
const illegal = ctx.reduce((t, r) => t + r.stats.illegal, 0), safety = ctx.reduce((t, r) => t + r.stats.safety, 0);
verdicts.push(illegal || safety ? `Gate 4 FAILS: ${illegal} illegal actions, ${safety} legality-gate replacements.` : 'Gate 4 passes: 0 illegal actions, 0 legality-gate replacements.');
// Other cells: significant differences reported.
for (const c of [...new Set(results.map((r) => r.cell))].filter((x) => !PUNISHING.includes(x))) {
  const x = get(c, 'v2-ctx'), y = get(c, 'v2');
  if (!x || !y) continue;
  const d = pairedDiff(x.perDeal, y.perDeal);
  if (Math.abs(d.bb100) > d.ci95) verdicts.push(`Reported (not a gate): ${c} v2-ctx − v2 = ${fmt(d)} (significant).`);
}
lines.push('### Verdict', '', ...verdicts.map((v) => `- ${v}`), '');
const text = lines.join('\n');
if (out) fs.writeFileSync(out, text);
console.log(text);
