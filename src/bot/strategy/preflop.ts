// ============================================================
// Preflop strategy for 2-10 dealt-in players.
//
// SOURCES (each decision reports which one it used):
//   precomputed-chart  Heads-up table: src/core/ranges/preflop-charts.ts
//                      (hand-encoded HU ranges, ~100bb; an approximation of
//                      equilibrium, not a fresh solve).
//                      Ring: Greenline / Pekarstas 6-max chart packs
//                      (src/core/ranges/greenline-gto.ts, pekarstas-gto.ts),
//                      keyed by the position with the same number of players
//                      behind (LJ=UTG, HJ=MP, CO, BTN, SB, BB).
//                      Short stacks, one player behind: HU push/fold Nash
//                      (src/core/ranges/pushfold-nash.ts).
//   heuristic          Everything the charts do not cover (early seats at 7-10
//                      handed tables, limped pots, squeezes, cold 4-bets,
//                      multiway short-stack jams): percentile bands of the
//                      equity ordering in ranges/range.ts.
//   computed           Calling an all-in: Monte Carlo equity against the
//                      estimated ranges of every committed opponent, compared
//                      with the pot odds (chip EV; no ICM).
//   learned            Opponent tendencies scale the estimated ranges and gate
//                      a small number of explicit exploits.
// ============================================================

import { CardId, handClass, Rng } from '../cards';
import { charts as greenline, Cell } from '../../core/ranges/greenline-gto';
import { charts as pekarstas } from '../../core/ranges/pekarstas-gto';
import { preflopChartAction, PreflopScenario } from '../../core/ranges/preflop-charts';
import { isShove } from '../../core/ranges/pushfold-nash';
import { exploitNotes, PlayerProfile } from '../opponents/profile';
import { multiwayEquity } from '../equity/equity';
import { effectiveStack, HandState, legalActions, potTotal, seatOf } from '../table/engine';
import { jamFraction, JAM_BEHIND_MULT, openFraction } from '../ranges/preflop-model';
import { bandWeight, CLASS_BY_NAME, CLASS_ORDER, rangeFraction, toWeighted } from '../ranges/range';
import type { Mix as LibMix, SpotMatch, SpotQuery, StrategyLibrary } from './library/library';
import type { PreflopScenario as LibScenario } from './library/types';
import { Candidate, EquitySummary, PreflopCoverage, PreflopSource } from './types';
import { realizationFactor } from './postflop';
import { VillainModel } from './villains';
import { classifyPreflop, describePreflopContext } from './preflop-context';
import { enteringRange, priceGate, rankInRange } from './preflop-contextual';

/**
 * Phase 3.1 corrections, each OFF unless set (versions 1, 2 and 3 never set them; benchmarks and the v4 work do):
 *   consistentOpener  an opener seated earlier than any chart seat (more than 5 players behind, 7-10 handed) is NOT
 *                     answered with the nearest seat's chart (6-max UTG, a 15.5% opening range) while the opponent
 *                     model gives that opener its own, narrower range: the explicit percentile fallback is used,
 *                     computed from the same opener range the opponent model uses. Applies to every lookup keyed by
 *                     the raiser's seat (vs-open, vs-open-call, vs-3bet, vs-4bet, cold-4bet).
 *   chartSizes        Hero's raise sizes follow the sizes the chart source states (Greenline: open 3bb UTG / MP / SB,
 *                     2.5bb CO / BTN; isolate 4bb + 1bb per limper in position, 5bb + 1bb out of position; 3-bet
 *                     3.6x in position, 4x out of position) instead of the fixed 2.5bb / 3x used since 0.5.
 * Chart precedence by documented validity is chosen with the library itself (defaultLibrary('documented')).
 *
 * Phase 3.1c candidate, OFF unless set (no shipped engine sets it; benchmarks only):
 *   priceAware        In the two heuristic branches that never read the price (facing one raise without a chart, and
 *                     facing a 3-bet of Hero's raise without a chart), a hand the band folds is called instead when
 *                     its equity against the engine's OWN ranges for the players in the pot, discounted by the
 *                     existing flop realisation factor (postflop.ts realizationFactor, out of position and per extra
 *                     opponent), beats the incremental price by the margin of the computed all-in rule
 *                     (1.5% of the pot after the call + 2% per player still to act). Fold is 0, the call costs only
 *                     the increment and Hero's chips already in are sunk. Raises are never added; charts, computed
 *                     all-in calls and every other branch are untouched.
 */
/*
 * Phase 3.2B candidate, OFF unless set (benchmarks and tests only; the extension never sets it):
 *   contextual        Facing-raise decisions read the actual open size, price, effective stack and Hero's own entering
 *                     action (preflop-context.ts), and every continuation that is not taken straight from a chart used
 *                     within its assumptions must pass a price gate (preflop-contextual.ts priceGate). In detail:
 *                     - facing one raise: a chart is used as-is only for an open of up to 3.5bb (its assumption is
 *                       2.5bb); beyond that its 3-bets are kept only for value hands and its other continuing hands
 *                       are price-gated calls. With callers, the continue set is the heads-up chart's continue set
 *                       for the same seats (never wider), price-gated; with no chart, the band's calls are
 *                       price-gated (fold-only). After Hero limped, continuations are ranked within Hero's limp range.
 *                     - facing a 3-bet after Hero's raise, or a 3-bet after Hero flat-called: the chart is used as-is
 *                       only after a standard first-in open with no callers; otherwise value 4-bets are kept and
 *                       hands are call candidates when they rank in the top (1 - price) of Hero's own entering range,
 *                       then price-gated.
 *                     - 17-40bb: a raise the commitment rule would turn into an all-in is kept only for hands in the
 *                       opponent model's own re-jam band at that depth (or the value band); the rest is price-gated.
 *                     - opponent ranges: scaleRangeSmooth instead of the jumping scaleRange (agent.ts).
 *                     Charts used within their assumptions, all-in calls, short-stack, heads-up-table and unopened
 *                     branches are untouched.
 */
/*
 * Phase 3.3B corrections (reports/PHASE_3_3B_PREFLOP_IMPLEMENTATION.md), each OFF unless set; none sets another:
 *   multiwayBound   facing one raise WITH callers, no chart (the band): calls only for hand shapes that play multiway
 *                   (pairs, suited aces / broadways / connectors, other suited hands with a T+ card and a 5+ kicker only
 *                   at cheap prices when closing the action, offsuit broadways), each against a price ceiling that
 *                   depends on position, players still to act and callers, plus an implied-odds stack test for pairs and
 *                   suited connectors; offsuit broadways must also sit inside the opener's and callers' ranges. Value
 *                   squeezes (the band's raise share) are unchanged. No equity calculation.
 *   sizeGraded      facing one raise WITHOUT callers (chart or band) larger than the size the data assumes (the opener's
 *                   documented open size): value 3-bets kept; bluff 3-bets phased out linearly between 1x and 2x (their
 *                   share becomes a call candidate);
 *                   call candidates kept strongest-first for the fraction R = 1 - (p - p_ref) / (p_zero - p_ref) of the
 *                   candidate set (p = price to call), pairs kept while the stack is 15x the call; 3-bet multiple reduced
 *                   by 0.5 x log2(size / reference), never below 2.5. Never widens (smaller opens keep the chart).
 *   mediumStackJam  17-40bb: a raise the commitment rule would turn into an all-in stays an all-in only for the value /
 *                   re-jam band; from 25bb the rest of the raise share uses the largest non-committing raise (40% of the
 *                   stack) when that is a real raise; otherwise (and always below 25bb) it calls when the price is at most
 *                   30%, else folds (checks when free).
 *   smoothScale     opponent ranges: continuous tendency scaling and a positional fallback for early openers
 *                   (ranges/preflop-model.ts PreflopRangeOptions; wired in agent.ts).
 * Order inside decidePreflop: branch mix -> multiwayBound / sizeGraded (disjoint states) -> [contextual, priceAware]
 * -> legalisation -> mediumStackJam (replaces the commitment rule's conversion in its states). With `contextual` on, the
 * first three are not applied (contextual owns those states); smoothScale composes with it.
 */
export interface PreflopCorrections {
  consistentOpener?: boolean; chartSizes?: boolean; priceAware?: boolean; contextual?: boolean;
  multiwayBound?: boolean; sizeGraded?: boolean; mediumStackJam?: boolean; smoothScale?: boolean;
}

const RANKS = '23456789TJQKA';
/** Shape of a starting-hand class: pair, suitedness, high / low rank index (2 = 0 ... A = 12). */
export function handShape(cls: string): { pair: boolean; suited: boolean; hi: number; lo: number } {
  const hi = RANKS.indexOf(cls[0]), lo = RANKS.indexOf(cls[1]);
  return { pair: cls.length === 2, suited: cls[2] === 's', hi, lo };
}
const R_T = RANKS.indexOf('T'), R_9 = RANKS.indexOf('9'), R_5 = RANKS.indexOf('5'), R_4 = RANKS.indexOf('4'), R_K = RANKS.indexOf('K'), R_A = RANKS.indexOf('A');
/** Phase 3.3B multiwayBound categories (an engineering heuristic of multiway playability, not solver output). */
export type MultiwayCategory = 'pair' | 'suited-strong' | 'suited-connector' | 'suited-other' | 'offsuit-broadway' | 'none';
export function multiwayCategory(cls: string): MultiwayCategory {
  const s = handShape(cls);
  if (s.pair) return 'pair';
  if (s.suited && (s.hi === R_A || s.lo >= R_T || (s.hi === R_K && s.lo >= R_9))) return 'suited-strong';
  if (s.suited && s.hi - s.lo <= 2 && s.lo >= R_4) return 'suited-connector';
  if (s.suited && s.hi >= R_T && s.lo >= R_5) return 'suited-other';
  if (!s.suited && s.lo >= R_T) return 'offsuit-broadway';
  return 'none';
}
/** Base price ceilings (equity share of the pot after the call) per category, before position adjustments. */
export const MULTIWAY_PRICE: Record<Exclude<MultiwayCategory, 'none'>, number> = { pair: 0.30, 'suited-strong': 0.27, 'suited-connector': 0.26, 'suited-other': 0.20, 'offsuit-broadway': 0.25 };


const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export interface PreflopResult {
  candidates: Candidate[];
  chosen: number;
  basis: string[];
  adjustments: string[];
  equity: EquitySummary | null;
  evGap: number | null;
  evGapSe: number | null;
  /** Which decision this was and which source decided it (Phase 3.1; measurement and explanation only). */
  coverage: PreflopCoverage;
}

interface Mix { fold: number; call: number; raise: number; allin: number }

function chartCell(key: string, cls: string): Mix | null {
  const chart = greenline[key] ?? pekarstas[key];
  if (!chart) return null;
  const cell: Cell | undefined = chart[cls];
  const mix: Mix = { fold: 0, call: 0, raise: 0, allin: 0 };
  if (!cell) { mix.fold = 1; return mix; }
  if (typeof cell === 'string') { mix[cell] = 1; return mix; }
  if (Array.isArray(cell)) { mix[cell[0]] += 0.5; mix[cell[1]] += 0.5; return mix; }
  const w = clamp(cell.weight / 100, 0, 1);
  let tot = 0;
  for (const v of Object.values(cell.actions)) tot += v ?? 0;
  if (tot <= 0) { mix.fold = 1; return mix; }
  for (const [a, v] of Object.entries(cell.actions)) mix[a as keyof Mix] += (w * (v ?? 0)) / tot;
  mix.fold += 1 - w;
  // Near-uniform 3-way cells are unconverged nodes in the source charts, not real mixes.
  const live = [mix.call, mix.raise, mix.allin].filter((f) => f > 0.05);
  if (live.length >= 3 && Math.max(...live) - Math.min(...live) < 0.15) return { fold: 1, call: 0, raise: 0, allin: 0 };
  return mix;
}

/** Soft "top fraction" membership: 1 inside, fractional for the boundary class. */
function inTop(cls: string, frac: number): number {
  const c = CLASS_BY_NAME.get(cls);
  return c ? bandWeight(c, 0, clamp(frac, 0, 1)) : 0;
}

export function decidePreflop(
  h: HandState,
  heroSeat: number,
  heroCards: [CardId, CardId],
  villains: VillainModel[],
  profiles: Map<string, PlayerProfile>,
  rng: Rng,
  exploitWeight: number,
  /** Strategy library (version 2). Omitted = the version 1 chart lookup, kept for the benchmark baseline. */
  library?: StrategyLibrary,
  corrections: PreflopCorrections = {},
): PreflopResult {
  const la = legalActions(h, heroSeat);
  if (!la) throw new Error('decidePreflop: Hero is not to act');
  const hero = seatOf(h, heroSeat);
  const bb = h.bigBlind;
  const cls = handClass(heroCards[0], heroCards[1]);
  const info = CLASS_BY_NAME.get(cls)!;
  const pct = (info.start + info.end) / 2;
  const dealt = h.seats.filter((s) => s.dealtIn);
  const hu = dealt.length === 2;
  const basis: string[] = [];
  const adjustments: string[] = [];
  const ctx = classifyPreflop(h, heroSeat);
  // The source that decided, recorded as the branches run (the last assignment wins).
  let source: PreflopSource = 'heuristic';
  const notes: string[] = [];
  let chartQuality: 'exact' | 'approximation' | null = null;

  // ---- read the preflop action so far ----
  let raises = 0, limpers = 0, callersAfterRaise = 0, heroRaiseLevel = 0;
  let firstRaiser: number | null = null, lastRaiser: number | null = null;
  for (const e of h.events) {
    if (e.street !== 'preflop' || e.kind.startsWith('post')) continue;
    if (e.kind === 'raise') {
      raises++; callersAfterRaise = 0;
      if (firstRaiser === null) firstRaiser = e.seat;
      lastRaiser = e.seat;
      if (e.seat === heroSeat) heroRaiseLevel = raises;
    } else if (e.kind === 'call') { if (raises === 0) limpers++; else callersAfterRaise++; }
  }
  const toCall = la.callAmount;
  const heroTotal = hero.stack + hero.streetCommit;
  const effBB = effectiveStack(h, heroSeat) / bb;
  const behind = villains.filter((v) => v.actsBehind && !v.allIn).length;
  const pot = potTotal(h);
  const lastRaiserSeat = lastRaiser !== null ? seatOf(h, lastRaiser) : null;
  const opener = firstRaiser !== null ? seatOf(h, firstRaiser) : null;
  const openerModel = opener ? villains.find((v) => v.seat === opener.seat) : undefined;
  // Width of the first raiser's range. Version 1 used the first-in width of the raiser's seat whatever had
  // happened before the raise, so a big blind raising over limpers was read as a 42% "open". Version 2 uses
  // the width of the range actually modelled for that player's line (open, isolation raise, ...).
  const openerF = !opener ? 0
    : library && openerModel ? clamp(rangeFraction(openerModel.range), 0.02, 0.95)
      : openFraction(opener.pos!.behindPreflop, hu) * (openerModel?.tend.preflopAggression ?? 1);

  // Library lookup for Hero's own decision. Returns the action mix for the actual holding, or null.
  const lookup = (scenario: LibScenario, villainBehind?: number, extra: Partial<SpotQuery> = {}): LibMix | null => {
    if (!library) return null;
    const q: SpotQuery = { scenario, players: dealt.length, heroBehind: hero.pos!.behindPreflop, villainBehind, effStackBB: effectiveStack(h, heroSeat) / bb, anteBB: h.ante / bb, ...extra };
    if ((scenario === 'vs-open' || scenario === 'vs-open-call') && ctx.lastRaiser) q.sizeFacedBB = ctx.lastRaiser.toBB;
    let m = library.find(q), nearest = '';
    if (!m && villainBehind !== undefined && villainBehind > 5) {
      if (corrections.consistentOpener) {
        notes.push(`no data for a raiser with ${villainBehind} players behind (the earliest chart seat has 5); the nearest seat's chart is NOT used, because it assumes a wider range than the opponent model gives this raiser`);
        return null;
      }
      // An opener seated earlier than the earliest seat any pack covers: the earliest covered seat is the nearest description.
      m = library.find({ ...q, villainBehind: 5 }); nearest = '; APPROXIMATION: the raiser sits earlier than the earliest seat in the data, nearest seat used';
    }
    if (!m) return null;
    // Situations the chart was not made for, stated instead of silently substituted.
    const extraNotes: string[] = [];
    if ((scenario === 'vs-open' || scenario === 'vs-open-call') && ctx.heroLimped) extraNotes.push('Hero limped first, the data assume Hero had not entered the pot');
    else if ((scenario === 'vs-open' || scenario === 'vs-open-call') && (ctx.opener?.overLimpers ?? 0) > 0) extraNotes.push(`the raise came over ${ctx.opener!.overLimpers} limper(s), the data assume an unopened pot`);
    if (scenario === 'vs-3bet' && ctx.callersBeforeLastRaise > 0) extraNotes.push(`${ctx.callersBeforeLastRaise} player(s) called Hero's raise before the 3-bet (a squeeze), the data assume a heads-up 3-bet`);
    basis.push(`${m.basisTag}: ${library.cite(m)}${nearest}${extraNotes.length ? `; APPROXIMATION: ${extraNotes.join('; ')}` : ''}`);
    chartQuality = m.quality === 'exact' && !nearest && !extraNotes.length ? 'exact' : 'approximation';
    chartSize = m.spot.sizing?.raiseToBB ?? null;
    lastMatch = m;
    return library.mixFor(m, heroCards);
  };
  const cellFor = (key: string, scenario: LibScenario, villainBehind?: number, extra: Partial<SpotQuery> = {}): Mix | null => {
    if (library) return lookup(scenario, villainBehind, extra);
    const c = chartCell(key, cls);
    return c;
  };

  const mix: Mix = { fold: 0, call: 0, raise: 0, allin: 0 };
  let chartSize: number | null = null;
  let sizeMult: number | null = null;
  // Phase 3.3B: the spot that decided (for its class weights) and the band's limits, when a band decided.
  let lastMatch: SpotMatch | null = null;
  let band: { v: number; top: number } | null = null;
  const notes33: string[] = [];
  const new33 = !corrections.contextual;
  let raiseTo = la.minRaiseTo;
  let equity: EquitySummary | null = null;
  let callEv: number | null = null, callEvSe: number | null = null;
  // Set by the two heuristic branches whose continuing range does not read the price (audit 2026-11-21 §6.3).
  let priceBlind = false;

  const openSize = (): number => {
    let base = hero.pos!.isSmallBlind && !hu ? 3 : hu ? 2.5 : 2.5;
    // Phase 3.1 (chartSizes): the size the chart source states for this seat; earlier seats than the chart covers
    // take the earliest documented seat's size (3bb), stated as such.
    if (corrections.chartSizes && !hu && limpers === 0 && h.currentBet <= bb) {
      base = chartSize ?? (hero.pos!.behindPreflop > 5 ? 3 : base);
      notes.push(`raise size ${base}bb: ${chartSize !== null ? 'as the chart source states for this seat' : hero.pos!.behindPreflop > 5 ? 'the earliest documented seat\'s size (no data for this seat)' : 'default (the source states no size)'}`);
    }
    return h.currentBet > bb ? h.currentBet * base : (base + limpers) * bb;
  };

  // ---- 1. facing an all-in or a bet that commits Hero: computed call/fold ----
  const facingJam = raises >= 1 && toCall > 0 && ((lastRaiserSeat?.allIn ?? false) || toCall >= 0.4 * hero.stack);
  if (facingJam) {
    const committed = villains.filter((v) => (v.allIn || v.streetCommit >= h.currentBet - 1e-9) && v.streetCommit > bb);
    const opp = committed.length ? committed : villains.filter((v) => v.seat === lastRaiser);
    const est = multiwayEquity(heroCards, [], opp.map((v) => toWeighted(v.range, heroCards).range), 4000, rng.int(1 << 30));
    const heroAfter = hero.totalCommit + toCall;
    let winnable = 0;
    for (const s of dealt) winnable += Math.min(s.totalCommit + (s.seat === heroSeat ? toCall : 0), heroAfter);
    callEv = est.equity * winnable - toCall;
    callEvSe = est.stdErr * winnable;
    // Margin for range-estimate error and for players still to act behind.
    const margin = (0.015 + 0.02 * behind) * winnable;
    equity = { ...est };
    if (callEv > margin) mix.call = 1; else mix.fold = 1;
    source = 'computed';
    basis.push(`computed: all-in call by chip EV vs ${opp.length} committed range(s) (equity ${(100 * est.equity).toFixed(1)}%, needs ${(100 * toCall / Math.max(1, winnable)).toFixed(1)}% + margin)`);
    basis.push('heuristic: opponent jam ranges are stack-depth percentile bands');
  }
  // ---- 2. short stack: jam or fold ----
  else if (effBB <= 12 && raises === 0 && la.canRaise) {
    let jam: number;
    if (behind === 1 && limpers === 0 && !hero.pos!.isBigBlind) {
      jam = isShove(cls, effBB) ? 1 : 0;
      source = 'push-fold';
      basis.push(`precomputed-chart: heads-up push/fold Nash open-jam at ${effBB.toFixed(1)}bb (one player behind)`);
    } else if (toCall === 0) {
      jam = inTop(cls, 0.15);
      basis.push('heuristic: short-stack big blind jams top 15% over limpers');
    } else {
      const f = jamFraction(effBB) * JAM_BEHIND_MULT[clamp(behind, 1, 9)] * (limpers ? 0.8 : 1);
      jam = inTop(cls, f);
      basis.push(`heuristic: short-stack open-jam top ${(100 * f).toFixed(0)}% at ${effBB.toFixed(1)}bb with ${behind} behind`);
    }
    mix.allin = jam;
    if (toCall === 0) mix.call = 1 - jam; else mix.fold = 1 - jam;
  } else if (effBB <= 16 && raises >= 1) {
    const f = raises === 1 ? clamp(0.5 * openerF, 0.04, 0.3) : 0.035;
    const jam = la.canRaise ? inTop(cls, f) : 0;
    mix.allin = jam;
    const price = toCall / Math.max(1, pot + toCall);
    const cheapDefend = hero.pos!.isBigBlind && raises === 1 && price < 0.3 && pct < 0.45;
    if (!la.canRaise && inTop(cls, f) > 0.5) mix.call = 1;
    else if (cheapDefend) mix.call = 1 - jam; else mix.fold = 1 - jam;
    basis.push(`heuristic: short-stack re-jam top ${(100 * f).toFixed(1)}% at ${effBB.toFixed(1)}bb`);
  }
  // ---- 3. heads-up TABLE (two players dealt in) ----
  else if (hu) {
    if (raises === 0 && toCall === 0) {
      mix.raise = inTop(cls, 0.3); mix.call = 1 - mix.raise; raiseTo = 3.5 * bb;
      basis.push('heuristic: heads-up big blind raises top 30% over a limp');
    } else {
      const scenario: PreflopScenario = raises === 0 ? 'RFI' : raises === 1 ? 'vs-open' : raises === 2 ? 'vs-3bet' : 'vs-4bet';
      const a = preflopChartAction(cls, scenario).action;
      mix[a] = 1;
      source = 'hu-chart';
      raiseTo = raises === 0 ? 2.5 * bb : raises === 1 ? h.currentBet * 3.5 : h.currentBet * 2.4;
      basis.push(`precomputed-chart: heads-up table ${scenario} (preflop-charts.ts, ~100bb ranges)`);
    }
  }
  // ---- 4. ring game, deep ----
  else if (raises === 0) {
    const p6 = hero.pos!.chart6;
    if (toCall === 0) {
      const cell = library ? lookup('bb-vs-limp', undefined, { limpers }) : null;
      mix.raise = cell ? cell.raise + cell.allin : inTop(cls, 0.14);
      mix.call = 1 - mix.raise; raiseTo = (4 + limpers) * bb;
      if (corrections.chartSizes) { raiseTo = (5 + limpers) * bb; notes.push(`isolation size ${5 + limpers}bb (Greenline page 5, out of position)`); }
      basis.push(cell ? 'the chart is read for its raising hands; every other hand checks its option' : 'heuristic: big blind isolates top 14% over limpers, otherwise checks');
    } else if (limpers === 0) {
      const cell = library ? cellFor('', 'rfi') : p6 ? chartCell(`${p6}-RFI`, cls) : null;
      if (cell) {
        Object.assign(mix, cell);
        if (!library) basis.push(`precomputed-chart: 6-max ${p6}-RFI (seat ${hero.pos!.label}, ${hero.pos!.behindPreflop} behind)`);
      } else {
        const f = openFraction(hero.pos!.behindPreflop, false);
        mix.raise = inTop(cls, f); mix.fold = 1 - mix.raise;
        basis.push(`heuristic: ${hero.pos!.label} opens top ${(100 * f).toFixed(1)}% with ${hero.pos!.behindPreflop} players behind`);
      }
      raiseTo = openSize();
    } else {
      const cell = library ? cellFor('', 'vs-limp', undefined, { limpers }) : p6 ? chartCell(`${p6}-ISO`, cls) : null;
      const f = 0.6 * openFraction(hero.pos!.behindPreflop, false);
      mix.raise = cell ? cell.raise + cell.allin : inTop(cls, f);
      const late = hero.pos!.isButton || hero.pos!.label === 'CO' || hero.pos!.isSmallBlind;
      const playable = cls.length === 2 || cls.endsWith('s');
      const overlimp = late && playable && pct < 0.45 ? 1 - mix.raise : 0;
      mix.call = overlimp; mix.fold = 1 - mix.raise - mix.call;
      raiseTo = (hero.pos!.isSmallBlind ? 4 : 3 + limpers) * bb + (hero.pos!.isSmallBlind ? limpers * bb : 0);
      if (corrections.chartSizes) {
        const oop = hero.pos!.isSmallBlind || hero.pos!.isBigBlind;
        raiseTo = ((oop ? 5 : 4) + limpers) * bb;
        notes.push(`isolation size ${(oop ? 5 : 4) + limpers}bb (Greenline page 5: 4bb + 1bb per limper in position, 5bb + 1bb out of position)`);
      }
      if (!cell) basis.push(`heuristic: isolate top ${(100 * f).toFixed(1)}% over ${limpers} limper(s)`);
      else if (!library) basis.push(`precomputed-chart: 6-max ${p6}-ISO over ${limpers} limper(s)`);
      else basis.push(`the isolation chart is read for its raising hands only, with ${limpers} limper(s)`);
      if (overlimp > 0) basis.push('heuristic: over-limp pairs / suited hands in late position');
    }
  } else if (raises === 1 && heroRaiseLevel === 0) {
    const p6 = hero.pos!.chart6, o6 = opener!.pos!.chart6 ?? 'UTG';
    const cell = callersAfterRaise > 0 ? (library ? lookup('vs-open-call', opener!.pos!.behindPreflop, { callers: callersAfterRaise }) : null)
      : library ? cellFor('', 'vs-open', opener!.pos!.behindPreflop) : p6 ? chartCell(`${p6}-vs-open-${o6}`, cls) : null;
    const ip = !hero.pos!.isSmallBlind && !hero.pos!.isBigBlind;
    if (cell) {
      Object.assign(mix, cell);
      if (!library) basis.push(`precomputed-chart: 6-max ${p6}-vs-open-${o6}${opener!.pos!.chart6 ? '' : ' (opener is earlier than 6-max UTG; nearest chart)'}`);
    } else {
      const v = clamp(0.3 * openerF, 0.025, 0.12) * (callersAfterRaise ? 0.85 : 1);
      const callW = hero.pos!.isBigBlind ? clamp(1.1 * openerF + 0.1 + 0.05 * callersAfterRaise, 0.1, 0.7)
        : ip && (hero.pos!.isButton || hero.pos!.label === 'CO') ? 0.45 * openerF + 0.03 * callersAfterRaise : 0.25 * openerF;
      mix.raise = inTop(cls, v);
      mix.call = Math.max(0, inTop(cls, v + callW) - mix.raise);
      mix.fold = 1 - mix.raise - mix.call;
      priceBlind = true;
      band = { v, top: v + callW };
      basis.push(`heuristic: vs ${opener!.pos!.label} ${library && limpers > 0 ? 'raise over limpers' : 'open'} (est. ${(100 * openerF).toFixed(0)}% range)${callersAfterRaise ? ` + ${callersAfterRaise} caller(s), squeeze sizing` : ''}: 3-bet top ${(100 * v).toFixed(1)}%, continue top ${(100 * (v + callW)).toFixed(0)}%`);
    }
    const open33 = new33 && !facingJam && effBB > 16 && !ctx.heroLimped && limpers === 0 && toCall > 0 && la.canCall;
    // ---- Phase 3.3B multiwayBound: replaces the band's price-blind calls when the raise already has callers ----
    if (corrections.multiwayBound && open33 && callersAfterRaise > 0 && !cell) {
      const cat = multiwayCategory(cls);
      const price = toCall / Math.max(1, pot + toCall);
      const inPot = villains.filter((vm) => vm.line !== 'unacted' && !seatOf(h, vm.seat).folded);
      const myOrder = hero.pos!.postflopOrder;
      // In position: Hero acts after every player already in the pot and after every player still to act.
      const ip = inPot.every((vm) => seatOf(h, vm.seat).pos!.postflopOrder < myOrder)
        && villains.filter((vm) => vm.actsBehind && !vm.allIn).every((vm) => seatOf(h, vm.seat).pos!.postflopOrder < myOrder);
      const stackAfter = Math.max(0, effectiveStack(h, heroSeat) - hero.streetCommit - toCall);
      const odds = stackAfter / Math.max(1, toCall);
      const ceiling = cat === 'none' ? 0 : MULTIWAY_PRICE[cat] + (behind === 0 ? 0.03 : 0) + (ip ? 0.02 : 0) - 0.015 * behind
        + (cat === 'offsuit-broadway' ? 0 : Math.min(0.03, 0.01 * (callersAfterRaise - 1)));
      let ok = cat !== 'none' && price <= ceiling + 1e-12, why = '';
      // Other suited hands (K5s-K8s, Q5s-Q8s, J6s, ...) only when Hero closes the action (no squeeze risk behind).
      if (ok && cat === 'suited-other' && behind > 0) { ok = false; why = 'other suited hands only when closing the action'; }
      if (cat !== 'none' && !ok) why = `price above the ceiling`;
      if (ok && (cat === 'pair' || cat === 'suited-connector') && odds < 12) { ok = false; why = `implied odds: ${odds.toFixed(1)}x the call behind, needs 12x`; }
      if (cat === 'offsuit-broadway') {
        const callerW = inPot.filter((vm) => vm.seat !== opener!.seat).map((vm) => rangeFraction(vm.range) + 0.05);
        const w = clamp(Math.min(openerF, ...callerW), 0.05, 0.35);
        // A hand in the top half of the narrowest range in the pot dominates rather than is dominated: +5 points of price.
        if (!ok && pct <= 0.5 * w && price <= ceiling + 0.05 + 1e-12) { ok = true; why = `top half of the narrowest range in the pot (top ${(100 * w).toFixed(0)}%): ceiling +5 points`; }
        else if (ok && pct > w) { ok = false; why = `offsuit hand outside the opener's / callers' ranges (top ${(100 * w).toFixed(0)}%)`; }
      }
      const raise = mix.raise + mix.allin;
      mix.raise = raise; mix.allin = 0; mix.call = ok ? 1 - raise : 0; mix.fold = 1 - raise - mix.call;
      notes33.push(`multiwayBound: ${callersAfterRaise} caller(s), price ${(100 * price).toFixed(1)}%; value squeeze share ${(100 * raise).toFixed(0)}% kept; ${cat === 'none' ? 'hand shape does not play multiway (weak offsuit or unconnected): no call' : `${cat} ceiling ${(100 * ceiling).toFixed(1)}% (${behind} to act behind${ip ? ', in position' : ''})${why ? `; ${why}` : ''}: ${ok ? 'call' : 'fold'}`}`);
    }
    // ---- Phase 3.3B sizeGraded: a single open larger than the size the data assumes ----
    if (corrections.sizeGraded && open33 && callersAfterRaise === 0 && ((lastMatch as SpotMatch | null) || band)) {
      const lm = lastMatch as SpotMatch | null;   // assigned inside lookup(); TS cannot see it
      // Reference size: the opener's documented open size in the same pack (Greenline: 3bb UTG / MP / SB, 2.5bb CO / BTN),
      // else the pack's stated open size, else 2.5bb (the band's assumption).
      const openerRfi = lm && library ? library.find({ scenario: 'rfi', players: dealt.length, heroBehind: Math.min(opener!.pos!.behindPreflop, 5), effStackBB: effBB, anteBB: h.ante / bb }) : null;
      const refBB = (openerRfi && openerRfi.pack === lm!.pack ? openerRfi.spot.sizing?.raiseToBB : undefined) ?? lm?.spot.sizing?.raiseToBB ?? lm?.pack.assumptions.openSizeBB ?? 2.5;
      const sizeBB = h.currentBet / bb, ratioS = sizeBB / refBB;
      if (ratioS > 1 + 1e-9) {
        const pAct = toCall / (pot + toCall);
        const refTo = refBB * bb, toCallRef = Math.max(0, refTo - hero.streetCommit), potRef = pot - h.currentBet + refTo;
        const pRef = toCallRef / Math.max(1, potRef + toCallRef);
        const pZero = Math.max(0.45, pRef + 0.08);
        const R = clamp(1 - (pAct - pRef) / (pZero - pRef), 0, 1);
        const valueTop = clamp(0.3 * openerF, 0.025, 0.12);
        const keepBluff = clamp(2 - ratioS, 0, 1);
        const stackAfter = Math.max(0, effectiveStack(h, heroSeat) - hero.streetCommit - toCall);
        const pairOk = stackAfter / Math.max(1, toCall) >= 15 && pAct <= 0.4;
        const cw = lm && library ? { call: library.classWeights(lm, ['call']), raise: library.classWeights(lm, ['raise', 'allin']) } : null;
        const bd = band;
        // Each class's mix in this spot (chart class weights, or the band's limits) -> its call-candidate share.
        const candOf = (c: string): number => {
          let call: number, raise: number;
          if (cw) { call = cw.call.get(c) ?? 0; raise = cw.raise.get(c) ?? 0; }
          else { raise = inTop(c, bd!.v); call = Math.max(0, inTop(c, bd!.top) - raise); }
          return call + raise * (1 - inTop(c, valueTop)) * (1 - keepBluff);
        };
        // Strongest-first retention (equity ordering) over the candidate mass; pairs exempt while set-mining odds hold.
        const pool = CLASS_ORDER.filter((c) => !(pairOk && c.name.length === 2)).map((c) => ({ name: c.name, w: c.combos * candOf(c.name) })).filter((x) => x.w > 1e-12);
        let keep = R * pool.reduce((a, x) => a + x.w, 0), f = 0;
        for (const x of pool) { const g = clamp(keep / x.w, 0, 1); if (x.name === cls) f = g; keep -= x.w * g; }
        if (pairOk && cls.length === 2) f = 1;
        const raiseShare = mix.raise + mix.allin, val = inTop(cls, valueTop);
        const valueRaise = raiseShare * val, bluffRaise = raiseShare - valueRaise;
        const cand = mix.call + bluffRaise * (1 - keepBluff);
        mix.raise = valueRaise + bluffRaise * keepBluff; mix.allin = 0;
        mix.call = cand * f; mix.fold = Math.max(0, 1 - mix.raise - mix.call);
        sizeMult = Math.max(2.5, (hero.pos!.isSmallBlind || hero.pos!.isBigBlind ? 4 : 3) - 0.5 * Math.log2(ratioS));
        notes33.push(`sizeGraded: open ${sizeBB.toFixed(1)}bb vs the ${refBB}bb the ${lm ? 'chart' : 'band'} assumes (${ratioS.toFixed(2)}x); price ${(100 * pAct).toFixed(1)}% vs ${(100 * pRef).toFixed(1)}%: calls kept strongest-first for ${(100 * R).toFixed(0)}% of the candidate set (this hand ${(100 * f).toFixed(0)}%${pairOk && cls.length === 2 ? ', pair kept: stack 15x the call' : ''}); value 3-bets (top ${(100 * valueTop).toFixed(1)}%) kept, bluff 3-bets kept ${(100 * keepBluff).toFixed(0)}%; 3-bet multiple ${sizeMult.toFixed(2)}x`);
      }
    }
    // Evidence-gated exploit: 3-bet light against a player who demonstrably over-folds to 3-bets.
    const note = exploitNotes(profiles.get(opener!.playerId)).find((n) => n.id === 'overfold-3bet');
    if (note && exploitWeight > 0 && mix.fold > 0.5 && pct < 0.3 && la.canRaise) {
      const shift = 0.5 * exploitWeight * mix.fold;
      mix.raise += shift; mix.fold -= shift;
      adjustments.push(`learned: ${opener!.name} ${note.text.toLowerCase()} (${note.evidence}); added light 3-bets`);
    }
    raiseTo = h.currentBet * ((ip ? 3 : 4) + callersAfterRaise);
    if (corrections.chartSizes) {
      raiseTo = h.currentBet * ((ip ? 3.6 : 4) + callersAfterRaise);
      notes.push(`3-bet size ${(ip ? 3.6 : 4) + callersAfterRaise}x (Greenline pages 6-7: 2.5bb open to 9bb in position, to 10bb out of position${callersAfterRaise ? '; +1x per caller as before' : ''})`);
    }
    if (sizeMult !== null) raiseTo = h.currentBet * sizeMult;
  } else if (raises === 2) {
    const p6 = hero.pos!.chart6, r6 = lastRaiserSeat!.pos!.chart6;
    const cell = heroRaiseLevel !== 1 ? (library ? lookup('cold-4bet', lastRaiserSeat!.pos!.behindPreflop) : null)
      : callersAfterRaise > 0 ? (library ? lookup('vs-squeeze', lastRaiserSeat!.pos!.behindPreflop, { callers: callersAfterRaise }) : null)
        : library ? cellFor('', 'vs-3bet', lastRaiserSeat!.pos!.behindPreflop) : p6 && r6 ? chartCell(`${p6}-vs-3bet-${r6}`, cls) : null;
    if (cell) {
      Object.assign(mix, cell);
      if (!library) basis.push(`precomputed-chart: 6-max ${p6}-vs-3bet-${r6}`);
    } else if (heroRaiseLevel === 1) {
      const own = openFraction(hero.pos!.behindPreflop, false);
      mix.raise = inTop(cls, 0.026);
      const price = toCall / Math.max(1, pot + toCall);
      mix.call = effBB >= 40 && price < 0.36 ? Math.max(0, inTop(cls, clamp(0.5 * own, 0.05, 0.16)) - mix.raise) : 0;
      mix.fold = 1 - mix.raise - mix.call;
      priceBlind = true;
      basis.push('heuristic: vs 3-bet without a chart: 4-bet top 2.6%, call a band of the opening range when deep');
    } else {
      mix.raise = inTop(cls, 0.02); mix.fold = 1 - mix.raise;
      basis.push(ctx.heroCalledRaise
        ? 'heuristic (no data for this situation): Hero called the open and now faces a 3-bet; it is treated like a cold 4-bet spot: 4-bet top 2%, fold the rest'
        : 'heuristic: cold 4-bet top 2% only');
    }
    raiseTo = h.currentBet * (hero.pos!.isSmallBlind || hero.pos!.isBigBlind ? 2.7 : 2.3);
  } else {
    const p6 = hero.pos!.chart6, r6 = lastRaiserSeat?.pos?.chart6;
    const cell = heroRaiseLevel < 2 ? null : library ? (lastRaiserSeat ? cellFor('', 'vs-4bet', lastRaiserSeat.pos!.behindPreflop) : null) : p6 && r6 ? chartCell(`${p6}-vs-4bet-${r6}`, cls) : null;
    if (cell) {
      Object.assign(mix, cell);
      if (!library) basis.push(`precomputed-chart: 6-max ${p6}-vs-4bet-${r6}`);
    } else {
      mix.allin = inTop(cls, 0.013); mix.fold = 1 - mix.allin;
      basis.push('heuristic: vs 4-bet or more without a chart: continue top 1.3% (all-in)');
    }
    raiseTo = la.maxRaiseTo;
  }

  // ---- Phase 3.2B candidate (contextual, off by default): context-aware continuation (see PreflopCorrections) ----
  let rule: string | undefined;
  const notes32: string[] = [];
  if (corrections.contextual && library && !facingJam && !hu && effBB > 16 && raises >= 1 && toCall > 0 && la.canCall) {
    const chartUsed = chartQuality !== null;
    const price = toCall / Math.max(1, pot + toCall);
    const gated = (valueRaise: number, candidate: boolean, why: string) => {
      const raiseShare = clamp(valueRaise, 0, 1), rest = 1 - raiseShare;
      let call = 0, gateText = '';
      if (candidate && rest > 1e-9) {
        const g = priceGate(h, heroSeat, heroCards, villains, ctx, rng, toCall, pot, behind);
        if (g.est) equity = { ...g.est };
        gateText = `price gate: ${g.text}: ${g.pass ? 'call' : 'fold'}`;
        if (g.pass) call = rest;
      } else if (rest > 1e-9) gateText = 'not a continuation candidate: fold';
      mix.raise = raiseShare; mix.allin = 0; mix.call = call; mix.fold = rest - call;
      notes32.push(why);
      if (gateText) notes32.push(gateText);
    };
    if (raises === 1 && ctx.openSizeBB === null) ctx.invalid.push('the first raise has no usable size');
    if (ctx.invalid.length) {
      rule = 'invalid-state';
      notes32.push(`state incomplete or inconsistent (${ctx.invalid.join('; ')}): the shipped rule decided`);
    } else if (raises === 1 && heroRaiseLevel === 0) {
      const valueTop = clamp(0.3 * openerF, 0.025, 0.12) * (callersAfterRaise ? 0.85 : 1);
      const standard = ctx.openSizeBucket === 'standard';
      const size = `open ${ctx.openSizeBB!.toFixed(1)}bb (${ctx.openSizeBucket})`;
      if (ctx.heroLimped) {
        rule = 'after-limp-entering-range';
        const er = enteringRange(ctx, h, library);
        const rk = er ? rankInRange(er.range, cls) : null;
        gated(inTop(cls, valueTop), rk !== null && rk <= 1 - price, `Hero limped first and faces a raise (${size}): value raises top ${(100 * valueTop).toFixed(1)}%; a call is considered when the hand ranks in the top ${(100 * (1 - price)).toFixed(0)}% of Hero's limp range (${er?.source ?? 'none'}; rank ${rk === null ? 'not in it' : `${(100 * rk).toFixed(0)}%`})`);
      } else if (callersAfterRaise === 0 && chartUsed && standard) {
        rule = 'chart-within-assumptions';
        notes32.push(`the chart is used as-is: ${size} is within its assumption (2.5bb; up to 3.5bb accepted)`);
      } else if (callersAfterRaise === 0 && chartUsed) {
        rule = 'chart-outside-size';
        gated((mix.raise + mix.allin) * inTop(cls, valueTop), mix.fold < 1 - 1e-9, `the chart assumes a 2.5bb open and the ${size} is outside it: its 3-bets are kept only for value hands (top ${(100 * valueTop).toFixed(1)}%), its other continuing hands must pass the price gate`);
      } else if (callersAfterRaise > 0) {
        const ob = opener!.pos!.behindPreflop;
        const m = ob <= 5 ? library.find({ scenario: 'vs-open', players: dealt.length, heroBehind: hero.pos!.behindPreflop, villainBehind: ob, effStackBB: effBB, anteBB: h.ante / bb }) : null;
        if (m) {
          rule = 'overcall-bounded-by-hu-chart';
          const hm = library.mixFor(m, heroCards);
          gated(mix.raise + mix.allin, hm.fold < 1 - 1e-9, `with ${callersAfterRaise} caller(s) (${ctx.callerPositions.join(', ')}) and ${size}: squeeze only the band's value (top ${(100 * valueTop).toFixed(1)}%); the continue set is bounded by the heads-up chart for the same seats (${library.cite(m)}), which ${hm.fold < 1 - 1e-9 ? 'continues' : 'folds'} this hand`);
        } else {
          rule = 'band-gated';
          gated(mix.raise + mix.allin, mix.call > 1e-9, `no chart for this spot (${size}, ${callersAfterRaise} caller(s)): the band's calls must pass the price gate`);
        }
      } else {
        rule = 'band-gated';
        gated(mix.raise + mix.allin, mix.call > 1e-9, `no chart for this spot (${size}): the band's calls must pass the price gate`);
      }
    } else if (raises === 2 && (heroRaiseLevel === 1 || ctx.heroCalledRaise)) {
      const er = enteringRange(ctx, h, library);
      const rk = er ? rankInRange(er.range, cls) : null;
      const inEntering = rk !== null && rk <= 1 - price;
      const mult = ctx.lastRaiser!.multipleOfPrevious;
      const within = heroRaiseLevel === 1 && chartUsed && callersAfterRaise === 0 && ctx.callersBeforeLastRaise === 0 && ctx.heroEntry === 'rfi' && ctx.heroEntryToBB <= 3.5 + 1e-9 && mult <= 4.5;
      if (within) {
        rule = 'chart-within-assumptions';
        notes32.push(`the chart is used as-is: Hero opened first in to ${ctx.heroEntryToBB.toFixed(1)}bb and the 3-bet is ${mult.toFixed(1)}x`);
      } else {
        rule = heroRaiseLevel === 1 ? 'vs-3bet-entering-range' : 'flat-then-3bet-entering-range';
        const sourceCalls = heroRaiseLevel === 1 && mix.call > 1e-9;
        gated(mix.raise + mix.allin, sourceCalls || inEntering,
          `Hero ${ctx.heroEntry === 'call' ? 'flat-called the open' : `entered with ${ctx.heroEntry} to ${ctx.heroEntryToBB.toFixed(1)}bb`} and faces a ${mult.toFixed(1)}x re-raise${chartUsed ? ' (the chart assumes a standard first-in open and a heads-up 3-bet)' : ''}: value re-raises kept; a call is considered when the hand ranks in the top ${(100 * (1 - price)).toFixed(0)}% of Hero's entering range (${er?.source ?? 'none'}; ${rk === null ? 'the hand is not in that range, so the earlier action did not come from it and no continuation is added' : `rank ${(100 * rk).toFixed(0)}%`})${sourceCalls ? ', or the source continues it' : ''}`);
      }
    }
  }
  // Phase 3.2B: medium stacks (17-40bb). A raise the commitment rule would make an all-in is kept only for the re-jam band.
  if (corrections.contextual && library && !hu && raises >= 1 && !facingJam && effBB > 16 && effBB < 40 && la.canRaise && mix.raise > 1e-9) {
    const step = bb >= 2 ? 1 : 0.01;
    const to0 = clamp(Math.round(raiseTo / step) * step, la.minRaiseTo || raiseTo, la.maxRaiseTo || raiseTo);
    if (to0 >= 0.45 * heroTotal) {
      const w = Math.max(jamFraction(effBB) * 0.5, raises === 1 ? clamp(0.3 * openerF, 0.025, 0.12) : 0.026);
      const keep = mix.raise * inTop(cls, w);
      const rest = mix.raise - keep;
      mix.raise = keep;
      let call = 0;
      if (rest > 1e-9 && la.canCall) {
        const g = priceGate(h, heroSeat, heroCards, villains, ctx, rng, toCall, pot, behind);
        if (g.pass) call = rest;
        notes32.push(`price gate: ${g.text}: ${g.pass ? 'call' : 'fold'}`);
      }
      mix.call += call; mix.fold += rest - call;
      rule = (rule ? `${rule}+` : '') + 'medium-stack-jam-bound';
      notes32.push(`at ${effBB.toFixed(0)}bb a raise to ${to0} commits Hero (all-in): jam only the re-jam band top ${(100 * w).toFixed(1)}% (the opponent model's own re-jam width at this depth, or the value band); the 100bb chart is outside its stack assumption here`);
    }
  }

  // ---- Phase 3.1c candidate (priceAware, off by default): price check for the two price-blind heuristic bands ----
  if (corrections.priceAware && priceBlind && !facingJam && mix.fold > 1e-9 && toCall > 0 && la.canCall) {
    const inPot = villains.filter((v) => v.line !== 'unacted' && !seatOf(h, v.seat).folded);
    if (inPot.length) {
      const est = multiwayEquity(heroCards, [], inPot.map((v) => toWeighted(v.range, heroCards).range), 2000, rng.int(1 << 30));
      // Hero is out of position after the flop when any player in the pot acts after Hero there.
      const oop = inPot.some((v) => seatOf(h, v.seat).pos!.postflopOrder > hero.pos!.postflopOrder);
      const R = realizationFactor('flop', !oop, inPot.length, 0);
      const after = pot + toCall;
      const value = R * est.equity * after - toCall;
      const margin = (0.015 + 0.02 * behind) * after;
      const text = `equity ${(100 * est.equity).toFixed(1)}% vs ${inPot.length} modelled range(s) x realisation ${R.toFixed(2)} (${oop ? 'out of' : 'in'} position, ${inPot.length} opponent(s)) on ${after} = ${(R * est.equity * after).toFixed(1)} against the increment ${toCall} + margin ${margin.toFixed(1)}`;
      if (value > margin) {
        notes.push(`price check (phase 3.1c candidate): the band folds this hand, but ${text}: the fold share is called instead`);
        mix.call += mix.fold; mix.fold = 0;
        equity = { ...est };
      } else notes.push(`price check (phase 3.1c candidate): ${text}: the band's fold stands`);
    }
  }

  // ---- legalise the mix into concrete candidates ----
  if (!la.canRaise) { mix.call += mix.raise + mix.allin; mix.raise = 0; mix.allin = 0; }
  if (toCall === 0) { mix.call += mix.fold; mix.fold = 0; }            // never fold for free
  if (!la.canCall && toCall > 0) { mix.fold += mix.call; mix.call = 0; }
  let to = Math.round(raiseTo / (bb >= 2 ? 1 : 0.01)) * (bb >= 2 ? 1 : 0.01);
  to = clamp(to, la.minRaiseTo || to, la.maxRaiseTo || to);
  // Commitment rule: a raise that puts in most of the stack is an all-in.
  if (corrections.mediumStackJam && new33 && !hu && !facingJam && la.canRaise && to >= 0.45 * heroTotal && mix.raise > 1e-12 && effBB >= 17 - 1e-9 && effBB <= 40 + 1e-9) {
    // ---- Phase 3.3B mediumStackJam: only intended jams stay all-ins ----
    const jamW = Math.max(0.5 * jamFraction(effBB), raises === 0 ? 0.04 : raises === 1 ? clamp(0.3 * openerF, 0.025, 0.12) : 0.026);
    const jamShare = inTop(cls, jamW);
    const keepJam = mix.raise * jamShare;
    const rest = mix.raise - keepJam;
    const step = bb >= 2 ? 1 : 0.01;
    const nc = Math.floor((0.4 * heroTotal) / step) * step;                    // largest non-committing raise-to
    // Below 25bb a raise of 40% of the stack that then folds to a shove gives up too much: no non-committing raise.
    const realRaise = effBB >= 25 - 1e-9 && la.minRaiseTo > 0 && nc >= la.minRaiseTo - 1e-9 && nc < la.maxRaiseTo && (h.currentBet <= bb || nc >= 2 * h.currentBet - 1e-9);
    const asked = to;
    mix.allin += keepJam;
    // The source wanted to continue with this hand; when no non-committing raise is possible, it continues by calling at a
    // price of at most 30% (an engineering bound, not a solved range), otherwise it folds.
    const price3 = toCall / Math.max(1, pot + toCall);
    const callRest = toCall > 0 && la.canCall && price3 <= 0.30 + 1e-12;
    if (realRaise && rest > 1e-12) { mix.raise = rest; to = nc; }
    else { mix.raise = 0; if (toCall === 0 || callRest) mix.call += rest; else mix.fold += rest; }
    notes33.push(`mediumStackJam: at ${effBB.toFixed(0)}bb the raise to ${asked} would commit Hero; all-in kept only for the value / re-jam band (top ${(100 * jamW).toFixed(1)}%, this hand ${(100 * jamShare).toFixed(0)}%); the rest ${realRaise ? `raises to ${nc} (40% of the stack, not committing)` : `${toCall === 0 ? 'checks' : callRest ? `calls (price ${(100 * price3).toFixed(1)}% <= 30%)` : `folds (price ${(100 * price3).toFixed(1)}% > 30%)`} (${effBB < 25 ? 'below 25bb no raise-and-fold' : 'no non-committing raise exists'})`}`);
  } else if (la.canRaise && to >= 0.45 * heroTotal) { mix.allin += mix.raise; mix.raise = 0; }
  const tot = mix.fold + mix.call + mix.raise + mix.allin;
  if (!(tot > 0)) { if (toCall === 0) mix.call = 1; else mix.fold = 1; }
  const norm = tot > 0 ? tot : 1;
  const passive = toCall === 0 ? 'check' : 'call';
  const candidates: Candidate[] = [];
  if (toCall > 0) candidates.push({ action: 'fold', label: 'fold', ev: callEv !== null ? 0 : null, evSe: callEv !== null ? 0 : null, freq: mix.fold / norm });
  candidates.push({ action: passive, label: passive, ev: toCall > 0 ? callEv : null, evSe: toCall > 0 ? callEvSe : null, freq: mix.call / norm });
  if (la.canRaise) {
    if (to < la.maxRaiseTo) candidates.push({ action: 'raise', to, label: `raise to ${to} (${(to / bb).toFixed(1)}bb)`, ev: null, evSe: null, freq: mix.raise / norm });
    candidates.push({ action: 'raise', to: la.maxRaiseTo, label: `all-in (${la.maxRaiseTo})`, ev: null, evSe: null, freq: (mix.allin + (to < la.maxRaiseTo ? 0 : mix.raise)) / norm });
  }
  // Sample the mixed strategy.
  let r = rng.next(), chosen = candidates.length - 1;
  for (let i = 0; i < candidates.length; i++) { r -= candidates[i].freq; if (r < 0) { chosen = i; break; } }
  if (candidates[chosen].freq <= 0) chosen = candidates.reduce((b, c, i) => (c.freq > candidates[b].freq ? i : b), 0);

  // Display equity against the players who have entered (or the big blind if nobody has).
  if (!equity) {
    const entered = villains.filter((v) => v.line !== 'unacted');
    const vs = entered.length ? entered : villains.slice(0, 1);
    if (vs.length) equity = { ...multiwayEquity(heroCards, [], vs.map((v) => toWeighted(v.range, heroCards).range), 1200, rng.int(1 << 30)) };
  }
  const gap = callEv !== null ? Math.abs(callEv) : null;
  if (chartQuality !== null && source === 'heuristic') source = chartQuality === 'exact' ? 'chart' : 'chart-approx';
  for (const n of notes) basis.push(n.startsWith('price check') ? `phase 3.1c: ${n}` : `phase 3.1: ${n}`);
  for (const n of notes32) basis.push(`phase 3.2B [${rule}]: ${n}`);
  for (const n of notes33) basis.push(`phase 3.3B ${n}`);
  const coverage: PreflopCoverage = { situation: ctx.situation, source, context: describePreflopContext(ctx), ctx, ...(rule ? { rule } : {}) };
  return { candidates, chosen, basis, adjustments, equity, evGap: gap, evGapSe: callEvSe, coverage };
}
