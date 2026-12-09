// ============================================================
// Phase 3.2G: decision-point counterfactual evaluator (simulator only; evaluation infrastructure).
//
// Estimand (reports/PHASE_3_2G_COUNTERFACTUAL_EVALUATOR.md §1): the LOCAL decision value
//
//   Δ(s; A, B | π, M) = E[ V_A − V_B | public state s, Hero's cards ]
//
// where V_X is Hero's chip result measured FROM the decision point (final stack minus the stack behind at the decision,
// less Hero's share of any rake), after Hero takes action X and every later decision is made by the stated
// continuation policies: π for Hero, the opponent model M for everyone else. The expectation is over the opponents'
// hidden cards (drawn from their posterior given the public history UNDER M), the unseen board and the policies'
// private randomness. It is not whole-strategy bb/100: it ignores how a strategy changes the states it reaches, the
// opponents' adaptation and everything after this hand.
//
// Pieces:
//   DecisionFixture      what was public at the decision (+ Hero's cards and the model state): no deck, no other holes
//   replayFixture        rebuilds the HandState through the rules engine and checks Hero is to act
//   sampleHolding        exact rejection sampler for the hidden holdings: draw every unseen hand uniformly, replay the
//                        public history asking M what each opponent would do, accept only if every action kind matches
//   rollout              plays one branch to the end through the rules engine; returns the incremental value
//   evaluateDecision     paired (common random numbers) or independent estimator, clustered by holding
//
// Nothing here is imported by the extension.
// ============================================================

import { CardId, hashSeed, hashString, Rng } from '../cards';
import { evaluateHand } from '../../core/equity/hand-eval';
import {
  ActionInput, ActionKind, applyAction, awaitingBoard, completeHand, createHand, dealBoard, HandState, IllegalActionError,
  legalActions, potBreakdown, potTotal, seatOf, totalChips, validateAction,
} from '../table/engine';
import { Policy } from './table';

export type Choice = Omit<ActionInput, 'seat'>;

export interface FixtureSeat { seat: number; playerId: string; stack: number }
export interface FixtureConfig { tableSeats: number; buttonSeat: number; smallBlind: number; bigBlind: number; ante?: number; seats: FixtureSeat[] }
export interface FixtureAction { seat: number; kind: ActionKind; to?: number }

/** Everything public at one Hero decision, plus Hero's own cards. Deliberately no deck and no other hole cards. */
export interface DecisionFixture {
  id: string;
  config: FixtureConfig;
  /** Every voluntary action before the decision, in order (the blinds and antes are re-posted by the engine). */
  actions: FixtureAction[];
  /** Board cards revealed so far. */
  board: CardId[];
  heroSeat: number;
  heroHole: [CardId, CardId];
  /** Opponent-model state available at the decision (e.g. the adaptive opponent's fold counts), JSON-serialisable. */
  modelState?: Record<string, unknown>;
  /** Seed the evaluation of this fixture derives its random streams from. */
  seed: number;
  /** What the engine that produced the fixture recommended. */
  source?: { engine: string; kind: ActionKind; to?: number };
}

export const FIXTURE_KEYS = ['id', 'config', 'actions', 'board', 'heroSeat', 'heroHole', 'modelState', 'seed', 'source'] as const;

const FORCED = new Set(['post-sb', 'post-bb', 'post-ante']);

/** Capture a fixture from a live state at Hero's turn. Only public events, the board so far and Hero's cards are kept. */
export function fixtureFromState(id: string, h: HandState, heroSeat: number, heroHole: [CardId, CardId], seed: number, source?: DecisionFixture['source'], modelState?: Record<string, unknown>): DecisionFixture {
  if (h.toAct !== heroSeat) throw new Error(`fixture ${id}: seat ${heroSeat} is not to act`);
  for (const e of h.events) if (e.kind.startsWith('post') && !FORCED.has(e.kind)) throw new Error(`fixture ${id}: unsupported forced post ${e.kind}`);
  if (h.straddle) throw new Error(`fixture ${id}: straddles are not supported`);
  return {
    id,
    config: {
      tableSeats: h.tableSeats, buttonSeat: h.buttonSeat, smallBlind: h.smallBlind, bigBlind: h.bigBlind, ante: h.ante || undefined,
      seats: h.seats.filter((s) => s.dealtIn).map((s) => ({ seat: s.seat, playerId: s.playerId, stack: s.startStack })),
    },
    actions: h.events.filter((e) => !e.kind.startsWith('post')).map((e) => (e.kind === 'bet' || e.kind === 'raise' ? { seat: e.seat, kind: e.kind, to: e.to } : { seat: e.seat, kind: e.kind as ActionKind })),
    board: h.board.slice(),
    heroSeat, heroHole: [heroHole[0], heroHole[1]], seed, source, modelState,
  };
}

/**
 * Integrity check of a fixture: only the allowed fields, the board and Hero's cards distinct and valid, the board size
 * a legal street size, and the replay reaching Hero's decision with exactly that board.
 */
export function checkFixture(fx: DecisionFixture): void {
  for (const k of Object.keys(fx)) if (!(FIXTURE_KEYS as readonly string[]).includes(k)) throw new Error(`fixture ${fx.id}: unexpected field ${k}`);
  const known = [...fx.heroHole, ...fx.board];
  if (new Set(known).size !== known.length || known.some((c) => !(c >= 0 && c < 52 && Number.isInteger(c)))) throw new Error(`fixture ${fx.id}: invalid or duplicate known cards`);
  if (![0, 3, 4, 5].includes(fx.board.length)) throw new Error(`fixture ${fx.id}: board of ${fx.board.length} cards`);
  replayFixture(fx);
}

/** Rebuild the decision state. `handId` sets the policies' per-hand randomness (version 2 hashes it). */
export function replayFixture(fx: DecisionFixture, handId = fx.id, onDecision?: (h: HandState, a: FixtureAction) => boolean): HandState {
  const c = fx.config;
  const h = createHand({
    handId, tableSeats: c.tableSeats, buttonSeat: c.buttonSeat, smallBlind: c.smallBlind, bigBlind: c.bigBlind, ante: c.ante,
    seats: c.seats.map((s) => ({ seat: s.seat, playerId: s.playerId, stack: s.stack })),
  });
  let dealt = 0;
  const deal = () => {
    const n = h.street === 'preflop' ? 3 : 1;
    if (dealt + n > fx.board.length) throw new Error(`fixture ${fx.id}: history needs more board than revealed`);
    dealBoard(h, fx.board.slice(dealt, dealt + n)); dealt += n;
  };
  for (const a of fx.actions) {
    while (awaitingBoard(h)) deal();
    if (h.toAct !== a.seat) throw new Error(`fixture ${fx.id}: seat ${a.seat} acts out of turn (to act ${h.toAct})`);
    if (onDecision && a.seat !== fx.heroSeat && !onDecision(h, a)) return h;
    applyAction(h, { seat: a.seat, kind: a.kind, to: a.to });
  }
  while (awaitingBoard(h) && dealt < fx.board.length) deal();
  if (dealt !== fx.board.length) throw new Error(`fixture ${fx.id}: ${fx.board.length - dealt} board card(s) not reached by the history`);
  if (h.toAct !== fx.heroSeat) throw new Error(`fixture ${fx.id}: Hero (seat ${fx.heroSeat}) is not to act after the replay (to act ${h.toAct})`);
  return h;
}

// ---------- continuation model ----------

export interface Continuation { opponents: Map<number, Policy>; hero: Policy }
/** An explicitly specified continuation: Hero's policy after the decision and the opponent model. */
export interface ContinuationModel { name: string; build(fx: DecisionFixture): Continuation }

function actSync(p: Policy, h: HandState, seat: number, hole: [CardId, CardId], rng: Rng): Choice {
  const r = p.act({ h, seat, hole, la: legalActions(h)!, rng });
  if (r && typeof (r as Promise<Choice>).then === 'function') throw new Error(`policy ${p.name} is asynchronous; the evaluator needs synchronous policies`);
  return r as Choice;
}

// ---------- hidden holdings ----------

export interface Holding {
  /** Sampled hole cards of every opponent dealt in. */
  holes: Map<number, [CardId, CardId]>;
  /** Unseen cards left after Hero's, the board and the sampled holes (the runout is drawn from these). */
  stub: CardId[];
  /** Proposals drawn before one was accepted. */
  attempts: number;
}

export class HistoryImpossibleError extends Error {
  constructor(message: string) { super(message); this.name = 'HistoryImpossibleError'; }
}

const sameKind = (a: ActionKind, b: ActionKind) => a === b || ((a === 'bet' || a === 'raise') && (b === 'bet' || b === 'raise'));

/**
 * Exact draw from the opponents' joint posterior P(holes | public history, M) by rejection: propose every unseen hand
 * uniformly from the cards Hero cannot see, replay the history, and at each opponent action draw that opponent's
 * action from M with fresh randomness; accept only if every action KIND matches the record (bet and raise sizes are
 * taken from the record, so the likelihood is coarsened to the action kind). Hero's own past actions are replayed as
 * recorded. The accepted holding is distributed exactly as the posterior under M (with the kind coarsening).
 */
export function sampleHolding(fx: DecisionFixture, opponents: Map<number, Policy>, rng: Rng, maxAttempts = 200000): Holding {
  const known = new Set<number>([...fx.heroHole, ...fx.board]);
  const unseen: CardId[] = [];
  for (let c = 0; c < 52; c++) if (!known.has(c)) unseen.push(c);
  const others = fx.config.seats.filter((s) => s.seat !== fx.heroSeat).map((s) => s.seat);
  const needsReplay = fx.actions.some((a) => a.seat !== fx.heroSeat);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const d = unseen.slice();
    for (let i = 0; i < 2 * others.length; i++) { const j = i + rng.int(d.length - i); const t = d[i]; d[i] = d[j]; d[j] = t; }
    const holes = new Map<number, [CardId, CardId]>();
    others.forEach((seat, k) => holes.set(seat, [d[2 * k], d[2 * k + 1]]));
    let ok = true;
    if (needsReplay) {
      const condRng = rng.fork(attempt);
      const handId = `${fx.id}#c${rng.int(1 << 30)}`;
      replayFixture(fx, handId, (h, a) => {
        const choice = actSync(opponents.get(a.seat)!, h, a.seat, holes.get(a.seat)!, condRng.fork(a.seat * 1000 + h.events.length));
        if (!sameKind(choice.kind, a.kind)) ok = false;
        return ok;
      });
    }
    if (ok) return { holes, stub: d.slice(2 * others.length), attempts: attempt };
  }
  throw new HistoryImpossibleError(`fixture ${fx.id}: no holding reproduced the history in ${maxAttempts} proposals under this model`);
}

// ---------- one rollout ----------

export interface Rake { pct: number; capBB: number }

export interface RolloutResult {
  /** Hero's chips from the decision point (final stack minus stack behind at the decision, less Hero's rake share). */
  value: number;
  /** Net chips per seat for the whole hand (sums to zero before rake). */
  nets: Map<number, number>;
  rake: number;
  /** Policy outputs the engine rejected (replaced by check / fold); must be 0. */
  illegal: number;
  decisions: number;
  showdown: boolean;
  board: CardId[];
}

/**
 * Play the branch `branch` from the fixture's decision to the end of the hand. `holes` are the opponents' cards,
 * `runout` the future board in order (at least 5 − board cards), `seed` the policies' private randomness and per-hand
 * id: the same arguments give the same result, so two branches sharing them are paired by common random numbers.
 * Opponents never see each other's or Hero's cards, and the runout is dealt card by card only when the engine asks.
 */
export function rollout(fx: DecisionFixture, cont: Continuation, holes: Map<number, [CardId, CardId]>, runout: readonly CardId[], branch: Choice, seed: number, rake?: Rake): RolloutResult {
  const h = replayFixture(fx, `${fx.id}:${seed}`);
  const hero = seatOf(h, fx.heroSeat);
  const stack0 = hero.stack;
  const chips0 = totalChips(h);
  const err = validateAction(h, { seat: fx.heroSeat, ...branch });
  if (err) throw err;
  applyAction(h, { seat: fx.heroSeat, ...branch });
  const allHoles = new Map(holes); allHoles.set(fx.heroSeat, fx.heroHole);
  const base = new Rng(seed);
  let illegal = 0, decisions = 0, ri = 0, guard = 0;
  while (h.phase !== 'complete' && h.phase !== 'showdown') {
    if (++guard > 2000) throw new Error(`rollout ${fx.id}/${seed} did not terminate`);
    if (h.toAct !== null) {
      const seat = h.toAct;
      const p = seat === fx.heroSeat ? cont.hero : cont.opponents.get(seat)!;
      const la = legalActions(h)!;
      let choice: Choice;
      try { choice = actSync(p, h, seat, allHoles.get(seat)!, base.fork(seat * 1000 + h.events.length)); }
      catch (e) { if ((e as Error).message.includes('asynchronous')) throw e; illegal++; choice = { kind: la.canCheck ? 'check' : 'fold' }; }
      let input: ActionInput = { seat, ...choice };
      if (validateAction(h, input)) { illegal++; input = { seat, kind: la.canCheck ? 'check' : 'fold' }; }
      applyAction(h, input);
      decisions++;
    } else if (awaitingBoard(h)) {
      const n = h.street === 'preflop' ? 3 : 1;
      if (ri + n > runout.length) throw new Error(`rollout ${fx.id}: runout too short`);
      dealBoard(h, runout.slice(ri, ri + n)); ri += n;
    } else throw new Error(`rollout ${fx.id}: stuck in ${h.phase}`);
  }
  let showdown = false;
  if (h.phase === 'showdown') {
    showdown = true;
    const live = h.seats.filter((s) => s.dealtIn && !s.folded);
    const rank = new Map(live.map((s) => [s.seat, evaluateHand([...allHoles.get(s.seat)!, ...h.board])]));
    completeHand(h, (seat) => rank.get(seat)!);
  }
  if (Math.abs(totalChips(h) - chips0) > 1e-6) throw new Error(`rollout ${fx.id}/${seed}: chips not conserved`);
  const nets = new Map<number, number>();
  for (const s of h.seats) nets.set(s.seat, s.stack - s.startStack);
  let rakeShare = 0, take = 0;
  if (rake && h.board.length >= 3) {
    // Same rule as the bench's post-hoc rake (sim/bot/v4-bench.ts rakedNet): no flop no drop, the uncalled bet is not
    // raked, the rake is charged to the winners in proportion to their winnings.
    const pot = potTotal(h) - (potBreakdown(h).uncalled?.amount ?? 0);
    take = Math.min(rake.capBB * h.bigBlind, rake.pct * pot);
    let won = 0;
    for (const v of nets.values()) if (v > 0) won += v;
    const mine = nets.get(fx.heroSeat)!;
    if (mine > 0 && won > 0) rakeShare = take * (mine / won);
  }
  return { value: hero.stack - stack0 - rakeShare, nets, rake: take, illegal, decisions, showdown, board: h.board.slice() };
}

/** Draw a runout of `need` cards from the holding's unseen cards (partial Fisher-Yates). */
export function drawRunout(stub: readonly CardId[], need: number, rng: Rng): CardId[] {
  const d = stub.slice();
  for (let i = 0; i < need; i++) { const j = i + rng.int(d.length - i); const t = d[i]; d[i] = d[j]; d[j] = t; }
  return d.slice(0, need);
}

// ---------- estimator ----------

export interface EvalOptions {
  /** Independent hidden holdings (the sampling unit, "clusters"). */
  holdings: number;
  /** Runouts / policy-randomness draws per holding and branch. */
  runouts: number;
  /** 'paired': both branches share holding, runout and policy seeds. 'independent': each branch draws its own. */
  mode: 'paired' | 'independent';
  rake?: Rake;
  maxAttempts?: number;
}

export interface Summary { mean: number; se: number; lo: number; hi: number; n: number; df: number }

export interface EvalResult {
  fixture: string; model: string; mode: EvalOptions['mode']; holdings: number; runouts: number;
  /** In big blinds. */
  a: Summary; b: Summary; diff: Summary;
  /** Per-holding means (bb): A, B and A − B. */
  clusters: { a: number; b: number; d: number }[];
  /** Variance of a single rollout difference ignoring clustering (bb²) and the implied effective sample size. */
  rolloutVar: number; ess: number;
  rollouts: number; illegal: number; meanAttempts: number; ms: number;
}

/** Two-sided 97.5% Student-t quantile (Cornish-Fisher expansion; error < 0.002 for df ≥ 3). */
export function t975(df: number): number {
  const z = 1.959963985;
  if (!Number.isFinite(df) || df > 1e6) return z;
  const z3 = z ** 3, z5 = z ** 5, z7 = z ** 7;
  return z + (z3 + z) / (4 * df) + (5 * z5 + 16 * z3 + 3 * z) / (96 * df ** 2) + (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df ** 3);
}

export function summarize(xs: readonly number[]): Summary {
  const n = xs.length;
  const mean = xs.reduce((s, x) => s + x, 0) / n;
  const v = n > 1 ? xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : NaN;
  const se = Math.sqrt(v / n);
  const t = t975(n - 1);
  return { mean, se, lo: mean - t * se, hi: mean + t * se, n, df: n - 1 };
}

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Estimate Δ = E[V_A − V_B] at the fixture. The unit of inference is the holding: each holding's R rollouts are
 * averaged first (they share the hidden cards and are correlated), and the CI is a Student-t interval over the N
 * holding means. Stream layout (fixed): holding i uses Rng(hash(seed, i, stream)), runout j of it hash(seed, i, j, ...).
 * In paired mode both branches use stream 0 for the holding and the same runout and policy seed; in independent mode
 * branch B uses stream 1 throughout.
 */
export function evaluateDecision(fx: DecisionFixture, model: ContinuationModel, A: Choice, B: Choice, o: EvalOptions, cont = model.build(fx)): EvalResult {
  const t0 = nowMs();
  const bb = fx.config.bigBlind;
  const need = 5 - fx.board.length;
  const clusters: EvalResult['clusters'] = [];
  const singles: number[] = [];
  let illegal = 0, attempts = 0, draws = 0, rollouts = 0;
  const holdingFor = (i: number, stream: number) => { const hd = sampleHolding(fx, cont.opponents, new Rng(hashSeed(fx.seed, hashString(model.name), i, stream)), o.maxAttempts); attempts += hd.attempts; draws++; return hd; };
  const branch = (hd: Holding, i: number, j: number, stream: number, act: Choice) => {
    const rr = new Rng(hashSeed(fx.seed, i, j, 7919, stream));
    const runout = drawRunout(hd.stub, need, rr);
    const r = rollout(fx, cont, hd.holes, runout, act, hashSeed(fx.seed, i, j, 104729, stream), o.rake);
    illegal += r.illegal; rollouts++;
    return r.value / bb;
  };
  for (let i = 0; i < o.holdings; i++) {
    const hA = holdingFor(i, 0);
    const hB = o.mode === 'paired' ? hA : holdingFor(i, 1);
    let sa = 0, sb = 0;
    for (let j = 0; j < o.runouts; j++) {
      const va = branch(hA, i, j, 0, A);
      const vb = branch(hB, i, j, o.mode === 'paired' ? 0 : 1, B);
      sa += va; sb += vb; singles.push(va - vb);
    }
    clusters.push({ a: sa / o.runouts, b: sb / o.runouts, d: (sa - sb) / o.runouts });
  }
  const diff = summarize(clusters.map((c) => c.d));
  const m = singles.reduce((s, x) => s + x, 0) / singles.length;
  const rolloutVar = singles.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, singles.length - 1);
  return {
    fixture: fx.id, model: model.name, mode: o.mode, holdings: o.holdings, runouts: o.runouts,
    a: summarize(clusters.map((c) => c.a)), b: summarize(clusters.map((c) => c.b)), diff, clusters,
    rolloutVar, ess: diff.se > 0 ? rolloutVar / diff.se ** 2 : Infinity,
    rollouts, illegal, meanAttempts: attempts / Math.max(1, draws), ms: nowMs() - t0,
  };
}

/** Is the action legal at the fixture's decision? (For choosing comparison actions.) */
export function legalAt(fx: DecisionFixture, c: Choice): IllegalActionError | null {
  return validateAction(replayFixture(fx), { seat: fx.heroSeat, ...c });
}
