// ============================================================
// Phase 3.2C: evaluator diagnostics. Why does a call-anything preflop control win against a pool built to punish
// loose calls?
//
//   npx tsx sim/bot/evaluator-diag.ts --cell b-six-punish-100 [--engines v2,neg-call-any] [--deals 2000]
//        [--seed-base 36000] [--traces 8] [--out reports/x.md] [--json scratch.json]
//
// Runs the first engine (the baseline) and the second (the control) on the same cell and seed as sim/bot/v4-bench.ts
// (seed = seed-base + the cell's index), then reports:
//   1. per player family, an action profile measured from the hand records (preflop open sizes, VPIP / PFR, response to
//      one raise, continuation bets, check-raises, aggression by street, fold to a bet, showdown, river bet strength,
//      average pot);
//   2. the paired difference split by whether the control changed a preflop decision in that deal, and for the
//      changed deals: who raised, what the call cost, how the hand ended, which families paid, and how much Hero won
//      beyond its all-in equity at the flop (realisation against the actual cards);
//   3. hand traces of changed deals.
// Everything is measured from the simulator's own records (it knows every hole card); nothing is inferred.
// Development seeds only (reports/V4_PREREGISTERED_SEEDS.md).
// ============================================================

import * as fs from 'fs';
import { CardId, cardsStr, handClass } from '../../src/bot/cards';
import { evaluateHand } from '../../src/core/equity/hand-eval';
import { classPercentile } from '../../src/bot/ranges/range';
import { HandResult, pairedDiff } from '../../src/bot/sim/table';
import { HandState, potTotal } from '../../src/bot/table/engine';
import { cells, cells31c, cells32b, EngineId, runCell } from './v4-bench';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const BB = 100;
const family = (playerId: string) => (playerId === 'hero' ? 'hero' : playerId.replace(/-\d+$/, ''));

// ---------- hand strength helpers ----------

const DECK: CardId[] = Array.from({ length: 52 }, (_, i) => i);

/** Share of the other possible holdings that the given hand beats (ties half) on a complete board: 0 = worst, 1 = nuts. */
export function riverPercentile(hole: [CardId, CardId], board: readonly CardId[]): number {
  const dead = new Set<number>([...hole, ...board]);
  const mine = evaluateHand([...hole, ...board]);
  const rest = DECK.filter((c) => !dead.has(c));
  let w = 0, n = 0;
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
    const r = evaluateHand([rest[i], rest[j], ...board]);
    w += r < mine ? 1 : r === mine ? 0.5 : 0; n++;
  }
  return w / n;
}

/** Exact share of the pot Hero wins against the actual live hands on the flop, enumerating turn and river. */
export function flopEquityVsActual(hero: [CardId, CardId], opps: [CardId, CardId][], flop: readonly CardId[]): number {
  const dead = new Set<number>([...hero, ...flop, ...opps.flat()]);
  const rest = DECK.filter((c) => !dead.has(c));
  let share = 0, n = 0;
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
    const board = [...flop, rest[i], rest[j]];
    const hr = evaluateHand([...hero, ...board]);
    let best = hr, tied = 1, heroBest = true;
    for (const o of opps) {
      const r = evaluateHand([...o, ...board]);
      if (r > best) { best = r; tied = 1; heroBest = false; } else if (r === best) tied++;
    }
    share += heroBest && hr === best ? 1 / tied : 0; n++;
  }
  return share / n;
}

// ---------- per-family action profile ----------

interface Prof {
  hands: number; vpip: number; pfr: number;
  firstIn: number; opens: number; limps: number; openSizes: number[];
  facingRaise: number; foldVsRaise: number; callVsRaise: number; threeBet: number;
  cbetOpp: number; cbet: number;
  xrOpp: number; xr: number;
  street: Record<string, { acts: number; aggr: number }>;
  facingBet: number; foldToBet: number; raiseVsBet: number;
  sawFlop: number; wtsd: number; wonSd: number; potsSeen: number[];
  riverBets: number[]; // percentile of the bettor's river hand for each river bet or raise
}
const newProf = (): Prof => ({
  hands: 0, vpip: 0, pfr: 0, firstIn: 0, opens: 0, limps: 0, openSizes: [], facingRaise: 0, foldVsRaise: 0, callVsRaise: 0, threeBet: 0,
  cbetOpp: 0, cbet: 0, xrOpp: 0, xr: 0, street: {}, facingBet: 0, foldToBet: 0, raiseVsBet: 0, sawFlop: 0, wtsd: 0, wonSd: 0, potsSeen: [], riverBets: [],
});

export function profileHand(r: HandResult, profs: Map<string, Prof>): void {
  const h = r.h;
  const fam = new Map(h.seats.map((s) => [s.seat, family(s.playerId)]));
  const get = (seat: number) => { const f = fam.get(seat)!; let p = profs.get(f); if (!p) { p = newProf(); profs.set(f, p); } return p; };
  const acts = h.events.filter((e) => !e.kind.startsWith('post'));
  const dealt = h.seats.filter((s) => s.dealtIn);
  for (const s of dealt) get(s.seat).hands++;
  // Preflop
  let raises = 0, limpers = 0;
  const firstSeen = new Set<number>();
  const pre = acts.filter((e) => e.street === 'preflop');
  const lastPreRaiser = [...pre].reverse().find((e) => e.kind === 'raise')?.seat ?? null;
  for (const e of pre) {
    const p = get(e.seat);
    if (!firstSeen.has(e.seat)) {
      firstSeen.add(e.seat);
      if (raises === 0 && limpers === 0) {
        p.firstIn++;
        if (e.kind === 'raise') { p.opens++; p.openSizes.push(e.to / BB); } else if (e.kind === 'call') p.limps++;
      } else if (raises === 1) {
        p.facingRaise++;
        if (e.kind === 'fold') p.foldVsRaise++; else if (e.kind === 'call') p.callVsRaise++; else if (e.kind === 'raise') p.threeBet++;
      }
    }
    if (e.kind === 'raise') raises++; else if (e.kind === 'call' && raises === 0) limpers++;
  }
  for (const s of dealt) {
    const mine = pre.filter((e) => e.seat === s.seat);
    if (mine.some((e) => e.kind === 'call' || e.kind === 'raise')) get(s.seat).vpip++;
    if (mine.some((e) => e.kind === 'raise')) get(s.seat).pfr++;
  }
  // Postflop
  const sawFlop = h.board.length >= 3 ? dealt.filter((s) => !pre.some((e) => e.seat === s.seat && e.kind === 'fold')) : [];
  for (const s of sawFlop) { const p = get(s.seat); p.sawFlop++; p.potsSeen.push(potTotal(h) / BB); }
  for (const st of ['flop', 'turn', 'river']) {
    const ev = acts.filter((e) => e.street === st);
    let bet = false;
    const checked = new Set<number>();
    let firstBetChance = true;
    for (const e of ev) {
      const p = get(e.seat);
      const sp = (p.street[st] ??= { acts: 0, aggr: 0 });
      sp.acts++;
      if (e.kind === 'bet' || e.kind === 'raise') sp.aggr++;
      if (st === 'flop' && e.seat === lastPreRaiser && !bet && firstBetChance) { p.cbetOpp++; if (e.kind === 'bet') p.cbet++; firstBetChance = false; }
      if (bet) {
        p.facingBet++;
        if (e.kind === 'fold') p.foldToBet++;
        if (e.kind === 'raise') p.raiseVsBet++;
        if (checked.has(e.seat)) { p.xrOpp++; if (e.kind === 'raise') p.xr++; checked.delete(e.seat); }
      } else if (e.kind === 'check') checked.add(e.seat);
      if (st === 'river' && (e.kind === 'bet' || e.kind === 'raise')) p.riverBets.push(riverPercentile(r.holes.get(e.seat)!, h.board));
      if (e.kind === 'bet' || e.kind === 'raise') bet = true;
    }
  }
  if (h.wentToShowdown) for (const s of dealt.filter((x) => !x.folded)) { const p = get(s.seat); p.wtsd++; if ((r.nets.get(s.seat) ?? 0) > 0) p.wonSd++; }
}

const pc = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : '—');
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

function profileTable(profs: Map<string, Prof>): string[] {
  const out = [
    '| Family | Hands | VPIP | PFR | Open (first in) | Limp | Open size (bb): ≤2.5 / ≤3.5 / ≤6 / >6 | vs one raise: fold / call / 3-bet | Flop c-bet | Check-raise | Aggr. flop / turn / river | Fold to bet | WTSD (of flops) | Won at SD | River bets: value (≥80th pct) / bluff (<40th) | Avg pot when seeing flop (bb) |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const [f, p] of [...profs.entries()].sort()) {
    const sz = p.openSizes;
    const b = [sz.filter((x) => x <= 2.5).length, sz.filter((x) => x > 2.5 && x <= 3.5).length, sz.filter((x) => x > 3.5 && x <= 6).length, sz.filter((x) => x > 6).length];
    const ag = (st: string) => pc(p.street[st]?.aggr ?? 0, p.street[st]?.acts ?? 0);
    out.push(`| ${f} | ${p.hands} | ${pc(p.vpip, p.hands)} | ${pc(p.pfr, p.hands)} | ${pc(p.opens, p.firstIn)} | ${pc(p.limps, p.firstIn)} | ${b.map((x) => pc(x, sz.length)).join(' / ')} | ${pc(p.foldVsRaise, p.facingRaise)} / ${pc(p.callVsRaise, p.facingRaise)} / ${pc(p.threeBet, p.facingRaise)} | ${pc(p.cbet, p.cbetOpp)} | ${pc(p.xr, p.xrOpp)} | ${ag('flop')} / ${ag('turn')} / ${ag('river')} | ${pc(p.foldToBet, p.facingBet)} | ${pc(p.wtsd, p.sawFlop)} | ${pc(p.wonSd, p.wtsd)} | ${pc(p.riverBets.filter((x) => x >= 0.8).length, p.riverBets.length)} / ${pc(p.riverBets.filter((x) => x < 0.4).length, p.riverBets.length)} (n=${p.riverBets.length}) | ${mean(p.potsSeen).toFixed(1)} |`);
  }
  return out;
}

// ---------- changed-deal analysis ----------

interface Changed {
  i: number; handId: string; delta: number; ctrlNet: number; baseNet: number;
  pos: string; cls: string; pct: number; raiser: string; costBB: number; behind: number;
  outcome: string; flop: boolean; equity: number | null; allinEV: number | null;
  payers: Record<string, number>; trace: string;
}

function outcomeOf(h: HandState, heroSeat: number, net: number): string {
  const heroFold = h.events.find((e) => e.seat === heroSeat && e.kind === 'fold');
  if (heroFold) return `Hero folds ${heroFold.street}`;
  if (h.wentToShowdown) return net > 0 ? 'showdown won' : net < 0 ? 'showdown lost' : 'showdown split';
  const last = h.events.filter((e) => !e.kind.startsWith('post')).slice(-1)[0];
  return `others fold (${last.street})`;
}

function trace(r: HandResult, heroSeat: number): string {
  const h = r.h;
  const name = (s: number) => (s === heroSeat ? 'HERO' : family(h.seats.find((x) => x.seat === s)!.playerId));
  const parts: string[] = [];
  let st = '';
  for (const e of h.events.filter((x) => !x.kind.startsWith('post'))) {
    if (e.street !== st) { st = e.street; parts.push(`[${st}${st === 'preflop' ? '' : ' ' + cardsStr(h.board.slice(0, st === 'flop' ? 3 : st === 'turn' ? 4 : 5))}]`); }
    const pos = h.seats.find((x) => x.seat === e.seat)!.pos!.label;
    parts.push(`${name(e.seat)}(${pos}) ${e.kind}${e.kind === 'bet' || e.kind === 'raise' ? ' ' + (e.to / BB).toFixed(1) : e.kind === 'call' ? ' ' + (e.amount / BB).toFixed(1) : ''}`);
  }
  const shown = h.wentToShowdown ? ' | shows ' + h.seats.filter((s) => s.dealtIn && !s.folded).map((s) => `${name(s.seat)} ${cardsStr(r.holes.get(s.seat)!)}`).join(', ') : '';
  return `${parts.join(' ')}${shown}`;
}

function analyseChanged(i: number, rc: HandResult, rb: HandResult, heroSeat: number): Changed {
  const h = rc.h;
  const heroCall = h.events.find((e) => e.seat === heroSeat && e.street === 'preflop' && e.kind === 'call')!;
  const before = h.events.filter((e) => e.seq < heroCall.seq && e.kind === 'raise');
  const raiserSeat = before.slice(-1)[0]?.seat;
  const hole = rc.holes.get(heroSeat)!;
  const ctrlNet = (rc.nets.get(heroSeat) ?? 0) / BB, baseNet = (rb.nets.get(heroSeat) ?? 0) / BB;
  let equity: number | null = null, allinEV: number | null = null;
  const flop = h.board.length >= 3 && !h.events.some((e) => e.seat === heroSeat && e.street === 'preflop' && e.kind === 'fold');
  if (flop) {
    const live = h.seats.filter((s) => s.dealtIn && s.seat !== heroSeat && !h.events.some((e) => e.seat === s.seat && e.street === 'preflop' && e.kind === 'fold'));
    equity = flopEquityVsActual(hole, live.map((s) => rc.holes.get(s.seat)!), h.board.slice(0, 3));
    const preCommit = (seat: number) => h.events.filter((e) => e.seat === seat && e.street === 'preflop').reduce((t, e) => t + e.amount, 0);
    const potFlop = h.seats.reduce((t, s) => t + preCommit(s.seat), 0);
    allinEV = (equity * potFlop - preCommit(heroSeat)) / BB;
  }
  const payers: Record<string, number> = {};
  for (const s of h.seats) if (s.seat !== heroSeat) {
    const f = family(s.playerId);
    payers[f] = (payers[f] ?? 0) + ((rc.nets.get(s.seat) ?? 0) - (rb.nets.get(s.seat) ?? 0)) / BB;
  }
  return {
    i, handId: h.handId, delta: ctrlNet - baseNet, ctrlNet, baseNet,
    pos: h.seats.find((s) => s.seat === heroSeat)!.pos!.label, cls: handClass(hole[0], hole[1]), pct: classPercentile(handClass(hole[0], hole[1])),
    raiser: raiserSeat === undefined ? '?' : family(h.seats.find((s) => s.seat === raiserSeat)!.playerId),
    costBB: heroCall.amount / BB, behind: h.seats.find((s) => s.seat === heroSeat)!.pos!.behindPreflop,
    outcome: outcomeOf(h, heroSeat, ctrlNet), flop, equity, allinEV, payers, trace: trace(rc, heroSeat),
  };
}

function group<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); let a = m.get(k); if (!a) { a = []; m.set(k, a); } a.push(x); }
  return m;
}
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const f1 = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;

async function main(): Promise<void> {
  const cellId = arg('cell', 'b-six-punish-100');
  const [baseE, ctrlE] = arg('engines', 'v2,neg-call-any').split(',') as EngineId[];
  const deals = Number(arg('deals', '2000')), seedBase = Number(arg('seed-base', '36000')), samples = Number(arg('samples', '150'));
  const nTraces = Number(arg('traces', '8'));
  const all = [...cells(), ...cells31c(), ...cells32b()];
  const cell = all.find((c) => c.id === cellId);
  if (!cell) throw new Error(`unknown cell ${cellId}`);
  const seed = seedBase + all.indexOf(cell);
  const t0 = Date.now();

  const baseHands: HandResult[] = [], ctrlHands: HandResult[] = [];
  let heroSeat = 0;
  const changed = new Set<string>();
  const base = await runCell(cell, baseE, deals, seed, samples, { onHand: (r, s) => { baseHands.push(r); heroSeat = s; } });
  console.error(`${baseE}: ${base.result.bb100.toFixed(1)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  const ctrl = await runCell(cell, ctrlE, deals, seed, samples, { onHand: (r) => ctrlHands.push(r), onChange: (id) => changed.add(id) });
  console.error(`${ctrlE}: ${ctrl.result.bb100.toFixed(1)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  const profBase = new Map<string, Prof>(), profCtrl = new Map<string, Prof>();
  for (const r of baseHands) profileHand(r, profBase);
  for (const r of ctrlHands) profileHand(r, profCtrl);

  const d = pairedDiff(ctrl.perDeal, base.perDeal);
  const chIdx = ctrlHands.map((r, i) => (changed.has(r.h.handId) ? i : -1)).filter((i) => i >= 0);
  const chSet = new Set(chIdx);
  const ch: Changed[] = chIdx.map((i) => analyseChanged(i, ctrlHands[i], baseHands[i], ctrlHands[i].h.seats.find((s) => s.playerId === 'hero')!.seat));
  const unchangedDelta = sum(ctrl.perDeal.map((x, i) => (chSet.has(i) ? 0 : x - base.perDeal[i])));
  const identicalUnchanged = ctrl.perDeal.filter((x, i) => !chSet.has(i) && x === base.perDeal[i]).length;

  const lines: string[] = [];
  lines.push(`## ${cellId}: ${ctrlE} − ${baseE}`, '');
  lines.push(`Seed ${seed} (development), ${deals} deals, ${samples} postflop samples; wall ${((Date.now() - t0) / 60000).toFixed(1)} min. Field: ${cell.field.join(', ')}; ${cell.stackBB}bb; sizes ${cell.sizes}.`, '');
  lines.push(`- ${baseE} ${f1(base.result.bb100)} ± ${base.result.ci95.toFixed(1)} bb/100; ${ctrlE} ${f1(ctrl.result.bb100)} ± ${ctrl.result.ci95.toFixed(1)}; paired difference **${f1(d.bb100)} ± ${d.ci95.toFixed(1)}** (hashes ${base.hash}, ${ctrl.hash}).`);
  lines.push(`- Deals where the control changed a preflop decision: ${chIdx.length} (${pc(chIdx.length, deals)}). Sum of the per-deal difference over them: ${f1(sum(ch.map((c) => c.delta)))} bb (${f1(100 * sum(ch.map((c) => c.delta)) / deals)} bb/100 of the total); over the other deals: ${f1(unchangedDelta)} bb (${identicalUnchanged} of ${deals - chIdx.length} identical to the bb).`);
  const flopCh = ch.filter((c) => c.flop);
  if (flopCh.length) {
    const ev = sum(flopCh.map((c) => c.allinEV!)), act = sum(flopCh.map((c) => c.ctrlNet));
    lines.push(`- Changed deals that reached the flop with Hero: ${flopCh.length}. Hero's mean equity on the flop against the actual live hands: ${(100 * mean(flopCh.map((c) => c.equity!))).toFixed(1)}%. All-in expectation at the flop (equity × pot − own preflop chips): ${f1(ev)} bb; actual: ${f1(act)} bb; **won beyond equity: ${f1(act - ev)} bb** (${f1((act - ev) / flopCh.length)} bb per hand).`);
  }
  lines.push('');
  lines.push('By how the changed deal ended:', '', '| Outcome | Deals | Sum Δ (bb) | Mean Δ (bb) | Mean call (bb) |', '|---|---|---|---|---|');
  for (const [k, xs] of [...group(ch, (c) => c.outcome).entries()].sort((a, b) => b[1].length - a[1].length)) lines.push(`| ${k} | ${xs.length} | ${f1(sum(xs.map((c) => c.delta)))} | ${f1(mean(xs.map((c) => c.delta)))} | ${mean(xs.map((c) => c.costBB)).toFixed(2)} |`);
  lines.push('', 'By the family whose raise was called:', '', '| Raiser | Deals | Sum Δ (bb) | Mean Δ (bb) | Mean call (bb) | Saw flop | Won beyond flop equity (bb) |', '|---|---|---|---|---|---|---|');
  for (const [k, xs] of [...group(ch, (c) => c.raiser).entries()].sort((a, b) => b[1].length - a[1].length)) {
    const fl = xs.filter((c) => c.flop);
    lines.push(`| ${k} | ${xs.length} | ${f1(sum(xs.map((c) => c.delta)))} | ${f1(mean(xs.map((c) => c.delta)))} | ${mean(xs.map((c) => c.costBB)).toFixed(2)} | ${fl.length} | ${f1(sum(fl.map((c) => c.ctrlNet - c.allinEV!)))} |`);
  }
  lines.push('', 'By Hero\'s hand (standard ranking percentile):', '', '| Hand | Deals | Sum Δ (bb) | Mean Δ (bb) |', '|---|---|---|---|');
  for (const [k, xs] of [...group(ch, (c) => (c.pct <= 0.3 ? 'top 30%' : c.pct <= 0.6 ? '30-60%' : 'bottom 40%')).entries()]) lines.push(`| ${k} | ${xs.length} | ${f1(sum(xs.map((c) => c.delta)))} | ${f1(mean(xs.map((c) => c.delta)))} |`);
  const payers: Record<string, number> = {};
  for (const c of ch) for (const [k, v] of Object.entries(c.payers)) payers[k] = (payers[k] ?? 0) + v;
  lines.push('', `Who paid (sum over changed deals of each family's net change, control − baseline; negative = paid Hero): ${Object.entries(payers).map(([k, v]) => `${k} ${f1(v)} bb`).join('; ')}.`, '');

  lines.push('### Action profiles (baseline run)', '', ...profileTable(profBase), '');
  lines.push(`### Action profiles (${ctrlE} run)`, '', ...profileTable(profCtrl), '');

  // Traces: the largest wins, the largest losses, and a few from the middle of the positive side.
  const sorted = [...ch].sort((a, b) => b.delta - a.delta);
  const pos = sorted.filter((c) => c.delta > 0);
  const pick = [...sorted.slice(0, Math.ceil(nTraces / 3)), ...pos.slice(Math.floor(pos.length / 2), Math.floor(pos.length / 2) + Math.ceil(nTraces / 3)), ...sorted.slice(-Math.floor(nTraces / 3))];
  lines.push('### Traces of changed deals', '');
  for (const c of pick) lines.push(`- **${c.handId}** Hero ${c.cls} (${c.pos}), calls ${c.costBB.toFixed(1)}bb vs ${c.raiser}; Δ ${f1(c.delta)} bb${c.equity !== null ? `; flop equity vs actual ${(100 * c.equity).toFixed(0)}%, all-in EV ${f1(c.allinEV!)} bb, actual ${f1(c.ctrlNet)} bb` : ''}. ${c.trace}`);
  lines.push('');

  const out = arg('out', '');
  if (out) fs.appendFileSync(out, lines.join('\n') + '\n');
  const json = arg('json', '');
  if (json) fs.writeFileSync(json, JSON.stringify({ cellId, seed, deals, base: base.result, ctrl: ctrl.result, diff: d, changed: ch.map(({ trace: _t, ...rest }) => rest) }));
  console.log(lines.join('\n'));
}

if (process.argv[1] && /evaluator-diag\.ts$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
