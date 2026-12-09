// ============================================================
// Phase 3.2G: decision-point counterfactual evaluator, experiments (simulator only).
//
//   npx tsx sim/bot/g32-counterfactual.ts capture --seed S --hands H --out fixtures.json
//       Version 2 six-max self-play at 100bb (Hero v2 seed 7, opponents v2 seeds 500-504, 150 samples, no profile
//       learning so every hand is played from the same model state). Every Hero preflop decision becomes a fixture
//       (public history, Hero's cards, version 2's recommendation and the 'neg-nit' control's action).
//   npx tsx sim/bot/g32-counterfactual.ts toys --seed S --reps K --out toys.json
//       Bias and confidence-interval coverage on the analytical toys (src/bot/sim/counterfactual-toys.ts).
//   npx tsx sim/bot/g32-counterfactual.ts plan --fixtures fixtures.json --seed S --out jobs.json
//       The pre-registered job list (reference and poor-action fixtures, identical-action controls, model
//       sensitivity, decision-level 'neg-nit' estimate), fixed by rule before any rollout.
//   npx tsx sim/bot/g32-counterfactual.ts run --jobs jobs.json --shard i/n --out part.jsonl
//   npx tsx sim/bot/g32-counterfactual.ts report --jobs jobs.json --toys toys.json part*.jsonl --out agg.json
// ============================================================

import * as fs from 'fs';
import { CardId, handClass, hashSeed, parseCards, Rng } from '../../src/bot/cards';
import { applyAction, createHand, HandState } from '../../src/bot/table/engine';
import { botPolicy } from '../../src/bot/sim/policies';
import { Policy, PolicyView, playSession } from '../../src/bot/sim/table';
import {
  Choice, DecisionFixture, evaluateDecision, fixtureFromState, HistoryImpossibleError, legalAt, replayFixture, summarize, t975,
} from '../../src/bot/sim/counterfactual';
import { MODELS } from '../../src/bot/sim/counterfactual-models';
import { exactToy, Toy, toyFlopShove, toyPreflopShove, toyRiver } from '../../src/bot/sim/counterfactual-toys';
import { negativeAction } from './v4-bench';

const opt = (a: string[], f: string, d = '') => { const i = a.indexOf(`--${f}`); return i >= 0 ? a[i + 1] : d; };
const BB = 100;

// ---------- capture ----------

export interface Captured {
  fx: DecisionFixture;
  hand: number;
  /** Hero's first voluntary preflop decision of the hand. */
  first: boolean;
  situation: 'unopened' | 'facing-open' | 'other';
  position: string;
  cls: string;
  negNit: Choice;
}

export function situationOf(h: HandState, seat: number): Captured['situation'] {
  const vol = h.events.filter((e) => e.street === 'preflop' && !e.kind.startsWith('post'));
  const me = h.seats.find((s) => s.seat === seat)!;
  if (vol.some((e) => e.seat === seat)) return 'other';
  if (h.raisesThisStreet === 0 && !vol.some((e) => e.kind === 'call') && !me.pos!.isBigBlind) return 'unopened';
  if (h.raisesThisStreet === 1 && !vol.some((e) => e.kind === 'call')) return 'facing-open';
  return 'other';
}

async function capture(seed: number, hands: number): Promise<Captured[]> {
  const out: Captured[] = [];
  const hero = botPolicy({ engine: 'v2', seed: 7, samples: 150, name: 'hero', observe: false });
  let hand = -1, lastHand = '';
  const capt: Policy = {
    name: 'hero',
    act(v: PolicyView) {
      if (v.h.handId !== lastHand) { lastHand = v.h.handId; hand++; }
      const d = hero.agent.decideSync(v.h, v.seat, v.hole, 150);
      if (v.h.street === 'preflop') {
        const situation = situationOf(v.h, v.seat);
        const first = !v.h.events.some((e) => e.seat === v.seat && !e.kind.startsWith('post'));
        const fx = fixtureFromState(`${v.h.handId}:${v.h.events.length}`, v.h, v.seat, v.hole, hashSeed(seed, out.length), { engine: 'v2', kind: d.action, to: d.to });
        const nn = negativeAction('neg-nit', v);
        out.push({ fx, hand, first, situation, position: v.h.seats.find((s) => s.seat === v.seat)!.pos!.label, cls: handClass(v.hole[0], v.hole[1]), negNit: nn.kind === 'raise' || nn.kind === 'bet' ? { kind: nn.kind, to: nn.to } : { kind: nn.kind } });
      }
      return { kind: d.action, to: d.to };
    },
  };
  const players = [{ playerId: 'hero', policy: capt }, ...[0, 1, 2, 3, 4].map((i) => ({ playerId: `bot-v2-${i}`, policy: botPolicy({ engine: 'v2', seed: 500 + i, samples: 150, name: 'bot-v2', observe: false }) as Policy }))];
  const res = await playSession({ players, hands, seed, smallBlind: BB / 2, bigBlind: BB, startStack: 100 * BB, mode: 'cash' });
  if (res.illegal.length) throw new Error(`capture: ${res.illegal.length} illegal actions`);
  return out;
}

// ---------- constructed poor-action fixtures ----------

/** Six-max, 100bb, Hero in seat 0; `pre` are the actions before Hero's turn (seat, kind, to). */
function constructed(id: string, button: number, hole: string, pre: [number, 'fold' | 'call' | 'raise', number?][], seed: number): DecisionFixture {
  const h = createHand({ handId: id, tableSeats: 6, buttonSeat: button, smallBlind: 50, bigBlind: 100, seats: [0, 1, 2, 3, 4, 5].map((s) => ({ seat: s, playerId: s === 0 ? 'hero' : `bot-v2-${s - 1}`, stack: 10000 })) });
  for (const [seat, kind, to] of pre) applyAction(h, { seat, kind, to });
  return fixtureFromState(id, h, 0, parseCards(hole) as [CardId, CardId], seed);
}

export function poorFixtures(seed: number): { fx: DecisionFixture; B: Choice; label: string; mustDetect: boolean }[] {
  // Button 3: SB 4, BB 5, UTG 0 (Hero first to act).
  const utg = (id: string, hole: string, k: number) => constructed(id, 3, hole, [], hashSeed(seed, k));
  // Button 4: SB 5, BB 0 (Hero); UTG 1, MP 2, CO 3, BTN 4.
  const bbVsBtn = constructed('poor-KK-bb-fold', 4, 'Ks Kh', [[1, 'fold'], [2, 'fold'], [3, 'fold'], [4, 'raise', 250], [5, 'fold']], hashSeed(seed, 2));
  return [
    { fx: utg('poor-AA-utg-fold', 'As Ah', 1), B: { kind: 'fold' }, label: 'AA UTG: fold instead of v2', mustDetect: true },
    { fx: bbVsBtn, B: { kind: 'fold' }, label: 'KK BB vs button open: fold instead of v2', mustDetect: true },
    { fx: utg('poor-72o-utg-shove', '7c 2d', 3), B: { kind: 'raise', to: 10000 }, label: '72o UTG: all-in instead of v2', mustDetect: true },
    { fx: utg('poor-72o-utg-open', '7c 2d', 4), B: { kind: 'raise', to: 250 }, label: '72o UTG: open 2.5bb instead of v2 (small effect; reported only)', mustDetect: false },
  ];
}

// ---------- plan ----------

export interface Job {
  id: string;
  group: 'reference' | 'poor' | 'identical' | 'sensitivity' | 'continuing' | 'negnit';
  fx: DecisionFixture;
  model: string;
  mode: 'paired' | 'independent';
  A: Choice; B: Choice;
  holdings: number; runouts: number;
  meta?: Record<string, unknown>;
}

const toChoice = (s: DecisionFixture['source']): Choice => (s!.kind === 'raise' || s!.kind === 'bet' ? { kind: s!.kind, to: s!.to } : { kind: s!.kind });

/** The pre-registered alternative to version 2's action at a reference fixture. */
export function alternative(c: Captured): Choice {
  const a = c.fx.source!.kind;
  if (c.situation === 'unopened') return a === 'fold' ? { kind: 'raise', to: c.position === 'SB' ? 300 : 250 } : { kind: 'fold' };
  return a === 'fold' ? { kind: 'call' } : { kind: 'fold' };
}

/** Version 2's own recommendation at a fixture (Hero seed 7, 150 samples; deterministic per fixture). */
export function v2Action(fx: DecisionFixture): Choice {
  const d = botPolicy({ engine: 'v2', seed: 7, samples: 150, name: 'hero' }).agent.decideSync(replayFixture(fx), fx.heroSeat, fx.heroHole, 150);
  return d.action === 'raise' || d.action === 'bet' ? { kind: d.action, to: d.to } : { kind: d.action };
}

/**
 * The pre-registered "both continue" pair at a reference fixture (common random numbers can only help when both
 * branches play on): unopened and v2 folds: open 2.5bb (SB 3bb) vs open 4bb; unopened and v2 opens: v2's open vs a
 * limp (call); facing an open and v2 folds: call vs 3-bet; facing an open and v2 continues: v2's action vs the other
 * continuing action (call <-> 3-bet). 3-bet size: 3x the open in position, 4x from the blinds.
 */
export function continuingPair(c: Captured): [Choice, Choice] {
  const h = replayFixture(c.fx);
  const v2 = toChoice(c.fx.source);
  const oop = c.position === 'SB' || c.position === 'BB';
  const threeBet: Choice = { kind: 'raise', to: Math.round(h.currentBet * (oop ? 4 : 3)) };
  if (c.situation === 'unopened') return v2.kind === 'fold' ? [{ kind: 'raise', to: c.position === 'SB' ? 300 : 250 }, { kind: 'raise', to: 400 }] : [v2, { kind: 'call' }];
  if (v2.kind === 'fold') return [{ kind: 'call' }, threeBet];
  return [v2, v2.kind === 'call' ? threeBet : { kind: 'call' }];
}

export const PLAN = { holdings: 200, runouts: 2, identicalHoldings: 20, negnitFixtures: 60, negnitHoldings: 50 };

export function plan(caps: Captured[], seed: number): Job[] {
  const P = PLAN;
  const jobs: Job[] = [];
  const firsts = caps.filter((c) => c.first);
  // Reference fixtures: in capture order, the first 3 of each (situation, v2 folds or not) cell.
  const cellsWanted: [Captured['situation'], boolean][] = [['unopened', true], ['unopened', false], ['facing-open', true], ['facing-open', false]];
  const refs: Captured[] = [];
  for (const [sit, folds] of cellsWanted) refs.push(...firsts.filter((c) => c.situation === sit && (c.fx.source!.kind === 'fold') === folds).slice(0, 3));
  if (refs.length !== 12) throw new Error(`only ${refs.length} reference fixtures found`);
  const poor = poorFixtures(seed);
  const all: { fx: DecisionFixture; A: Choice; B: Choice; group: 'reference' | 'poor'; meta: Record<string, unknown>; pair2?: [Choice, Choice] }[] = [
    ...refs.map((c) => ({ fx: c.fx, A: toChoice(c.fx.source), B: alternative(c), group: 'reference' as const, meta: { situation: c.situation, position: c.position, cls: c.cls }, pair2: continuingPair(c) })),
    ...poor.map((p) => ({ fx: p.fx, A: v2Action(p.fx), B: p.B, group: 'poor' as const, meta: { label: p.label, mustDetect: p.mustDetect } })),
  ];
  const job = (id: string, group: Job['group'], x: typeof all[number], model: string, mode: Job['mode'], A: Choice, B: Choice, holdings: number, runouts: number, meta: Record<string, unknown>) => {
    for (const c of [A, B]) { const e = legalAt(x.fx, c); if (e) throw new Error(`${id}: planned action illegal (${e.code})`); }
    jobs.push({ id, group, fx: x.fx, model, mode, A, B, holdings, runouts, meta });
  };
  for (const x of all) {
    for (const mode of ['paired', 'independent'] as const) job(`${x.fx.id}|v2|${mode}`, x.group, x, 'v2', mode, x.A, x.B, P.holdings, P.runouts, x.meta);
    for (const m of ['tight', 'loose-passive', 'adaptive-flagged']) job(`${x.fx.id}|${m}|paired`, 'sensitivity', x, m, 'paired', x.A, x.B, P.holdings, P.runouts, x.meta);
    job(`${x.fx.id}|v2|identical`, 'identical', x, 'v2', 'paired', x.A, x.A, P.identicalHoldings, 1, x.meta);
    if (x.pair2) for (const mode of ['paired', 'independent'] as const) job(`${x.fx.id}|v2|${mode}|cont`, 'continuing', x, 'v2', mode, x.pair2[0], x.pair2[1], P.holdings, P.runouts, x.meta);
  }
  // Decision-level estimate of the 'neg-nit' control's preflop deviations (first deviation per hand): fixtures drawn
  // uniformly without replacement with a fixed seed from all first decisions where the control's action differs.
  const dev = firsts.filter((c) => c.negNit.kind !== c.fx.source!.kind || (c.negNit.to ?? 0) !== (c.fx.source!.to ?? 0));
  const r = new Rng(hashSeed(seed, 4401));
  const pool = dev.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = r.int(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const hands = new Set(caps.map((c) => c.hand)).size;
  for (const c of pool.slice(0, P.negnitFixtures)) jobs.push({ id: `${c.fx.id}|negnit`, group: 'negnit', fx: c.fx, model: 'v2', mode: 'paired', A: c.negNit, B: toChoice(c.fx.source), holdings: P.negnitHoldings, runouts: 1, meta: { deviations: dev.length, hands, cls: c.cls, position: c.position, situation: c.situation } });
  return jobs;
}

// ---------- run ----------

async function run(jobs: Job[], shard: number, of: number, out: string) {
  const done = new Set<string>(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).id) : []);
  const t0 = Date.now();
  for (let k = 0; k < jobs.length; k++) {
    if (k % of !== shard || done.has(jobs[k].id)) continue;
    const j = jobs[k];
    const model = MODELS[j.model]();
    const cont = model.build(j.fx);
    const A = j.A;
    const B = j.group === 'identical' ? A : j.B;
    let line: Record<string, unknown>;
    try {
      const r = evaluateDecision(j.fx, model, A, B, { holdings: j.holdings, runouts: j.runouts, mode: j.mode }, cont);
      line = { id: j.id, group: j.group, model: j.model, mode: j.mode, A, B, meta: j.meta, diff: r.diff, a: r.a, b: r.b, clusters: r.clusters.map((c) => c.d), rolloutVar: r.rolloutVar, ess: r.ess, rollouts: r.rollouts, illegal: r.illegal, meanAttempts: r.meanAttempts, ms: r.ms };
    } catch (e) {
      if (!(e instanceof HistoryImpossibleError)) throw e;
      line = { id: j.id, group: j.group, model: j.model, mode: j.mode, A, B, meta: j.meta, impossible: (e as Error).message };
    }
    fs.appendFileSync(out, JSON.stringify(line) + '\n');
    console.error(`[${shard}/${of}] ${j.id}: ${line.diff ? `${((line.diff as { mean: number }).mean).toFixed(2)} ± ${(1.96 * (line.diff as { se: number }).se).toFixed(2)} bb` : 'impossible'} (${(((line.ms as number) ?? 0) / 1000).toFixed(0)} s, total ${((Date.now() - t0) / 60000).toFixed(1)} min)`);
  }
}

// ---------- toys ----------

export interface ToyRow { toy: string; mode: string; holdings: number; runouts: number; reps: number; exact: number; meanEst: number; bias: number; biasSe: number; coverage: number; meanSe: number; sdEst: number; msPerRep: number; rolloutsPerRep: number; criterion: boolean }

export function toyStudy(seed: number, reps: number): { rows: ToyRow[]; exact: Record<string, { ev: Record<string, number>; combos: number; equity: number }> } {
  const toys: [Toy, number, number, boolean][] = [
    [toyRiver('value'), 50, 2, true], [toyRiver('bluff'), 50, 2, true], [toyFlopShove(), 50, 2, true],
    [toyPreflopShove(), 1000, 1, true], [toyPreflopShove(), 100, 1, false],
  ];
  const rows: ToyRow[] = [];
  const exact: Record<string, { ev: Record<string, number>; combos: number; equity: number }> = {};
  for (const [t, N, R, criterion] of toys) {
    const ex = exact[t.id] ?? (exact[t.id] = exactToy(t));
    const [A, B] = t.actions;
    const truth = (ex.ev[A.label] - ex.ev[B.label]) / BB;
    for (const mode of ['paired', 'independent'] as const) {
      const est: number[] = []; let cover = 0, seSum = 0; const t0 = performance.now(); let rolls = 0;
      for (let k = 0; k < reps; k++) {
        const fx = { ...t.fx, seed: hashSeed(seed, k, N) };
        const r = evaluateDecision(fx, t.model, A.c, B.c, { holdings: N, runouts: R, mode });
        est.push(r.diff.mean); seSum += r.diff.se; rolls += r.rollouts;
        if (r.diff.lo <= truth && truth <= r.diff.hi) cover++;
      }
      const s = summarize(est);
      rows.push({ toy: t.id, mode, holdings: N, runouts: R, reps, exact: truth, meanEst: s.mean, bias: s.mean - truth, biasSe: s.se, coverage: cover / reps, meanSe: seSum / reps, sdEst: s.se * Math.sqrt(reps), msPerRep: (performance.now() - t0) / reps, rolloutsPerRep: rolls / reps, criterion });
      console.error(`${t.id} N=${N} ${mode}: exact ${truth.toFixed(3)} mean ${s.mean.toFixed(3)} (bias ${(s.mean - truth).toFixed(3)} ± ${(1.96 * s.se).toFixed(3)}) coverage ${(cover / reps).toFixed(3)}`);
    }
  }
  return { rows, exact };
}

// ---------- report (aggregation) ----------

function aggregate(jobs: Job[], lines: Record<string, any>[], handsDealt?: number) {
  const by = new Map(lines.map((l) => [l.id, l]));
  const missing = jobs.filter((j) => !by.has(j.id)).map((j) => j.id);
  const illegal = lines.reduce((s, l) => s + (l.illegal ?? 0), 0);
  const fixtures = [...new Set(jobs.filter((j) => j.group === 'reference' || j.group === 'poor').map((j) => j.fx.id))];
  const pairStats = (p: any, q: any) => p?.diff && q?.diff ? {
    paired: { mean: p.diff.mean, se: p.diff.se, lo: p.diff.lo, hi: p.diff.hi, ess: p.ess, rollouts: p.rollouts, ms: p.ms, rolloutVar: p.rolloutVar, attempts: p.meanAttempts, A: p.A, B: p.B },
    independent: { mean: q.diff.mean, se: q.diff.se, lo: q.diff.lo, hi: q.diff.hi, ess: q.ess, rollouts: q.rollouts, ms: q.ms, rolloutVar: q.rolloutVar },
    z: (p.diff.mean - q.diff.mean) / Math.sqrt(p.diff.se ** 2 + q.diff.se ** 2),
    // variance ratio and efficiency ratio (1 / (variance × compute)), paired over independent
    varRatio: q.diff.se ** 2 / p.diff.se ** 2,
    effRatio: (q.diff.se ** 2 * q.ms) / (p.diff.se ** 2 * p.ms),
  } : null;
  const perFixture = fixtures.map((id) => {
    const p = by.get(`${id}|v2|paired`), idn = by.get(`${id}|v2|identical`);
    const sens = ['v2', 'tight', 'loose-passive', 'adaptive-flagged'].map((m) => {
      const l = m === 'v2' ? p : by.get(`${id}|${m}|paired`);
      return l?.diff ? { model: m, mean: l.diff.mean, lo: l.diff.lo, hi: l.diff.hi, se: l.diff.se, attempts: l.meanAttempts, ms: l.ms } : { model: m, impossible: true };
    });
    return {
      id, group: p?.group, meta: p?.meta,
      main: pairStats(p, by.get(`${id}|v2|independent`)),
      cont: pairStats(by.get(`${id}|v2|paired|cont`), by.get(`${id}|v2|independent|cont`)),
      identical: idn && { maxAbs: Math.max(...idn.clusters.map((x: number) => Math.abs(x))), rollouts: idn.rollouts },
      sens,
    };
  });
  // neg-nit decision-level estimate per 100 hands: (deviations / hands) × mean local value, two-stage SE.
  const nn = lines.filter((l) => l.group === 'negnit' && l.diff);
  let negnit = null;
  if (nn.length) {
    const meta = nn[0].meta as { deviations: number; hands: number };
    const loc = summarize(nn.map((l) => l.diff.mean));
    // Per hand DEALT: hands where Hero never acted (a walk in the big blind) count, with no deviation.
    const rate = meta.deviations / (handsDealt ?? meta.hands);
    const ms = nn.reduce((s, l) => s + l.ms, 0);
    negnit = { m: nn.length, deviations: meta.deviations, handsWithDecision: meta.hands, handsDealt: handsDealt ?? meta.hands, rate, local: loc, bb100: 100 * rate * loc.mean, se100: 100 * rate * loc.se, ci100: 100 * rate * loc.se * t975(nn.length - 1), cpuMs: ms, rollouts: nn.reduce((s, l) => s + l.rollouts, 0) };
  }
  const geo = (xs: number[]) => { const ok = xs.filter((x) => Number.isFinite(x) && x > 0); return Math.exp(ok.reduce((s, x) => s + Math.log(x), 0) / ok.length); };
  const effOf = (xs: { effRatio: number; varRatio: number }[]) => ({ n: xs.length, geoMeanEffRatio: geo(xs.map((f) => f.effRatio)), geoMeanVarRatio: geo(xs.map((f) => f.varRatio)), over1: xs.filter((f) => f.effRatio > 1).length });
  const conts = perFixture.map((f) => f.cont).filter((x): x is NonNullable<typeof x> => !!x);
  const mains = perFixture.filter((f) => f.group === 'reference').map((f) => f.main).filter((x): x is NonNullable<typeof x> => !!x);
  const zs = [...perFixture.map((f) => f.main?.z), ...conts.map((c) => c.z)].filter((z): z is number => Number.isFinite(z));
  return {
    missing, illegal, perFixture, negnit,
    efficiency: { continuing: effOf(conts), foldPairs: effOf(mains) },
    crn: { n: zs.length, maxAbsZ: Math.max(...zs.map(Math.abs)), over196: zs.filter((z) => Math.abs(z) > 1.96).length },
    impossible: lines.filter((l) => l.impossible).map((l) => l.id),
    cpuMs: lines.reduce((s, l) => s + (l.ms ?? 0), 0), rollouts: lines.reduce((s, l) => s + (l.rollouts ?? 0), 0),
  };
}

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'capture') {
    const caps = await capture(Number(opt(a, 'seed')), Number(opt(a, 'hands')));
    fs.writeFileSync(opt(a, 'out'), JSON.stringify(caps));
    console.error(`captured ${caps.length} preflop decisions (${caps.filter((c) => c.first).length} first decisions)`);
  } else if (cmd === 'plan') {
    const jobs = plan(JSON.parse(fs.readFileSync(opt(a, 'fixtures'), 'utf8')), Number(opt(a, 'seed')));
    fs.writeFileSync(opt(a, 'out'), JSON.stringify(jobs));
    const c: Record<string, number> = {}; for (const j of jobs) c[j.group] = (c[j.group] ?? 0) + 1;
    console.error(`${jobs.length} jobs`, c, 'rollouts', jobs.reduce((s, j) => s + 2 * j.holdings * j.runouts, 0));
  } else if (cmd === 'run') {
    const [i, n] = opt(a, 'shard', '0/1').split('/').map(Number);
    await run(JSON.parse(fs.readFileSync(opt(a, 'jobs'), 'utf8')), i, n, opt(a, 'out'));
  } else if (cmd === 'toys') {
    const t0 = Date.now();
    const r = toyStudy(Number(opt(a, 'seed')), Number(opt(a, 'reps')));
    fs.writeFileSync(opt(a, 'out'), JSON.stringify({ ...r, ms: Date.now() - t0 }, null, 1));
  } else if (cmd === 'report') {
    const jobs: Job[] = JSON.parse(fs.readFileSync(opt(a, 'jobs'), 'utf8'));
    const files = a.filter((x) => x.endsWith('.jsonl'));
    const lines = files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    const agg = aggregate(jobs, lines, opt(a, 'hands') ? Number(opt(a, 'hands')) : undefined);
    const toys = opt(a, 'toys') ? JSON.parse(fs.readFileSync(opt(a, 'toys'), 'utf8')) : null;
    fs.writeFileSync(opt(a, 'out'), JSON.stringify({ toys, ...agg }, null, 1));
    console.error(JSON.stringify({ missing: agg.missing.length, illegal: agg.illegal, efficiency: agg.efficiency, crn: agg.crn, negnit: agg.negnit, cpuMin: agg.cpuMs / 60000, rollouts: agg.rollouts }, null, 1));
  } else {
    console.error('usage: capture | plan | run | toys | report');
    process.exit(2);
  }
}

if (process.argv[1] && /g32-counterfactual\.ts$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
