// ============================================================
// Phase 3.3A: deterministic preflop audit (MEASUREMENT ONLY; nothing here changes a strategy and src/ never imports it).
//
//   npx tsx sim/bot/a33-preflop-audit.ts coverage  --out cov.json   every scripted decision state (2/6/9/10-handed,
//                                                                     15-200bb, 8 situations): which source decides
//   npx tsx sim/bot/a33-preflop-audit.ts frequency --hands N --out f.json   v2 self-play at 6 and 9 handed, 100bb:
//                                                                     share of Hero's preflop decisions by source
//   npx tsx sim/bot/a33-preflop-audit.ts sensitivity --out s.json  169-class range widths as open size, stack depth,
//                                                                     callers and Hero's earlier action change (v2 and
//                                                                     the contextual candidate)
//
// Every decision is the agent's own deterministic decideSync (fixed seed); widths are combo-weighted (1,326 combos),
// read from the decision's action frequencies, not from sampled actions.
// ============================================================

import * as fs from 'fs';
import { CardId, handClass, parseCards } from '../../src/bot/cards';
import { BotAgent } from '../../src/bot/agent';
import { CLASS_ORDER } from '../../src/bot/ranges/range';
import { applyAction, createHand, HandState, legalActions, validateAction } from '../../src/bot/table/engine';
import { botPolicy } from '../../src/bot/sim/policies';
import { Policy, playSession } from '../../src/bot/sim/table';

const BB = 100;
const opt = (f: string, d = '') => { const i = process.argv.indexOf(`--${f}`); return i >= 0 ? process.argv[i + 1] : d; };

/** v2 = shipped; ctx = the frozen 3.2B candidate; p1-p4 = one Phase 3.3B flag each; all = the four 3.3B flags together. */
export type Engine = 'v2' | 'ctx' | 'p1' | 'p2' | 'p3' | 'p4' | 'all';
export const ENGINE_FLAGS: Record<Engine, Record<string, boolean>> = {
  v2: {}, ctx: { contextual: true }, p1: { multiwayBound: true }, p2: { sizeGraded: true }, p3: { mediumStackJam: true }, p4: { smoothScale: true },
  all: { multiwayBound: true, sizeGraded: true, mediumStackJam: true, smoothScale: true },
};
const agents = Object.fromEntries(Object.entries(ENGINE_FLAGS).map(([k, f]) => [k, new BotAgent({ engine: 'v2', seed: 7, preflopCorrections: f })])) as Record<Engine, BotAgent>;
/** Agent for an engine with opponent profiles (for smoothScale, which only matters when reads scale ranges). */
export function agentWith(e: Engine): BotAgent { return new BotAgent({ engine: 'v2', seed: 7, preflopCorrections: ENGINE_FLAGS[e] }); }

/** A concrete holding for a class (no board, so suits only need to make the class). */
export function cardsOf(cls: string): [CardId, CardId] {
  const s = cls.length === 2 ? `${cls[0]}s ${cls[1]}h` : cls[2] === 's' ? `${cls[0]}s ${cls[1]}s` : `${cls[0]}s ${cls[1]}h`;
  const c = parseCards(s);
  return [c[0], c[1]];
}

export type Step = [label: string, kind: 'fold' | 'call' | 'raise', toBB?: number];

/**
 * Build the state where `hero` is to act after `script` (labels in action order; every seat not scripted folds, or
 * checks when it can). Returns null when the script cannot be played (wrong order, illegal size).
 */
export function state(n: number, stackBB: number, script: Step[], hero: string, id = 'a33'): HandState | null {
  const h = createHand({ handId: id, tableSeats: Math.max(n, 2), buttonSeat: 0, smallBlind: BB / 2, bigBlind: BB, seats: Array.from({ length: n }, (_, i) => ({ seat: i, playerId: i === 0 ? 'p0' : `p${i}`, stack: stackBB * BB })) });
  const label = (seat: number) => h.seats.find((s) => s.seat === seat)!.pos!.label;
  let i = 0;
  for (let guard = 0; guard < 80; guard++) {
    const seat = h.toAct;
    if (seat === null) return null;
    const la = legalActions(h)!;
    const lab = label(seat);
    if (i < script.length && script[i][0] === lab) {
      const [, kind, toBB] = script[i++];
      if (kind === 'raise') {
        const to = Math.min(la.maxRaiseTo, Math.round((toBB ?? 2.5) * BB));
        if (!la.canRaise || to < la.minRaiseTo - 1e-9 && to < la.maxRaiseTo) return null;
        applyAction(h, { seat, kind: la.raiseKind, to });
      } else if (kind === 'call') applyAction(h, { seat, kind: la.canCheck ? 'check' : 'call' });
      else applyAction(h, { seat, kind: la.canCheck ? 'check' : 'fold' });
      continue;
    }
    if (lab === hero && i === script.length) return h;
    if (lab === hero) return null;
    applyAction(h, { seat, kind: la.canCheck ? 'check' : 'fold' });
  }
  return null;
}

const labels = (n: number): string[] => {
  const h = createHand({ handId: 'l', tableSeats: Math.max(n, 2), buttonSeat: 0, smallBlind: 50, bigBlind: 100, seats: Array.from({ length: n }, (_, i) => ({ seat: i, playerId: `p${i}`, stack: 10000 })) });
  return h.seats.slice().sort((a, b) => a.pos!.preflopOrder - b.pos!.preflopOrder).map((s) => s.pos!.label);
};

export interface Mix { fold: number; call: number; raise: number; allin: number }
export function decide(e: Engine, h: HandState, cls: string, agent: BotAgent = agents[e]): { mix: Mix; source: string; situation: string; basis: string[]; rule?: string; to: number | null; legal: boolean } {
  const seat = h.toAct!;
  const d = agent.decideSync(h, seat, cardsOf(cls), 150);
  const mix: Mix = { fold: 0, call: 0, raise: 0, allin: 0 };
  const max = legalActions(h)!.maxRaiseTo;
  for (const c of d.candidates) {
    if (c.action === 'fold') mix.fold += c.freq;
    else if (c.action === 'call' || c.action === 'check') mix.call += c.freq;
    else if ((c.to ?? 0) >= max) mix.allin += c.freq; else mix.raise += c.freq;
  }
  const legal = d.candidates.every((c) => c.freq <= 1e-12 || !validateAction(h, { seat, kind: c.action, to: c.to }));
  const r = d.candidates.filter((c) => (c.action === 'raise' || c.action === 'bet') && c.freq > 1e-12 && (c.to ?? 0) < max);
  return { mix, source: d.preflop?.source ?? '?', situation: d.preflop?.situation ?? '?', basis: d.basis, rule: d.preflop?.rule, to: r.length ? r[0].to ?? null : null, legal };
}

const combos = (cls: string) => (cls.length === 2 ? 6 : cls[2] === 's' ? 4 : 12);
export interface Width { cont: number; call: number; raise: number; allin: number; perClass: Record<string, Mix> }
/** Combo-weighted width over all 169 classes, optionally restricted (weighted) to an entering range. */
export function width(e: Engine, h: HandState, within?: Record<string, number>): Width {
  let tot = 0, cont = 0, call = 0, raise = 0, allin = 0;
  const perClass: Record<string, Mix> = {};
  for (const c of CLASS_ORDER) {
    const w = combos(c.name) * (within ? within[c.name] ?? 0 : 1);
    if (w <= 0) continue;
    const m = decide(e, h, c.name).mix;
    perClass[c.name] = m;
    tot += w; cont += w * (1 - m.fold); call += w * m.call; raise += w * m.raise; allin += w * m.allin;
  }
  const p = (x: number) => (tot ? x / tot : NaN);
  return { cont: p(cont), call: p(call), raise: p(raise), allin: p(allin), perClass };
}
/** The range of hands that take a given action (class -> frequency). */
const rangeOf = (w: Width, a: keyof Mix) => Object.fromEntries(Object.entries(w.perClass).map(([k, m]) => [k, m[a]]).filter(([, f]) => (f as number) > 1e-9));

// ---------- coverage ----------

interface CovRow { n: number; stack: number; situation: string; spot: string; source: string; ctxSource: string; ctxRule?: string; approx: string[] }

function coverage(): CovRow[] {
  const rows: CovRow[] = [];
  for (const n of [2, 6, 9, 10]) for (const stack of [15, 25, 40, 60, 100, 200]) {
    const L = labels(n);
    const nb = L.length - 1;                                     // BB index
    const add = (situation: string, script: Step[], hero: string) => {
      const h = state(n, stack, script, hero, `${n}-${stack}-${situation}-${hero}-${script.map((s) => s.join('')).join('.')}`);
      if (!h) return;
      const a = decide('v2', h, 'JTs'), b = decide('ctx', h, 'JTs');
      const approx = a.basis.filter((x) => x.includes('APPROXIMATION')).map((x) => x.split('APPROXIMATION: ')[1] ?? x).slice(0, 2);
      rows.push({ n, stack, situation: a.situation, spot: `${situation}: ${script.map((s) => `${s[0]} ${s[1]}${s[2] ? ` ${s[2]}` : ''}`).join(', ')} -> ${hero}`, source: a.source, ctxSource: b.source, ctxRule: b.rule, approx });
    };
    for (let i = 0; i < nb; i++) add('unopened', [], L[i]);
    for (let j = 1; j <= nb; j++) add('limp', [[L[0], 'call']], L[j]);
    const open = (i: number) => (L[i] === 'SB' ? 3 : 2.5);
    for (let i = 0; i < nb; i++) for (let j = i + 1; j <= nb; j++) add('open', [[L[i], 'raise', open(i)]], L[j]);
    for (let i = 0; i < nb - 1; i++) for (let j = i + 2; j <= nb; j++) add('open+caller', [[L[i], 'raise', open(i)], [L[i + 1], 'call']], L[j]);
    const tb = (j: number, o: number) => (L[j] === 'SB' || L[j] === 'BB' ? 4 : 3) * o;
    for (let i = 0; i < nb; i++) for (let j = i + 1; j <= nb; j++) add('3bet', [[L[i], 'raise', open(i)], [L[j], 'raise', tb(j, open(i))]], L[i]);
    if (n > 2) for (let i = 0; i < nb - 1; i++) for (let k = i + 2; k <= nb; k++) add('flat-then-3bet', [[L[i], 'raise', open(i)], [L[i + 1], 'call'], [L[k], 'raise', 4 * open(i) + 2.5]], L[i + 1]);
    if (n > 2) for (let i = 0; i < nb - 1; i++) for (let k = i + 2; k <= nb; k++) add('cold-3bet', [[L[i], 'raise', open(i)], [L[i + 1], 'raise', 3 * open(i)]], L[k]);
    for (let i = 0; i < nb; i++) for (let j = i + 1; j <= nb; j++) add('4bet', [[L[i], 'raise', open(i)], [L[j], 'raise', tb(j, open(i))], [L[i], 'raise', 2.3 * tb(j, open(i))]], L[j]);
  }
  return rows;
}

// ---------- frequency (self-play weighting) ----------

async function frequency(hands: number) {
  const out: Record<string, Record<string, number>> = {};
  for (const n of [6, 9]) {
    const counts: Record<string, number> = {};
    const hero = botPolicy({ engine: 'v2', seed: 7, samples: 150, name: 'hero' });
    hero.keepDecisions = true;
    const players = [{ playerId: 'hero', policy: hero as Policy }, ...Array.from({ length: n - 1 }, (_, i) => ({ playerId: `v${i}`, policy: botPolicy({ engine: 'v2', seed: 500 + i, samples: 150, name: 'bot-v2' }) as Policy }))];
    await playSession({ players, hands, seed: 45101 + n, smallBlind: 50, bigBlind: 100, startStack: 10000, mode: 'cash' });
    for (const d of hero.decisions) if (d.preflop) { const k = `${d.preflop.situation}|${d.preflop.source}`; counts[k] = (counts[k] ?? 0) + 1; }
    out[`${n}-max`] = counts;
    console.error(n, 'done', hero.decisions.filter((d) => d.preflop).length, 'preflop decisions');
  }
  return out;
}

// ---------- sensitivity ----------

type W = { v2: Omit<Width, 'perClass'>; ctx: Omit<Width, 'perClass'> };
const strip = (w: Width) => ({ cont: w.cont, call: w.call, raise: w.raise, allin: w.allin });
function both(h: HandState | null, within?: { v2?: Record<string, number>; ctx?: Record<string, number> }): W | null {
  if (!h) return null;
  return { v2: strip(width('v2', h, within?.v2)), ctx: strip(width('ctx', h, within?.ctx)) };
}

function sensitivity() {
  const res: Record<string, unknown> = {};
  const sizes = [2, 2.5, 3, 4, 5, 6, 8, 10];
  // S1/S2: response vs open size (6-max, 100bb)
  res.bbVsBtnSize = sizes.map((s) => ({ size: s, ...both(state(6, 100, [['BTN', 'raise', s]], 'BB')) }));
  res.bbVsUtgSize = sizes.map((s) => ({ size: s, ...both(state(6, 100, [['UTG', 'raise', s]], 'BB')) }));
  res.btnVsCoSize = sizes.map((s) => ({ size: s, ...both(state(6, 100, [['CO', 'raise', s]], 'BTN')) }));
  // S3: callers (BB vs CO open, BTN caller; and SB caller)
  res.bbVsCoCallers = [2.5, 4, 6].map((s) => ({
    size: s,
    noCaller: both(state(6, 100, [['CO', 'raise', s]], 'BB')),
    btnCaller: both(state(6, 100, [['CO', 'raise', s], ['BTN', 'call']], 'BB')),
    twoCallers: both(state(6, 100, [['CO', 'raise', s], ['BTN', 'call'], ['SB', 'call']], 'BB')),
  }));
  res.nineBbVsUtgCallers = [3, 6].map((s) => ({
    size: s,
    noCaller: both(state(9, 100, [['UTG', 'raise', s]], 'BB')),
    oneCaller: both(state(9, 100, [['UTG', 'raise', s], ['HJ', 'call']], 'BB')),
  }));
  // S4: stack depth (BTN vs CO 2.5bb; BB vs BTN 2.5bb; UTG RFI; BTN RFI)
  const stacks = [20, 25, 30, 40, 60, 100, 200];
  res.btnVsCoStack = stacks.map((st) => ({ stack: st, ...both(state(6, st, [['CO', 'raise', 2.5]], 'BTN')) }));
  res.bbVsBtnStack = stacks.map((st) => ({ stack: st, ...both(state(6, st, [['BTN', 'raise', 2.5]], 'BB')) }));
  res.rfiStack = stacks.map((st) => ({ stack: st, utg: strip(width('v2', state(6, st, [], 'UTG')!)), btn: strip(width('v2', state(6, st, [], 'BTN')!)) }));
  // S5: RFI widths by seat, 6 / 9 / 10 handed at 100bb (unopened pots: contextual is identical by construction)
  res.rfi = Object.fromEntries([6, 9, 10].map((n) => [n, labels(n).slice(0, -1).map((l) => ({ seat: l, ...strip(width('v2', state(n, 100, [], l)!)) }))]));
  // S5b: vs-open coverage in 9-max: BTN vs each opener (chart from the nearest seat?), 100bb 3bb open
  res.nineBtnVsOpener = labels(9).slice(0, 6).map((l) => ({ opener: l, ...both(state(9, 100, [[l, 'raise', 3]], 'BTN')) }));
  // S6: Hero's earlier action. (a) 9-max: UTG opens 3bb, Hero HJ flats (band), CO squeezes to 13bb.
  const enter = state(9, 100, [['UTG', 'raise', 3]], 'HJ')!;
  const wE = { v2: width('v2', enter), ctx: width('ctx', enter) };
  const flatV2 = rangeOf(wE.v2, 'call'), flatCtx = rangeOf(wE.ctx, 'call');
  res.flatThenSqueeze9 = {
    entering: { v2: strip(wE.v2), ctx: strip(wE.ctx), flatClassesV2: Object.keys(flatV2).length, flatClassesCtx: Object.keys(flatCtx).length },
    squeezed: both(state(9, 100, [['UTG', 'raise', 3], ['HJ', 'call'], ['CO', 'raise', 13]], 'HJ'), { v2: flatV2, ctx: flatCtx }),
  };
  // (b) 6-max: Hero BTN opens 2.5bb, SB calls, BB squeezes to 13bb: continue within Hero's own opening range.
  const rfiBtn = state(6, 100, [], 'BTN')!;
  const openV2 = rangeOf(width('v2', rfiBtn), 'raise');
  res.openThenSqueeze6 = { openWidth: strip(width('v2', rfiBtn)), squeezed: both(state(6, 100, [['BTN', 'raise', 2.5], ['SB', 'call'], ['BB', 'raise', 13]], 'BTN'), { v2: openV2, ctx: openV2 }), headsUp3bet: both(state(6, 100, [['BTN', 'raise', 2.5], ['BB', 'raise', 10]], 'BTN'), { v2: openV2, ctx: openV2 }) };
  // (c) cross-pack chain: Hero BTN 3-bets a CO 2.5bb open (Greenline page 9) to 7.5bb, CO 4-bets to 18bb.
  const tbSpot = state(6, 100, [['CO', 'raise', 2.5]], 'BTN')!;
  const tbV2 = rangeOf(width('v2', tbSpot), 'raise');
  res.threeBetThen4bet = { threeBetWidth: strip(width('v2', tbSpot)), vs4bet: both(state(6, 100, [['CO', 'raise', 2.5], ['BTN', 'raise', 7.5], ['CO', 'raise', 18]], 'BTN'), { v2: tbV2, ctx: tbV2 }) };
  // (d) Hero limps SB (complete), BB raises to 4bb: continue within the SB limp range.
  const sbSpot = state(6, 100, [], 'SB')!;
  const sbLimp = rangeOf(width('v2', sbSpot), 'call');
  res.limpThenRaise = { sbLimpClasses: Object.keys(sbLimp).length, raised: Object.keys(sbLimp).length ? both(state(6, 100, [['SB', 'call'], ['BB', 'raise', 4]], 'SB'), { v2: sbLimp, ctx: sbLimp }) : null };
  // S7: named hands at good and bad prices
  const named = ['Q8o', 'Q4o', 'K5o', 'J7o', 'T6o', 'A4o', '65s', '76s', 'K7s', '22', '55', 'A5s', 'T9s'];
  const spots: Record<string, Step[]> = {
    'BB vs CO 2.5bb': [['CO', 'raise', 2.5]],
    'BB vs CO 4bb + BTN call': [['CO', 'raise', 4], ['BTN', 'call']],
    'BB vs CO 6bb + BTN call': [['CO', 'raise', 6], ['BTN', 'call']],
    'BB vs UTG 2bb + CO, BTN, SB call': [['UTG', 'raise', 2], ['CO', 'call'], ['BTN', 'call'], ['SB', 'call']],
    'BB vs BTN 8bb': [['BTN', 'raise', 8]],
  };
  res.named = Object.fromEntries(Object.entries(spots).map(([k, sc]) => {
    const h = state(6, 100, sc, 'BB')!;
    return [k, Object.fromEntries(named.map((c) => { const a = decide('v2', h, c), b = decide('ctx', h, c); return [c, { v2: a.mix, ctx: b.mix, ctxRule: b.rule }]; }))];
  }));
  return res;
}

async function main() {
  const [cmd] = process.argv.slice(2);
  const out = opt('out');
  const t0 = Date.now();
  let r: unknown;
  if (cmd === 'coverage') r = coverage();
  else if (cmd === 'frequency') r = await frequency(Number(opt('hands', '500')));
  else if (cmd === 'sensitivity') r = sensitivity();
  else { console.error('usage: coverage | frequency | sensitivity'); process.exit(2); }
  if (out) fs.writeFileSync(out, JSON.stringify(r, null, 1));
  console.error(`${cmd}: ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

if (process.argv[1] && /a33-preflop-audit\.ts$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });

void handClass;
