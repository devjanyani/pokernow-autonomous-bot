// ============================================================
// Phase 3.2F: an adaptive preflop opponent for the simulator (evaluator development; NOT a production strategy).
//
// `adaptivePolicy` is the version 2 bot, unchanged, except for two preflop overrides that exploit OBSERVED folding:
//   - steal: in an unopened pot from CO / BTN / SB, a hand v2 folds is opened when the players behind are credibly
//     over-folding to opens and the steal is profitable at a conservative fold estimate;
//   - 3-bet: facing a single open (no callers), a hand v2 folds or calls is 3-bet when the opener credibly over-folds
//     to 3-bets and the players still to act are not sticky.
// Everything else (other preflop spots, all postflop play) is version 2.
//
// Information: the profile is built in observe() from the PUBLIC action sequence of completed hands, keyed by the
// public player id. Showdown reveals are ignored, the policy never sees another player's hole cards, future board
// cards, or which program a player runs. Decisions read only the current public hand state, Hero's own cards and the
// legal actions. Deterministic: no random draw is added (v2 keeps its own seeded randomness).
// The frozen specification and its justification: reports/PHASE_3_2F_ADAPTIVE_OPPONENT.md §1-3.
// ============================================================

import { handClass } from '../cards';
import { classPercentile } from '../ranges/range';
import { clampRaiseTo, HandState, potTotal } from '../table/engine';
import { botPolicy, BotPolicy } from './policies';
import { Policy, PolicyView } from './table';

/** Frozen parameters (spec §1). Prior means come from the v2-pool calibration run (spec §3), not from any control. */
export const ADAPTIVE_SPEC = {
  /** Population prior mean of folding to a single open, by the defender's position bucket. */
  priorFoldToOpen: { BB: 0.57, other: 0.81 },
  /** Population prior mean of an opener folding to a 3-bet. */
  priorFoldTo3Bet: 0.54,
  /** Prior strength (pseudo-opportunities). */
  alphaOpen: 20,
  alpha3Bet: 10,
  /** Minimum eligible opportunities before a statistic can be called credible. */
  minOpen: 15,
  min3Bet: 10,
  /** One-sided z for the lower credible bound (95%). */
  z: 1.645,
  /** Positions allowed to steal, by chart6 label, and the widest hand percentile each may steal with. */
  stealMaxPct: { CO: 0.45, BTN: 0.7, SB: 0.85 } as Record<string, number>,
  /** Open sizes (bb): CO / BTN, SB. */
  openBB: { IP: 2.5, SB: 3 },
  /** 3-bet multiples of the open: in position, out of position (blinds). Widest hand percentile for an added 3-bet. */
  threeBetMult: { IP: 3, OOP: 4 },
  threeBetMaxPct: 0.4,
  /** Hand cost when the steal is played against: c = costBase + costSlope × percentile (0 = best hand). */
  costBase: 0.55,
  costSlope: 0.45,
  /** Required EV margin over zero, bb. */
  marginBB: 0.1,
  /** Smallest effective stack (bb) for an adaptive steal / 3-bet. */
  minEffStealBB: 15,
  minEff3BetBB: 40,
} as const;

export type Bucket = 'BB' | 'other';
export interface Counts { n: number; f: number }
export interface PlayerProfile { open: Record<Bucket, Counts>; threeBet: Counts }
export interface Opportunity { playerId: string; kind: 'open' | '3bet'; bucket: Bucket; folded: boolean }

/** Eligible preflop opportunities in a completed (or partial) hand, from its public action sequence only. */
export function preflopOpportunities(h: HandState): Opportunity[] {
  const out: Opportunity[] = [];
  const bySeat = new Map(h.seats.map((s) => [s.seat, s]));
  let raises = 0, limped = false, callersSinceRaise = 0, opener = -1, openerDecisionsAfter3Bet = 0;
  const acted = new Set<number>();
  for (const e of h.events) {
    if (e.street !== 'preflop' || e.kind.startsWith('post')) continue;
    const s = bySeat.get(e.seat);
    if (!s) continue;
    const bucket: Bucket = s.pos?.isBigBlind ? 'BB' : 'other';
    if (raises === 1 && !limped && callersSinceRaise === 0 && !acted.has(e.seat) && e.seat !== opener) {
      out.push({ playerId: s.playerId, kind: 'open', bucket, folded: e.kind === 'fold' });
    }
    if (raises === 2 && e.seat === opener && openerDecisionsAfter3Bet === 0 && opener >= 0) {
      openerDecisionsAfter3Bet++;
      out.push({ playerId: s.playerId, kind: '3bet', bucket, folded: e.kind === 'fold' });
    }
    if (e.kind === 'raise' || e.kind === 'bet') {
      raises++;
      callersSinceRaise = 0;
      if (raises === 1) opener = limped ? -1 : e.seat;
    } else if (e.kind === 'call') {
      if (raises === 0) limped = true; else callersSinceRaise++;
    }
    acted.add(e.seat);
  }
  return out;
}

/** Posterior mean and lower 95% credible bound (normal approximation to the Beta posterior). */
export function posterior(c: Counts, prior: number, alpha: number, z: number = ADAPTIVE_SPEC.z): { mean: number; lb: number } {
  const a = alpha * prior + c.f, b = alpha * (1 - prior) + (c.n - c.f);
  const mean = a / (a + b);
  return { mean, lb: mean - z * Math.sqrt((mean * (1 - mean)) / (a + b + 1)) };
}

const emptyProfile = (): PlayerProfile => ({ open: { BB: { n: 0, f: 0 }, other: { n: 0, f: 0 } }, threeBet: { n: 0, f: 0 } });

/**
 * Conservative fold probability of one player facing an open (or a 3-bet when `threeBet`). Credible over-folders
 * (enough opportunities and a lower bound above the prior) count at their LOWER bound; everyone else at most at the
 * prior: a player is never credited with folding more than the population without evidence.
 */
export function foldEstimate(p: PlayerProfile | undefined, bucket: Bucket, threeBet = false): { g: number; credible: boolean; n: number } {
  const S = ADAPTIVE_SPEC;
  const c = threeBet ? (p?.threeBet ?? { n: 0, f: 0 }) : (p?.open[bucket] ?? { n: 0, f: 0 });
  const prior = threeBet ? S.priorFoldTo3Bet : S.priorFoldToOpen[bucket];
  const post = posterior(c, prior, threeBet ? S.alpha3Bet : S.alphaOpen);
  const credible = c.n >= (threeBet ? S.min3Bet : S.minOpen) && post.lb > prior;
  return { g: credible ? post.lb : Math.min(post.mean, prior), credible, n: c.n };
}

export interface AdaptiveStats {
  /** Spots where an override was considered (v2 folded, or folded / called facing an open), and taken. */
  stealSpots: number; steals: number; threeBetSpots: number; threeBets: number;
  /** Overrides by the player(s) credited as over-folding. */
  byTarget: Record<string, number>;
  /** The first time each player was found credibly over-folding to opens: hands observed, opportunities, folds. */
  firstFlag: Record<string, { hands: number; n: number; f: number }>;
  hands: number;
}

export interface AdaptiveDecision { kind: 'steal' | '3bet'; to: number; p: number; ev: number; targets: string[] }

/**
 * The adaptive override for one preflop decision, or null to keep version 2's action. Pure: reads the public hand
 * state, Hero's seat and cards, the legal actions, v2's chosen action and the profiles.
 */
export function adaptiveOverride(v: Pick<PolicyView, 'h' | 'seat' | 'hole' | 'la'>, v2Action: string, profiles: ReadonlyMap<string, PlayerProfile>): AdaptiveDecision | null {
  const S = ADAPTIVE_SPEC;
  const { h, seat, la } = v;
  if (h.street !== 'preflop' || !la.canRaise) return null;
  const me = h.seats.find((s) => s.seat === seat)!;
  const bb = h.bigBlind;
  const pct = classPercentile(handClass(v.hole[0], v.hole[1]));
  const vol = h.events.filter((e) => e.street === 'preflop' && !e.kind.startsWith('post'));
  if (vol.some((e) => e.seat === seat)) return null;                       // only Hero's first decision
  const live = h.seats.filter((s) => s.dealtIn && !s.folded && s.seat !== seat);
  const behind = live.filter((s) => (s.pos?.preflopOrder ?? -1) > (me.pos?.preflopOrder ?? 99));
  const effBB = Math.min(me.stack + me.streetCommit, Math.max(0, ...live.map((s) => s.stack + s.streetCommit))) / bb;
  const pot = potTotal(h);

  // Steal: unopened, no limpers, v2 folds, steal position.
  const limped = vol.some((e) => e.kind === 'call');
  if (h.raisesThisStreet === 0 && !limped && v2Action === 'fold') {
    const pos = me.pos?.chart6 ?? '';
    const maxPct = S.stealMaxPct[pos];
    if (maxPct === undefined || pct > maxPct || effBB < S.minEffStealBB) return null;
    const ests = behind.map((s) => ({ id: s.playerId, ...foldEstimate(profiles.get(s.playerId), s.pos?.isBigBlind ? 'BB' : 'other') }));
    if (!ests.some((x) => x.credible)) return null;
    const p = ests.reduce((a, x) => a * x.g, 1);
    const to = clampRaiseTo(la, (pos === 'SB' ? S.openBB.SB : S.openBB.IP) * bb);
    if (to === null || to >= la.maxRaiseTo) return null;
    const risk = to - me.streetCommit;
    const ev = (p * pot - (1 - p) * risk * (S.costBase + S.costSlope * pct)) / bb;
    return ev > S.marginBB ? { kind: 'steal', to, p, ev, targets: ests.filter((x) => x.credible).map((x) => x.id) } : null;
  }

  // 3-bet: one open, no limpers before it, no callers after it, v2 folds or calls.
  if (h.raisesThisStreet === 1 && (v2Action === 'fold' || v2Action === 'call') && pct <= S.threeBetMaxPct && effBB >= S.minEff3BetBB) {
    const openIdx = vol.findIndex((e) => e.kind === 'raise' || e.kind === 'bet');
    if (openIdx < 0 || vol.slice(0, openIdx).some((e) => e.kind === 'call') || vol.slice(openIdx + 1).some((e) => e.kind === 'call')) return null;
    const opener = h.seats.find((s) => s.seat === vol[openIdx].seat)!;
    const o = foldEstimate(profiles.get(opener.playerId), 'other', true);
    if (!o.credible) return null;
    const others = behind.map((s) => foldEstimate(profiles.get(s.playerId), s.pos?.isBigBlind ? 'BB' : 'other'));
    const p = others.reduce((a, x) => a * x.g, o.g);
    const oop = !!(me.pos?.isSmallBlind || me.pos?.isBigBlind);
    const to = clampRaiseTo(la, h.currentBet * (oop ? S.threeBetMult.OOP : S.threeBetMult.IP));
    if (to === null || to >= la.maxRaiseTo) return null;
    const risk = to - me.streetCommit;
    const ev = (p * pot - (1 - p) * risk * (S.costBase + S.costSlope * pct)) / bb;
    return ev > S.marginBB ? { kind: '3bet', to, p, ev, targets: [opener.playerId] } : null;
  }
  return null;
}

export interface AdaptivePolicy extends Policy { bot: BotPolicy; profiles: Map<string, PlayerProfile>; stats: AdaptiveStats }

/** Live instances, for simulator diagnostics only (sim/bot/f32-pilot.ts). */
export const ADAPTIVE_REGISTRY: AdaptivePolicy[] = [];

export function adaptivePolicy(opts: { seed: number; samples: number; name?: string }): AdaptivePolicy {
  const bot = botPolicy({ engine: 'v2', seed: opts.seed, samples: opts.samples, name: opts.name ?? 'bot-v2-adapt' });
  const profiles = new Map<string, PlayerProfile>();
  const stats: AdaptiveStats = { stealSpots: 0, steals: 0, threeBetSpots: 0, threeBets: 0, byTarget: {}, firstFlag: {}, hands: 0 };
  let selfId: string | null = null;
  const p: AdaptivePolicy = {
    name: opts.name ?? 'bot-v2-adapt', bot, profiles, stats,
    act(v) {
      selfId = v.h.seats.find((s) => s.seat === v.seat)!.playerId;
      const d = bot.agent.decideSync(v.h, v.seat, v.hole, opts.samples);
      if (v.h.street === 'preflop') {
        const vol = v.h.events.filter((e) => e.street === 'preflop' && !e.kind.startsWith('post'));
        if (!vol.some((e) => e.seat === v.seat)) {
          if (v.h.raisesThisStreet === 0 && d.action === 'fold') stats.stealSpots++;
          if (v.h.raisesThisStreet === 1 && (d.action === 'fold' || d.action === 'call')) stats.threeBetSpots++;
        }
        const o = adaptiveOverride(v, d.action, profiles);
        if (o) {
          if (o.kind === 'steal') stats.steals++; else stats.threeBets++;
          for (const t of o.targets) stats.byTarget[t] = (stats.byTarget[t] ?? 0) + 1;
          return { kind: v.la.raiseKind, to: o.to };
        }
      }
      return { kind: d.action, to: d.to };
    },
    observe(h, reveals) {
      bot.observe?.(h, reveals);
      stats.hands++;
      for (const o of preflopOpportunities(h)) {
        if (o.playerId === selfId) continue;
        const pr = profiles.get(o.playerId) ?? emptyProfile();
        profiles.set(o.playerId, pr);
        const c = o.kind === 'open' ? pr.open[o.bucket] : pr.threeBet;
        c.n++; if (o.folded) c.f++;
        if (o.kind === 'open' && !stats.firstFlag[o.playerId] && foldEstimate(pr, o.bucket).credible) stats.firstFlag[o.playerId] = { hands: stats.hands, n: c.n, f: c.f };
      }
    },
  };
  ADAPTIVE_REGISTRY.push(p);
  return p;
}
