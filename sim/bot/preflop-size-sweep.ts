// ============================================================
// Phase 3.2A diagnostic: how the production preflop engine answers the SAME holding when one variable of the
// spot changes (the opening size, Hero's seat, the stack depth, the number of callers, the table size).
// Read-only: it builds synthetic hands with the rules engine, asks the shipped engine (version 2, no
// corrections, registration precedence, no opponent history) for its decision and prints what it used.
//
//   npx tsx sim/bot/preflop-size-sweep.ts                 (every built-in sweep, markdown tables)
//   npx tsx sim/bot/preflop-size-sweep.ts --sweep q8o     (one sweep: q8o, q4o, 65s, 33, pos, depth, callers, table, sizes-all)
//   npx tsx sim/bot/preflop-size-sweep.ts --json out.json
//   npx tsx sim/bot/preflop-size-sweep.ts --candidate      (Phase 3.2B: the same sweeps with the `contextual` candidate on)
//
// A spot is described by: players dealt in, Hero's hand and seat label, the opener's label and size (bb), the labels
// of players who call the open before Hero, and one stack depth (bb) for everyone. Everyone else folds in turn.
// ============================================================

import * as fs from 'fs';
import { BotAgent } from '../../src/bot/agent';
import type { PreflopCorrections } from '../../src/bot/strategy/preflop';
import { CardId, handClass, parseCardStrict } from '../../src/bot/cards';
import { rangeFraction } from '../../src/bot/ranges/range';
import type { VillainModel } from '../../src/bot/strategy/villains';
import { applyAction, createHand, HandState, legalActions, potTotal } from '../../src/bot/table/engine';

export interface SweepSpot {
  players: number;
  hero: string;          // e.g. "Qs8c"
  heroPos: string;       // position label, e.g. "BB"
  openerPos: string;
  openBB: number;
  callers: string[];     // labels of players who call the open before Hero acts
  stackBB: number;
  /** Optional: opener's stack (bb) if different from everyone else's. */
  openerStackBB?: number;
}

export interface SweepRow {
  spot: SweepSpot;
  label: string;
  freqs: { fold: number; call: number; raise: number; allin: number };
  source: string;
  situation: string;
  rule: string;
  sizeNote: boolean;
  openerRangePct: number | null;
  callerRangesPct: number[];
  toCallBB: number;
  potBB: number;
  needed: number;
  raiseToBB: number | null;
  /** Phase 3.2B candidate: the contextual rule's reason code (absent for the shipped engine). */
  code?: string;
}

const BB = 2;
const card = (s: string): CardId => { const c = parseCardStrict(s); if (c === null) throw new Error(`bad card ${s}`); return c; };

/** Build the spot and play the scripted actions up to Hero's decision. */
export function buildSpot(sp: SweepSpot): { h: HandState; heroSeat: number } {
  const seats = Array.from({ length: sp.players }, (_, i) => ({ seat: i + 1, playerId: `p${i + 1}`, name: `P${i + 1}`, stack: sp.stackBB * BB }));
  // Button on the last seat: seat 1 = SB, seat 2 = BB (with more than two players).
  const h0 = createHand({ handId: 'sweep', tableSeats: 10, seats, buttonSeat: sp.players, smallBlind: BB / 2, bigBlind: BB });
  const bySeatLabel = new Map(h0.seats.map((s) => [s.pos!.label as string, s.seat]));
  const opener = bySeatLabel.get(sp.openerPos), heroSeat = bySeatLabel.get(sp.heroPos);
  if (opener === undefined || heroSeat === undefined) throw new Error(`labels ${sp.openerPos}/${sp.heroPos} not at a ${sp.players}-handed table (${[...bySeatLabel.keys()].join(',')})`);
  if (sp.openerStackBB !== undefined) { const s = h0.seats.find((x) => x.seat === opener)!; s.stack = s.startStack = sp.openerStackBB * BB; }
  const h = createHand({ handId: 'sweep', tableSeats: 10, seats: h0.seats.map((s) => ({ seat: s.seat, playerId: s.playerId, name: s.name, stack: s.startStack })), buttonSeat: sp.players, smallBlind: BB / 2, bigBlind: BB });
  const callers = new Set(sp.callers.map((l) => { const s = bySeatLabel.get(l); if (s === undefined) throw new Error(`no ${l}`); return s; }));
  let opened = false;
  for (let guard = 0; guard < 40 && h.toAct !== heroSeat; guard++) {
    const s = h.toAct!;
    if (s === opener && !opened) { applyAction(h, { seat: s, kind: 'raise', to: Math.round(sp.openBB * BB) }); opened = true; }
    else if (callers.has(s) && opened) applyAction(h, { seat: s, kind: 'call' });
    else applyAction(h, { seat: s, kind: 'fold' });
  }
  if (h.toAct !== heroSeat || !opened) throw new Error('the script did not reach Hero after the open');
  return { h, heroSeat };
}

export function sweepRow(sp: SweepSpot, corrections: PreflopCorrections = {}): SweepRow {
  const { h, heroSeat } = buildSpot(sp);
  const cards: [CardId, CardId] = [card(sp.hero.slice(0, 2)), card(sp.hero.slice(2, 4))];
  const agent = new BotAgent({ seed: 7, preflopCorrections: corrections });
  const d = agent.decideSync(h, heroSeat, cards, 2000);
  const prep = (agent as unknown as { prepare(h: HandState, s: number, c: [CardId, CardId]): { villains: VillainModel[] } }).prepare(h, heroSeat, cards);
  const la = legalActions(h, heroSeat)!;
  const f = { fold: 0, call: 0, raise: 0, allin: 0 };
  for (const c of d.candidates) {
    if (c.action === 'fold') f.fold += c.freq;
    else if (c.action === 'call' || c.action === 'check') f.call += c.freq;
    else if (c.label.startsWith('all-in')) f.allin += c.freq;
    else f.raise += c.freq;
  }
  const opener = prep.villains.find((v) => v.line === 'open' || v.line === 'iso' || v.line === 'jam');
  const callers = prep.villains.filter((v) => v.line === 'call-open' || v.line === 'bb-defend');
  const rule = d.basis.find((b) => /^(heuristic|precomputed-chart|computed|solver)/.test(b) && !/^heuristic: opponent/.test(b)) ?? '';
  const raise = d.candidates.find((c) => c.action === 'raise' && !c.label.startsWith('all-in'));
  return {
    spot: sp, label: d.label, freqs: f, source: d.preflop?.source ?? '?', situation: d.preflop?.situation ?? '?',
    rule: rule.replace(/\(source not verified\)/, '(unverified)'), sizeNote: /made for a [\d.]+bb open/.test(d.basis.join(' ')),
    openerRangePct: opener ? 100 * rangeFraction(opener.range) : null, callerRangesPct: callers.map((v) => 100 * rangeFraction(v.range)),
    toCallBB: la.callAmount / BB, potBB: potTotal(h) / BB, needed: la.callAmount / (potTotal(h) + la.callAmount),
    raiseToBB: raise?.to !== undefined ? raise.to / BB : null,
    ...(d.preflop?.rule ? { code: d.preflop.rule } : {}),
  };
}

const pc = (x: number) => `${(100 * x).toFixed(0)}`;
export function mdTable(title: string, rows: SweepRow[], vary: (r: SweepRow) => string): string {
  const out = [`#### ${title}`, '', '| Varied | Situation | To call (bb) | Pot (bb) | Needs | Opener range (model) | Callers (model) | Fold / Call / Raise / All-in % | Raise to (bb) | Source | Size note | Rule |', '|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    out.push(`| ${vary(r)} | ${r.situation} | ${r.toCallBB.toFixed(1)} | ${r.potBB.toFixed(1)} | ${(100 * r.needed).toFixed(1)}% | ${r.openerRangePct?.toFixed(1) ?? '–'}% | ${r.callerRangesPct.map((x) => x.toFixed(1) + '%').join(', ') || '–'} | ${pc(r.freqs.fold)} / ${pc(r.freqs.call)} / ${pc(r.freqs.raise)} / ${pc(r.freqs.allin)} | ${r.raiseToBB ?? '–'} | ${r.source} | ${r.sizeNote ? 'yes' : ''} | ${r.code ? `[${r.code}] ` : ''}${r.rule.slice(0, 150).replace(/\|/g, '/')} |`);
  }
  return out.join('\n') + '\n';
}

const SIZES = [2, 2.5, 3, 5, 9, 10];
/** The four recorded spots of 2026-11-29 (anonymised and simplified: same table size, seats, stacks and callers). */
export const BASE: Record<string, SweepSpot> = {
  q8o: { players: 4, hero: 'Qs8c', heroPos: 'BB', openerPos: 'CO', openBB: 10, callers: ['SB'], stackBB: 65.5 },
  q4o: { players: 4, hero: 'Qh4d', heroPos: 'BB', openerPos: 'CO', openBB: 9, callers: ['SB'], stackBB: 85 },
  '65s': { players: 5, hero: '6s5s', heroPos: 'BTN', openerPos: 'CO', openBB: 5, callers: [], stackBB: 91 },
  '33': { players: 5, hero: '3c3s', heroPos: 'SB', openerPos: 'HJ', openBB: 3, callers: ['CO'], stackBB: 101.5 },
};

export function sweeps(which: string | null, corrections: PreflopCorrections = {}): { title: string; rows: SweepRow[]; vary: (r: SweepRow) => string }[] {
  const out: { title: string; rows: SweepRow[]; vary: (r: SweepRow) => string }[] = [];
  const add = (key: string, title: string, spots: SweepSpot[], vary: (r: SweepRow) => string) => { if (!which || which === key) out.push({ title, rows: spots.map((sp) => sweepRow(sp, corrections)), vary }); };
  for (const [k, b] of Object.entries(BASE)) {
    add(k, `${handClass(card(b.hero.slice(0, 2)), card(b.hero.slice(2, 4)))} ${b.heroPos} vs ${b.openerPos} open${b.callers.length ? ` + ${b.callers.join(', ')} call` : ''}, ${b.players} dealt in, ${b.stackBB}bb: open size`, SIZES.map((s) => ({ ...b, openBB: s })), (r) => `open ${r.spot.openBB}bb`);
  }
  // Hero's seat (9-handed, Q8o and 33 and 65s against an open from the seat before, 3bb, 100bb, one caller for the blinds).
  const nine = ['UTG', 'UTG+1', 'MP', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  for (const hand of ['Qs8c', '6s5s', '3c3s']) add('pos', `${hand} at a 9-handed table, 100bb, UTG opens to 3bb, Hero in each later seat (nobody calls)`,
    nine.slice(1).map((p) => ({ players: 9, hero: hand, heroPos: p, openerPos: 'UTG', openBB: 3, callers: [], stackBB: 100 })), (r) => `${r.spot.hero} ${r.spot.heroPos}`);
  // Stack depth.
  for (const b of Object.values(BASE)) add('depth', `${b.hero} ${b.heroPos} vs ${b.openerPos} (as recorded, open ${b.openBB}bb): stack depth`,
    [20, 30, 40, 60, 100, 150, 200].map((d) => ({ ...b, stackBB: d })), (r) => `${r.spot.stackBB}bb`);
  // Number of callers (8-handed, BB vs CO 3bb open).
  const callerSets = [[], ['BTN'], ['BTN', 'SB'], ['HJ', 'BTN', 'SB']];
  for (const hand of ['Qs8c', 'Qh4d', '6s5s', '3c3s']) add('callers', `${hand} BB vs CO 3bb open at 8 dealt in, 100bb: callers before Hero`,
    callerSets.map((c) => ({ players: 8, hero: hand, heroPos: 'BB', openerPos: c.includes('HJ') ? 'MP' : 'CO', openBB: 3, callers: c, stackBB: 100 })), (r) => `${r.spot.callers.length} (${r.spot.openerPos} open)`);
  // Table size (BB vs a 3bb CO open, one SB caller).
  for (const hand of ['Qs8c', 'Qh4d']) add('table', `${hand} BB vs CO 3bb open + SB call, 100bb: players dealt in`,
    [4, 6, 8, 9, 10].map((n) => ({ players: n, hero: hand, heroPos: 'BB', openerPos: 'CO', openBB: 3, callers: ['SB'], stackBB: 100 })), (r) => `${r.spot.players} dealt in`);
  // BB vs a heads-up open (no caller) at each size, to separate the chart branch from the heuristic branch.
  for (const hand of ['Qs8c', 'Qh4d']) add('sizes-all', `${hand} BB vs CO open, NO caller, 4 dealt in, 100bb: open size (chart branch)`,
    SIZES.map((s) => ({ players: 4, hero: hand, heroPos: 'BB', openerPos: 'CO', openBB: s, callers: [], stackBB: 100 })), (r) => `open ${r.spot.openBB}bb`);
  add('sizes-all', '3c3s SB vs HJ open, NO caller, 5 dealt in, 100bb: open size (chart branch)',
    SIZES.map((s) => ({ players: 5, hero: '3c3s', heroPos: 'SB', openerPos: 'HJ', openBB: s, callers: [], stackBB: 100 })), (r) => `open ${r.spot.openBB}bb`);
  return out;
}

function main() {
  const i = process.argv.indexOf('--sweep');
  const which = i >= 0 ? process.argv[i + 1] : null;
  const res = sweeps(which, process.argv.includes('--candidate') ? { contextual: true } : {});
  for (const s of res) console.log(mdTable(s.title, s.rows, s.vary));
  const j = process.argv.indexOf('--json');
  if (j >= 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify(res.map((s) => ({ title: s.title, rows: s.rows })), null, 1));
}

if (process.argv[1] && /preflop-size-sweep\.ts$/.test(process.argv[1])) main();
