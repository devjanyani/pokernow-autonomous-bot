// ============================================================
// Phase 3.2F: calibration and pilot of the adaptive preflop opponent (src/bot/sim/adaptive.ts).
//
//   npx tsx sim/bot/f32-pilot.ts calibrate --seed S --deals N --out file.json
//       Version 2 self-play only (cell b-six-self-100, Hero = v2): the pool's fold-to-open by defender bucket and
//       fold-to-3-bet, counted with the adaptive opponent's own opportunity definition. Sets the population priors.
//   npx tsx sim/bot/f32-pilot.ts run --cell b-six-adapt-100|b-six-self-100 --engine E --seed S --deals N --out file.json
//       One engine through runCell (unchanged), with the passive accounting / pairing checks of Phase 3.2E and, for the
//       adaptive cell, every opponent's adaptation counters (overrides, targets, first credible flag).
//   npx tsx sim/bot/f32-pilot.ts report <run.json> [...] [--out report.md]
// ============================================================

import * as fs from 'fs';
import { createHash } from 'crypto';
import { ADAPTIVE_REGISTRY, preflopOpportunities } from '../../src/bot/sim/adaptive';
import { cells32b, cells32f, EngineId, runCell } from './v4-bench';
import { batchMeans, requiredHands } from './d32-report';
import { HERO } from './v4-bench';

const opt = (a: string[], f: string) => { const i = a.indexOf(`--${f}`); return i >= 0 ? a[i + 1] : ''; };
const allCells = () => [...cells32b(), ...cells32f()];

async function calibrate(seed: number, deals: number) {
  const c = cells32b().find((x) => x.id === 'b-six-self-100')!;
  const k: Record<string, { n: number; f: number }> = { 'open-BB': { n: 0, f: 0 }, 'open-other': { n: 0, f: 0 }, '3bet': { n: 0, f: 0 } };
  const opens: Record<string, { n: number; d: number }> = {};
  await runCell(c, 'v2', deals, seed, 150, {
    onHand: (r) => {
      for (const o of preflopOpportunities(r.h)) { const key = o.kind === '3bet' ? '3bet' : `open-${o.bucket}`; k[key].n++; if (o.folded) k[key].f++; }
      // first-in open rate by chart position (all players)
      const vol = r.h.events.filter((e) => e.street === 'preflop' && !e.kind.startsWith('post'));
      for (const e of vol) {
        const s = r.h.seats.find((x) => x.seat === e.seat)!;
        const lab = s.pos?.chart6 ?? 'EP';
        (opens[lab] ??= { n: 0, d: 0 }).d++;
        if (e.kind === 'raise' || e.kind === 'bet') opens[lab].n++;
        if (e.kind !== 'fold') break;
      }
    },
  });
  return { seed, deals, foldTo: Object.fromEntries(Object.entries(k).map(([a, b]) => [a, { ...b, rate: b.f / b.n }])), firstInRaise: Object.fromEntries(Object.entries(opens).map(([a, b]) => [a, { ...b, rate: b.n / b.d }])) };
}

async function run(cellId: string, engine: EngineId, seed: number, deals: number) {
  const cell = allCells().find((c) => c.id === cellId)!;
  ADAPTIVE_REGISTRY.length = 0;
  let accountingErrors = 0;
  const dh = createHash('sha256');
  const heroOpp = { open: { n: 0, f: 0 } };
  const r = await runCell(cell, engine, deals, seed, 150, {
    onHand: (h, heroSeat) => {
      let sum = 0; for (const v of h.nets.values()) sum += v;
      if (Math.abs(sum) > 1e-6) accountingErrors++;
      dh.update(`${h.h.buttonSeat}|${heroSeat}|${[...h.holes.entries()].sort((a, b) => a[0] - b[0]).map(([s, c]) => `${s}:${c.join(',')}`).join(' ')}\n`);
      for (const o of preflopOpportunities(h.h)) if (o.playerId === HERO && o.kind === 'open') { heroOpp.open.n++; if (o.folded) heroOpp.open.f++; }
    },
  });
  const opps = ADAPTIVE_REGISTRY.map((p) => ({
    name: p.name, hands: p.stats.hands, stealSpots: p.stats.stealSpots, steals: p.stats.steals, threeBetSpots: p.stats.threeBetSpots, threeBets: p.stats.threeBets,
    byTarget: p.stats.byTarget, firstFlag: p.stats.firstFlag,
    heroProfile: p.profiles.get(HERO) ?? null,
  }));
  return { cell: cellId, engine, seed, deals: r.deals, perDeal: r.perDeal, hash: r.hash, illegal: r.stats.illegal, changed: r.stats.changed, vpip: r.stats.vpip, accountingErrors, dealHash: dh.digest('hex').slice(0, 16), heroFoldToOpen: heroOpp.open, ms: r.ms, result: r.result, opponents: opps };
}

type Run = Awaited<ReturnType<typeof run>>;

function report(runs: Run[]): string {
  const L: string[] = [];
  const f1 = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;
  L.push('| Cell | Seed | Engine | Hands | bb/100 (iid 95%) | Hero fold-to-open (n) | Illegal | Accounting errors | Deal hash | Opp. steals / spots | Opp. added 3-bets / spots | Overrides credited to Hero | Overrides credited to other bots |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of runs) {
    const o = r.opponents;
    const st = o.reduce((a, x) => a + x.steals, 0), ss = o.reduce((a, x) => a + x.stealSpots, 0);
    const tb = o.reduce((a, x) => a + x.threeBets, 0), ts = o.reduce((a, x) => a + x.threeBetSpots, 0);
    const toHero = o.reduce((a, x) => a + (x.byTarget[HERO] ?? 0), 0);
    const toBots = o.reduce((a, x) => a + Object.entries(x.byTarget).filter(([k]) => k !== HERO).reduce((s, [, v]) => s + v, 0), 0);
    L.push(`| ${r.cell} | ${r.seed} | ${r.engine} | ${r.deals} | ${f1(r.result.bb100)} ± ${r.result.ci95.toFixed(1)} | ${(100 * r.heroFoldToOpen.f / Math.max(1, r.heroFoldToOpen.n)).toFixed(0)}% (${r.heroFoldToOpen.n}) | ${r.illegal} | ${r.accountingErrors} | \`${r.dealHash}\` | ${o.length ? `${st} / ${ss}` : '–'} | ${o.length ? `${tb} / ${ts}` : '–'} | ${o.length ? toHero : '–'} | ${o.length ? toBots : '–'} |`);
  }
  L.push('', '| Cell | Seed | Engine | First credible flag of Hero (hands observed, opportunities, folds) by each adaptive opponent |', '|---|---|---|---|');
  for (const r of runs) if (r.opponents.length) L.push(`| ${r.cell} | ${r.seed} | ${r.engine} | ${r.opponents.map((o) => (o.firstFlag[HERO] ? `${o.firstFlag[HERO].hands} / ${o.firstFlag[HERO].n} / ${o.firstFlag[HERO].f}` : 'never')).join('; ')} |`);
  L.push('', '| Cell | Seed | Control | Δ = control − v2 (batch means 95%) | Upper bound | σ² per hand | Hands for 50bb/100 | Hands for the observed Δ |', '|---|---|---|---|---|---|---|---|');
  const keys = [...new Set(runs.map((r) => `${r.cell}|${r.seed}`))];
  for (const key of keys) {
    const rs = runs.filter((r) => `${r.cell}|${r.seed}` === key);
    const v2 = rs.find((r) => r.engine === 'v2');
    if (!v2) continue;
    for (const c of rs.filter((r) => r.engine !== 'v2')) {
      const d = c.perDeal.map((x, i) => x - v2.perDeal[i]);
      const bm = batchMeans(d);
      const m = d.reduce((a, x) => a + x, 0) / d.length, s2 = d.reduce((a, x) => a + (x - m) ** 2, 0) / (d.length - 1);
      L.push(`| ${c.cell} | ${c.seed} | ${c.engine} | ${f1(bm.bb100)} ± ${bm.ci95.toFixed(1)} | ${f1(bm.bb100 + bm.ci95)} | ${s2.toFixed(0)} | ${requiredHands(s2).toLocaleString('en-US')} | ${Math.abs(bm.bb100) > 0.5 ? requiredHands(s2, Math.abs(bm.bb100)).toLocaleString('en-US') : '–'} |`);
    }
  }
  return L.join('\n');
}

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'calibrate') { const r = await calibrate(Number(opt(a, 'seed')), Number(opt(a, 'deals'))); fs.writeFileSync(opt(a, 'out'), JSON.stringify(r, null, 1)); console.log(JSON.stringify(r, null, 1)); return; }
  if (cmd === 'run') {
    const r = await run(opt(a, 'cell'), opt(a, 'engine') as EngineId, Number(opt(a, 'seed')), Number(opt(a, 'deals')));
    fs.writeFileSync(opt(a, 'out'), JSON.stringify(r));
    console.error(`${r.cell} ${r.engine} seed ${r.seed}: ${r.result.bb100.toFixed(1)} ± ${r.result.ci95.toFixed(1)} (${r.deals} deals, ${(r.ms ?? 0) / 1000} s, illegal ${r.illegal}, accounting ${r.accountingErrors}, deals ${r.dealHash})`);
    return;
  }
  if (cmd === 'report') {
    const files = a.filter((x, i) => !x.startsWith('--') && a[i - 1] !== '--out');
    const text = report(files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))));
    if (opt(a, 'out')) fs.writeFileSync(opt(a, 'out'), text + '\n');
    console.log(text);
    return;
  }
  throw new Error('usage: calibrate | run | report');
}

if (process.argv[1] && /f32-pilot\.ts$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
