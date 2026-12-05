// ============================================================
// Phase 3.2E: pre-registered self-play evaluator admission (cell `b-six-self-100`, ordinary paired mode).
//
//   npx tsx sim/bot/e32-admission.ts run --engine v2|neg-call-raise|neg-nit --seed S --deals N --out file.json
//       Runs one engine through sim/bot/v4-bench.ts runCell (unchanged) with passive per-hand checks:
//       - accounting: the seats' nets of every hand sum to zero (chip conservation);
//       - pairing: a fingerprint of every hand's dealt cards, button and Hero seat (must agree across engines);
//       - contamination: how many preflop decisions the control changed from v2 (v2 must change none).
//       Writes the per-deal series and the checks (scratch output; only aggregates are committed).
//   npx tsx sim/bot/e32-admission.ts power <stage-A ordinary jsonl> [...]
//       The power calculation of reports/PHASE_3_2E_SELF_PLAY_ADMISSION.md §2 from the Phase 3.2D Stage A data.
//   npx tsx sim/bot/e32-admission.ts report <run.json> [...] [--prefix <run.json> ...] [--out report.md] [--json agg.json]
//       Applies the pre-registered rule per seed range and writes the result tables and a compact aggregate file.
// ============================================================

import * as fs from 'fs';
import { createHash } from 'crypto';
import { cells32b, runCell, EngineId } from './v4-bench';
import { batchMeans, K, T19, requiredHands } from './d32-report';

export const CELL = 'b-six-self-100';
export const SAMPLES = 150;
/** One-sided 80th percentile of Student t with 19 degrees of freedom. */
export const T19_80 = 0.861;

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
const variance = (xs: readonly number[]) => { const m = mean(xs); return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1); };

/** Long-run (batch-means) variance per hand: batch size × the variance of the K batch means. */
export function longRunVar(xs: readonly number[], k = K): number {
  const b = Math.floor(xs.length / k);
  const ms: number[] = [];
  for (let i = 0; i < k; i++) ms.push(mean(xs.slice(i * b, (i + 1) * b)));
  return b * variance(ms);
}

/** Lag-j autocorrelation. */
export function autocorr(xs: readonly number[], lag: number): number {
  const m = mean(xs), v = xs.reduce((a, x) => a + (x - m) ** 2, 0);
  let c = 0;
  for (let i = lag; i < xs.length; i++) c += (xs[i] - m) * (xs[i - lag] - m);
  return c / v;
}

/**
 * Power of the pre-registered rule (batch-means 95% upper bound below 0, K = 20) at n hands for a true loss of
 * `deltaBB100`, per-hand long-run variance `s2`: P(noncentral t(19, Δ/SE) > t(0.975, 19)), by Monte Carlo with a fixed seed.
 */
export function power(s2: number, n: number, deltaBB100: number, sims = 20000): number {
  const se = Math.sqrt(s2 / n), ncp = deltaBB100 / 100 / se;
  let s = 12345, hit = 0;
  const u = () => { s = (s * 1103515245 + 12345) % 2147483648; return (s + 0.5) / 2147483648; };
  const z = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  for (let i = 0; i < sims; i++) {
    let c = 0; for (let j = 0; j < K - 1; j++) { const x = z(); c += x * x; }
    if ((z() + ncp) / Math.sqrt(c / (K - 1)) > T19) hit++;
  }
  return hit / sims;
}

/** Smallest loss (bb/100) detected with 80% power at n hands: (t(0.975,19) + t(0.80,19)) · SE. */
export const mde80 = (s2: number, n: number) => 100 * (T19 + T19_80) * Math.sqrt(s2 / n);

/** Moving-block bootstrap (blocks of `block` deals) of the per-hand variance; returns [2.5%, 97.5%] quantiles. */
export function blockBootstrapVar(xs: readonly number[], block = 60, reps = 2000, seed = 3202): [number, number] {
  let s = seed;
  const u = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const nb = Math.floor(xs.length / block), out: number[] = [];
  for (let r = 0; r < reps; r++) {
    const ys: number[] = [];
    for (let b = 0; b < nb; b++) { const st = Math.floor(u() * (xs.length - block + 1)); for (let j = 0; j < block; j++) ys.push(xs[st + j]); }
    out.push(variance(ys));
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(0.025 * reps)], out[Math.floor(0.975 * reps)]];
}

// ---------- run ----------

export interface E32Run {
  engine: EngineId; seed: number; deals: number; perDeal: number[]; hash: string;
  illegal: number; changed: number; preflop: number; vpip: { n: number; d: number };
  /** Hands whose seats' nets did not sum to zero. */
  accountingErrors: number;
  /** sha256 of the per-hand fingerprints (dealt cards by seat, button, Hero seat). */
  dealHash: string;
  /** Fingerprint hashes of the first 1,000 hands, for locating a pairing break. */
  dealPrefix: string[];
  ms: number; result: { bb100: number; ci95: number };
}

async function run(engine: EngineId, seed: number, deals: number): Promise<E32Run> {
  const cell = cells32b().find((c) => c.id === CELL)!;
  let accountingErrors = 0;
  const dh = createHash('sha256'), prefix: string[] = [];
  const r = await runCell(cell, engine, deals, seed, SAMPLES, {
    onHand: (h, heroSeat) => {
      let sum = 0; for (const v of h.nets.values()) sum += v;
      if (Math.abs(sum) > 1e-6) accountingErrors++;
      const fp = `${h.h.buttonSeat}|${heroSeat}|${[...h.holes.entries()].sort((a, b) => a[0] - b[0]).map(([s, c]) => `${s}:${c.join(',')}`).join(' ')}`;
      dh.update(fp + '\n');
      if (prefix.length < 1000) prefix.push(createHash('sha256').update(fp).digest('hex').slice(0, 12));
    },
  });
  return {
    engine, seed, deals: r.deals, perDeal: r.perDeal, hash: r.hash, illegal: r.stats.illegal, changed: r.stats.changed,
    preflop: r.stats.preflop, vpip: r.stats.vpip, accountingErrors, dealHash: dh.digest('hex').slice(0, 16), dealPrefix: prefix,
    ms: r.ms ?? NaN, result: { bb100: r.result.bb100, ci95: r.result.ci95 },
  };
}

// ---------- report ----------

export interface RangeVerdict {
  seed: number; n: number;
  v2: { bb100: number; ci95: number };
  controls: Record<string, { bb100: number; ci95: number; upper: number; naiveCi: number; s2: number; s2lr: number; punished: boolean; changed: number }>;
  checks: { illegal: boolean; accounting: boolean; paired: boolean; contamination: boolean; complete: boolean; reproducible: boolean | null };
  pass: boolean;
}

export function verdict(runs: E32Run[], prefixRuns: E32Run[], nRequired: number): RangeVerdict {
  const v2 = runs.find((r) => r.engine === 'v2')!;
  const controls: RangeVerdict['controls'] = {};
  for (const e of ['neg-call-raise', 'neg-nit'] as const) {
    const c = runs.find((r) => r.engine === e);
    if (!c) continue;
    const diff = c.perDeal.map((x, i) => x - v2.perDeal[i]);
    const bm = batchMeans(diff);
    const s2 = variance(diff);
    controls[e] = { bb100: bm.bb100, ci95: bm.ci95, upper: bm.bb100 + bm.ci95, naiveCi: 100 * 1.96 * Math.sqrt(s2 / diff.length), s2, s2lr: longRunVar(diff), punished: bm.bb100 + bm.ci95 < 0, changed: c.changed };
  }
  const all = runs.filter((r) => ['v2', 'neg-call-raise', 'neg-nit'].includes(r.engine));
  const reproducible = prefixRuns.length
    ? prefixRuns.every((p) => { const f = all.find((r) => r.engine === p.engine)!; return p.perDeal.every((x, i) => x === f.perDeal[i]) && p.dealPrefix.every((x, i) => x === f.dealPrefix[i]); })
    : null;
  const checks = {
    illegal: all.every((r) => r.illegal === 0),
    accounting: all.every((r) => r.accountingErrors === 0),
    paired: new Set(all.map((r) => r.dealHash)).size === 1,
    // v2 changes nothing; the loose control changes some folds (to calls facing a raise, by construction); the tight
    // control plays about the top 3.5% (VPIP at most 6%).
    contamination: v2.changed === 0 && (controls['neg-call-raise']?.changed ?? 0) > 0 && (() => { const n = all.find((r) => r.engine === 'neg-nit'); return !!n && n.vpip.d > 0 && n.vpip.n / n.vpip.d <= 0.06; })(),
    complete: all.length === 3 && all.every((r) => r.deals === nRequired),
    reproducible,
  };
  const pass = !!controls['neg-call-raise']?.punished && !!controls['neg-nit']?.punished && Object.values(checks).every((x) => x === true);
  return { seed: v2.seed, n: v2.deals, v2: v2.result, controls, checks, pass };
}

const f1 = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  const opt = (f: string) => { const i = args.indexOf(`--${f}`); return i >= 0 ? args[i + 1] : ''; };
  if (cmd === 'run') {
    const r = await run(opt('engine') as EngineId, Number(opt('seed')), Number(opt('deals')));
    fs.writeFileSync(opt('out'), JSON.stringify(r));
    console.error(`${r.engine} seed ${r.seed}: ${f1(r.result.bb100)} ± ${r.result.ci95.toFixed(1)} (${r.deals} deals, hash ${r.hash}, deals ${r.dealHash}, ${(r.ms / 1000).toFixed(0)} s, illegal ${r.illegal}, accounting errors ${r.accountingErrors}, changed ${r.changed})`);
    return;
  }
  if (cmd === 'power') {
    const L: string[] = ['| Control | n (Stage A) | Mean Δ bb/100 | σ² per hand (iid) | σ² block 95% (60-deal blocks) | σ² long-run (batch means) | ρ1 / ρ2 / ρ5 | Hands, 50bb/100 iid z | MDE at 18,000 (iid σ²) | MDE at 18,000 (max σ²) | Power at 18,000: 50bb/100 | Power at 18,000: observed Δ |', '|---|---|---|---|---|---|---|---|---|---|---|---|'];
    for (const f of args) {
      const rs = fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
      for (const r of rs) {
        if (r.engine === 'v2') continue;
        const v2f = f.replace(r.engine, 'v2');
        const v2 = fs.readFileSync(v2f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))[0];
        const diff: number[] = r.perDeal.map((x: number, i: number) => x - v2.perDeal[i]);
        const s2 = variance(diff), lr = longRunVar(diff), [lo, hi] = blockBootstrapVar(diff);
        const worst = Math.max(s2, lr, hi), d = -100 * mean(diff);
        L.push(`| ${r.engine} | ${diff.length} | ${f1(-d)} | ${s2.toFixed(0)} | ${lo.toFixed(0)}-${hi.toFixed(0)} | ${lr.toFixed(0)} | ${[1, 2, 5].map((j) => autocorr(diff, j).toFixed(3)).join(' / ')} | ${requiredHands(s2).toLocaleString('en-US')} | ${mde80(s2, 18000).toFixed(1)} | ${mde80(worst, 18000).toFixed(1)} | ${(100 * power(s2, 18000, 50)).toFixed(0)}% (max σ²: ${(100 * power(worst, 18000, 50)).toFixed(0)}%) | ${(100 * power(s2, 18000, d)).toFixed(0)}% (max σ²: ${(100 * power(worst, 18000, d)).toFixed(0)}%) |`);
      }
    }
    console.log(L.join('\n'));
    return;
  }
  if (cmd === 'report') {
    const pi = args.indexOf('--prefix');
    const stop = (i: number) => { const j = args.slice(i + 1).findIndex((a) => a.startsWith('--')); return j < 0 ? args.length : i + 1 + j; };
    const prefixFiles = pi >= 0 ? args.slice(pi + 1, stop(pi)) : [];
    const files = args.slice(0, args.findIndex((a) => a.startsWith('--')) < 0 ? args.length : args.findIndex((a) => a.startsWith('--')));
    const runs: E32Run[] = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    const pre: E32Run[] = prefixFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    const n = Number(opt('deals') || 18000);
    const seeds = [...new Set(runs.map((r) => r.seed))];
    const vs = seeds.map((s) => verdict(runs.filter((r) => r.seed === s), pre.filter((r) => r.seed === s), n));
    const L: string[] = [];
    L.push('| Range | Control | Hands | v2 bb/100 | Δ = control − v2 (batch means, 95%) | Upper bound | iid 95% half-width (reference) | σ² iid / long-run (bb²) | Changed decisions | Punished |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const v of vs) for (const [e, c] of Object.entries(v.controls)) L.push(`| ${v.seed} | ${e} | ${v.n.toLocaleString('en-US')} | ${f1(v.v2.bb100)} ± ${v.v2.ci95.toFixed(1)} | ${f1(c.bb100)} ± ${c.ci95.toFixed(1)} | ${f1(c.upper)} | ± ${c.naiveCi.toFixed(1)} | ${c.s2.toFixed(0)} / ${c.s2lr.toFixed(0)} | ${c.changed} | ${c.punished ? 'yes' : '**no**'} |`);
    L.push('', '| Range | No illegal decisions | Accounting | Paired deals | No contamination | Complete (pre-registered n) | Reproducible prefix | Range verdict |', '|---|---|---|---|---|---|---|---|');
    const yn = (x: boolean | null) => (x === null ? 'not checked' : x ? 'yes' : '**no**');
    for (const v of vs) L.push(`| ${v.seed} | ${yn(v.checks.illegal)} | ${yn(v.checks.accounting)} | ${yn(v.checks.paired)} | ${yn(v.checks.contamination)} | ${yn(v.checks.complete)} | ${yn(v.checks.reproducible)} | **${v.pass ? 'PASS' : 'FAIL'}** |`);
    const admitted = vs.length === 2 && vs.every((v) => v.pass);
    L.push('', `**Admission: ${admitted ? 'PASS' : 'FAIL'}** (both ranges must pass separately; ranges are not pooled).`);
    const text = L.join('\n');
    if (opt('out')) fs.writeFileSync(opt('out'), text + '\n');
    if (opt('json')) {
      const agg = vs.map((v) => ({ ...v, runs: runs.filter((r) => r.seed === v.seed).map((r) => ({ engine: r.engine, deals: r.deals, hash: r.hash, dealHash: r.dealHash, illegal: r.illegal, accountingErrors: r.accountingErrors, changed: r.changed, preflop: r.preflop, vpip: r.vpip, ms: r.ms, result: r.result, batchMeansBB100: (() => { const b = Math.floor(r.perDeal.length / K); return Array.from({ length: K }, (_, i) => +(100 * mean(r.perDeal.slice(i * b, (i + 1) * b))).toFixed(2)); })() })) }));
      fs.writeFileSync(opt('json'), JSON.stringify({ admitted, ranges: agg }, null, 1) + '\n');
    }
    console.log(text);
    return;
  }
  throw new Error('usage: run | power | report');
}

if (process.argv[1] && /e32-admission\.ts$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
