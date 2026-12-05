// ============================================================
// Phase 3.2C: the evaluator-validity check (suite `c32` of sim/bot/v4-bench.ts) from its JSON lines, with the rule
// pre-registered in reports/V4_PREREGISTERED_SEEDS.md (Phase 3.2C section) applied mechanically. Decides which cells
// may judge a preflop calling change; it compares no candidate and promotes nothing.
//
//   npx tsx sim/bot/c32-report.ts <run.jsonl> [<run.jsonl> ...] [--out report.md]
// ============================================================

import * as fs from 'fs';
import { pairedDiff } from '../../src/bot/sim/table';
import { CellResult, EngineId } from './v4-bench';

const args = process.argv.slice(2);
const opt = (f: string) => { const i = args.indexOf(`--${f}`); return i >= 0 ? args.splice(i, 2)[1] : ''; };
const out = opt('out');
const results: CellResult[] = [];
for (const f of args) for (const line of fs.readFileSync(f, 'utf8').split('\n')) if (line.trim()) results.push(JSON.parse(line));
results.sort((a, b) => a.seed - b.seed);
const cellsRun = [...new Set(results.map((r) => r.cell))];
const get = (c: string, e: EngineId) => results.find((r) => r.cell === c && r.engine === e);
const fmt = (d: { bb100: number; ci95: number }) => `${d.bb100 >= 0 ? '+' : ''}${d.bb100.toFixed(1)} ± ${d.ci95.toFixed(1)}`;
const sig = (d: { bb100: number; ci95: number }) => (d.bb100 + d.ci95 < 0 ? ' (−)' : d.bb100 - d.ci95 > 0 ? ' (+)' : '');
const vpip = (r?: CellResult) => (r && r.stats.vpip.d ? `${((100 * r.stats.vpip.n) / r.stats.vpip.d).toFixed(0)}%` : '—');

const L: string[] = [];
L.push('| Cell (seed) | v2 | v2-ctx − v2 | neg-call-any − v2 | neg-call-raise − v2 | neg-nit − v2 | VPIP v2 / any / raise / nit | v2 illegal |', '|---|---|---|---|---|---|---|---|');
const valid: string[] = [];
const why: string[] = [];
for (const c of cellsRun) {
  const v2 = get(c, 'v2')!;
  const d = (e: EngineId) => { const x = get(c, e); return x ? pairedDiff(x.perDeal, v2.perDeal) : null; };
  const ctx = d('v2-ctx'), any = d('neg-call-any'), raise = d('neg-call-raise'), nit = d('neg-nit');
  const s = (x: ReturnType<typeof d>) => (x ? fmt(x) + sig(x) : 'missing');
  L.push(`| ${c} (${v2.seed}) | ${fmt(v2.result)} | ${s(ctx)} | ${s(any)} | ${s(raise)} | ${s(nit)} | ${vpip(v2)} / ${vpip(get(c, 'neg-call-any'))} / ${vpip(get(c, 'neg-call-raise'))} / ${vpip(get(c, 'neg-nit'))} | ${v2.stats.illegal} |`);
  const r1 = !!raise && raise.bb100 + raise.ci95 < 0, r2 = !!nit && nit.bb100 + nit.ci95 < 0, r3 = v2.stats.illegal === 0;
  if (r1 && r2 && r3) valid.push(c);
  why.push(`- \`${c}\`: rule 1 (call-any-raise punished) ${r1 ? 'pass' : '**fail**'}; rule 2 (over-folding punished) ${r2 ? 'pass' : '**fail**'}; rule 3 (no illegal v2 decision) ${r3 ? 'pass' : '**fail**'} → **${r1 && r2 && r3 ? 'valid' : 'not valid'}** for judging a preflop calling change.`);
}
L.push('', '(−) / (+): the 95% interval excludes 0. Differences are paired by deal, in bb/100.', '', ...why, '');
L.push(valid.length ? `Valid cells: ${valid.join(', ')}.` : 'No cell is valid.');
const text = L.join('\n');
if (out) fs.writeFileSync(out, text + '\n');
console.log(text);
