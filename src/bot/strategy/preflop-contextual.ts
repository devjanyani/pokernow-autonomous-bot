// ============================================================
// Phase 3.2B candidate: context-aware continuation rules for facing-raise preflop decisions.
//
// Used only when PreflopCorrections.contextual is set (OFF by default: the extension, versions 1, 2 and 3 never set
// it). Everything here is a documented, bounded HEURISTIC built on the engine's own models; none of it is solver
// output. Three pieces:
//
//   priceGate        Monte Carlo equity of Hero's actual cards against the engine's own ranges for the players in the
//                    pot, discounted by the existing flop realisation factor and by two bounded corrections (stack-
//                    to-pot for hands that realise by hitting hard, offsuit domination), compared with the
//                    incremental price plus the margin of the computed all-in rule. When the first raise is larger
//                    than a standard open, the opener's range is an explicit 50/50 mixture of two hypotheses (the
//                    modelled range, and the strongest 80% / 60% of it): the data cannot yet say which is right.
//   enteringRange    The range Hero's own earlier action came from (open, isolation raise, limp, flat call), built
//                    from the same chart or band that produced that action, so a continuation is ranked within the
//                    range Hero actually plays rather than within a fixed top-of-all-hands percentile.
//   rankInRange      Where the held class sits within that range (0 = its strongest hand, 1 = its weakest).
// ============================================================

import { CardId, handClass, NUM_COMBOS, Rng } from '../cards';
import { EquityEstimate, multiwayEquity } from '../equity/equity';
import { HandState, seatOf } from '../table/engine';
import { narrowRangeTo, openFraction } from '../ranges/preflop-model';
import { CLASS_BY_NAME, CLASS_ORDER, COMBO_CLASS, Range, rangeFromClasses, rangeFromClassWeights, toWeighted } from '../ranges/range';
import type { StrategyLibrary } from './library/library';
import type { PreflopContext } from './preflop-context';
import { realizationFactor } from './postflop';
import { VillainModel } from './villains';

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Share kept by the "larger means stronger" hypothesis for a large / very large open. */
export const LARGE_OPEN_TIGHT_SHARE = { large: 0.8, 'very-large': 0.6 } as const;
/** Prior weight of the "larger means stronger" hypothesis (no per-player large-open statistics exist to update it). */
export const LARGE_OPEN_PRIOR = 0.5;

export interface GateResult {
  pass: boolean;
  est: EquityEstimate | null;
  /** Equity against the (mixture) ranges, before realisation. */
  equity: number;
  stdErr: number;
  realisation: number;
  /** Realised equity share of the pot after the call, minus the increment, minus the margin (chips). */
  value: number;
  text: string;
}

/**
 * Fold-or-call test for one holding. Hero's chips already in the pot are sunk: the call costs only the increment.
 * Rake is not modelled (unknown for the table; stated in the text).
 */
export function priceGate(
  h: HandState, heroSeat: number, heroCards: [CardId, CardId], villains: VillainModel[], ctx: PreflopContext, rng: Rng, toCall: number, pot: number, behind: number,
): GateResult {
  const hero = seatOf(h, heroSeat);
  const inPot = villains.filter((v) => v.line !== 'unacted' && !seatOf(h, v.seat).folded);
  const bucket = ctx.openSizeBucket;
  const firstRaiser = ctx.opener?.seat;
  const lastRaiser = ctx.lastRaiser;
  const hyp: string[] = [];
  const ranges = inPot.map((v) => {
    let r = v.range;
    // Opener of a non-standard open, or a re-raise above 4x the previous raise: two hypotheses, 50/50.
    const bigRaise = v.seat === lastRaiser?.seat && ctx.raises >= 2 && lastRaiser.multipleOfPrevious > 4;
    if ((v.seat === firstRaiser && ctx.raises === 1 && bucket && bucket !== 'standard') || bigRaise) {
      const keep = bigRaise ? 0.8 : LARGE_OPEN_TIGHT_SHARE[bucket as 'large' | 'very-large'];
      const tight = narrowRangeTo(r, keep);
      const mix = new Float64Array(NUM_COMBOS);
      for (let k = 0; k < NUM_COMBOS; k++) mix[k] = (1 - LARGE_OPEN_PRIOR) * r[k] + LARGE_OPEN_PRIOR * tight[k];
      r = mix;
      hyp.push(`${bigRaise ? 're-raiser' : 'opener'} at ${bigRaise ? `${lastRaiser!.multipleOfPrevious.toFixed(1)}x` : `${ctx.openSizeBB!.toFixed(1)}bb`}: 50/50 mixture of its modelled range and the strongest ${Math.round(100 * keep)}% of it (no data says which)`);
    }
    return toWeighted(r, heroCards).range;
  });
  if (!ranges.length) return { pass: false, est: null, equity: 0, stdErr: 0, realisation: 0, value: -toCall, text: 'no opponent range in the pot: the call is not justified (fold)' };
  const est = multiwayEquity(heroCards, [], ranges, 2000, rng.int(1 << 30));
  const oop = inPot.some((v) => seatOf(h, v.seat).pos!.postflopOrder > hero.pos!.postflopOrder);
  let R = realizationFactor('flop', !oop, inPot.length, 0);
  const cls = handClass(heroCards[0], heroCards[1]);
  const pair = cls.length === 2, suited = cls.endsWith('s');
  const after = pot + toCall;
  const behindAfter = Math.max(0, ctx.effectiveStackBB * h.bigBlind - hero.streetCommit - toCall);
  const spr = behindAfter / Math.max(1, after);
  const adj: string[] = [];
  // Hands that win big pots by hitting hard (pairs, suited) realise more when deep; bounded at +0.05.
  if ((pair || suited) && spr >= 6) { R = Math.min(1, R + 0.05); adj.push(`+0.05 (${pair ? 'pair' : 'suited'}, stack-to-pot ${spr.toFixed(1)} after the call)`); }
  // Offsuit non-pairs outside the top 20% are often dominated and realise less; bounded at -0.03.
  const info = CLASS_BY_NAME.get(cls)!;
  if (!pair && !suited && (info.start + info.end) / 2 > 0.2) { R -= 0.03; adj.push('-0.03 (offsuit, dominated by much of a raising range)'); }
  const marginShare = 0.015 + 0.02 * behind + (bucket && bucket !== 'standard' && ctx.raises === 1 ? 0.01 : 0);
  const margin = marginShare * after;
  const value = R * est.equity * after - toCall - margin;
  const text = `equity ${(100 * est.equity).toFixed(1)}% vs ${inPot.length} modelled range(s)${hyp.length ? ` (${hyp.join('; ')})` : ''} x realisation ${R.toFixed(2)} (${oop ? 'out of' : 'in'} position, ${inPot.length} opponent(s)${adj.length ? `, ${adj.join(', ')}` : ''}) = ${(100 * R * est.equity).toFixed(1)}% of ${after}; needs ${(100 * toCall / after).toFixed(1)}% + margin ${(100 * marginShare).toFixed(1)}%; rake not modelled (unknown)`;
  return { pass: value > 0, est, equity: est.equity, stdErr: est.stdErr, realisation: R, value, text };
}

/**
 * The range Hero's own earlier voluntary action came from, built from the same source as that action (library chart
 * when one covered it, otherwise the same percentile rule decidePreflop uses). Null for a forced post or no action.
 */
export function enteringRange(ctx: PreflopContext, h: HandState, lib: StrategyLibrary | undefined): { range: Range; source: string } | null {
  const players = ctx.counts.dealtIn;
  const heroBehind = ctx.hero.behindPreflop;
  const eff = ctx.effectiveStackBB;
  const fromLib = (scenario: 'rfi' | 'vs-limp' | 'vs-open', actions: ('call' | 'raise' | 'allin')[], extra: Record<string, number> = {}) => {
    if (!lib) return null;
    const m = lib.find({ scenario, players, heroBehind, effStackBB: eff, anteBB: ctx.anteBB, ...extra });
    if (!m) return null;
    const w = lib.classWeights(m, actions);
    return w.size ? { range: rangeFromClasses(w), source: lib.cite(m) } : null;
  };
  const band = (f: number, why: string) => ({ range: rangeFromClassWeights((c) => clamp((f - c.start) / Math.max(1e-9, c.end - c.start), 0, 1)), source: why });
  const own = openFraction(heroBehind, ctx.headsUpTable);
  switch (ctx.heroEntry) {
    case 'rfi': return fromLib('rfi', ['raise', 'allin']) ?? band(own, `heuristic: first-in top ${(100 * own).toFixed(1)}%`);
    case 'iso': {
      const limpers = ctx.sequence.filter((s, i) => s.kind === 'call' && !ctx.sequence.slice(0, i).some((x) => x.kind === 'raise')).length;
      return fromLib('vs-limp', ['raise', 'allin'], { limpers }) ?? band(0.6 * own, `heuristic: isolate top ${(100 * 0.6 * own).toFixed(1)}%`);
    }
    case 'limp': case 'overlimp':
      // decidePreflop's over-limp rule: late position, pairs and suited hands in the top 45% (the only limps it makes).
      return { range: rangeFromClassWeights((c) => ((c.name.length === 2 || c.name.endsWith('s')) && (c.start + c.end) / 2 < 0.45 ? 1 : 0)), source: 'heuristic over-limp rule (pairs and suited hands, top 45%)' };
    case 'call': {
      const opener = ctx.opener;
      const r = opener ? fromLib('vs-open', ['call'], { villainBehind: opener.behindPreflop }) : null;
      return r ?? band(0.3, 'heuristic: flat-call band (top 30%)');
    }
    default: return null;
  }
}

/** Position of a class within a range: 0 at its strongest hand, 1 past its weakest (equity ordering). Null if absent. */
export function rankInRange(r: Range, cls: string): number | null {
  const mass = new Map<string, number>();
  let total = 0;
  for (let k = 0; k < NUM_COMBOS; k++) if (r[k] > 0) { mass.set(COMBO_CLASS[k], (mass.get(COMBO_CLASS[k]) ?? 0) + r[k]); total += r[k]; }
  if (!(mass.get(cls)! > 0) || total <= 0) return null;
  let above = 0;
  for (const c of CLASS_ORDER) {
    if (c.name === cls) return (above + 0.5 * mass.get(cls)!) / total;
    above += mass.get(c.name) ?? 0;
  }
  return null;
}
