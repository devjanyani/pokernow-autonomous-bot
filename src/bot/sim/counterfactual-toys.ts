// ============================================================
// Phase 3.2G: analytically solvable toy decisions for the counterfactual evaluator (simulator only).
//
// Each toy is a heads-up hand with a deterministic villain whose behaviour depends only on its own cards and the
// public state, so the exact local values can be computed by direct enumeration (pot arithmetic and hand comparison
// written out here, independent of the rules engine's pot settlement):
//
//   river-value   Hero has 65% showdown equity against the villain's range, but a bet is called only by better
//                 hands: checking is worth more than betting (more raw equity does not make the bet right).
//   river-bluff   Hero has 0% equity; a bet folds out most of the range: betting beats checking.
//   flop-shove    Shove versus check-down on the flop, over all 990 turn-and-river runouts.
//   preflop-shove Shove versus fold preflop; the villain calls only with AA or KK; exact over all 1,712,304 boards.
//
// Nothing here is imported by the extension.
// ============================================================

import { CardId, handClass, parseCards } from '../cards';
import { evaluateHand } from '../../core/equity/hand-eval';
import { applyAction, awaitingBoard, createHand, dealBoard, HandState } from '../table/engine';
import { Choice, ContinuationModel, DecisionFixture, fixtureFromState } from './counterfactual';
import { Policy } from './table';

export interface ToyVillainSpec {
  /** Classes the villain limps (preflop, unopened) with; it folds the rest. */
  limp: Set<string>;
  /** Classes it calls a preflop raise or shove with. */
  callRaise: Set<string>;
  /** Postflop, facing a bet: call iff this returns true (own cards and board only). */
  callBet: (hole: [CardId, CardId], board: readonly CardId[]) => boolean;
}

export function toyVillain(s: ToyVillainSpec): Policy {
  return {
    name: 'toy-villain',
    act({ h, hole, la }) {
      const cls = handClass(hole[0], hole[1]);
      if (h.street === 'preflop') {
        if (h.raisesThisStreet === 0) return la.canCheck ? { kind: 'check' } : s.limp.has(cls) ? { kind: 'call' } : { kind: 'fold' };
        return s.callRaise.has(cls) && la.canCall ? { kind: 'call' } : { kind: 'fold' };
      }
      if (la.canCheck) return { kind: 'check' };
      return s.callBet(hole, h.board) ? { kind: 'call' } : { kind: 'fold' };
    },
  };
}
/** Hero's toy continuation: check whenever possible, otherwise fold (never reached in these toys after a bet). */
export const toyHero = (): Policy => ({ name: 'toy-hero', act: ({ la }) => ({ kind: la.canCheck ? 'check' : 'fold' }) });

export const toyModel = (spec: ToyVillainSpec, name = 'toy'): ContinuationModel => ({
  name, build: (fx) => ({ opponents: new Map(fx.config.seats.filter((x) => x.seat !== fx.heroSeat).map((x) => [x.seat, toyVillain(spec)])), hero: toyHero() }),
});

const classes = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
const holdsKing = (hole: [CardId, CardId]) => (hole[0] >> 2) === 11 || (hole[1] >> 2) === 11;

/** Heads-up: seat 0 = button / small blind (villain unless Hero is seat 0), seat 1 = big blind. */
function headsUp(stack: number, heroSeat: number): HandState {
  return createHand({ handId: 'toy', tableSeats: 2, buttonSeat: 0, smallBlind: 50, bigBlind: 100, seats: [{ seat: 0, playerId: heroSeat === 0 ? 'hero' : 'villain', stack }, { seat: 1, playerId: heroSeat === 1 ? 'hero' : 'villain', stack }] });
}
function limpedTo(street: 'flop' | 'river', board: CardId[], stack: number): HandState {
  const h = headsUp(stack, 1);
  applyAction(h, { seat: 0, kind: 'call' }); applyAction(h, { seat: 1, kind: 'check' });
  dealBoard(h, board.slice(0, 3));
  if (street === 'river') {
    for (const c of [board[3], board[4]]) { applyAction(h, { seat: 1, kind: 'check' }); applyAction(h, { seat: 0, kind: 'check' }); if (awaitingBoard(h)) dealBoard(h, [c]); }
  }
  return h;
}

export interface Toy { id: string; fx: DecisionFixture; spec: ToyVillainSpec; model: ContinuationModel; actions: { label: string; c: Choice }[]; heroEquity: number }

const RIVER_BOARD = 'Kh 8d 4c 2s 9h';
const RIVER_RANGE = 'AKo AKs KQs KQo QQ JJ TT A9s A9o';

export function toyRiver(kind: 'value' | 'bluff'): Toy {
  const board = parseCards(RIVER_BOARD);
  const hole = parseCards(kind === 'value' ? 'Ks 5s' : '7s 6s') as [CardId, CardId];
  const spec: ToyVillainSpec = { limp: classes(RIVER_RANGE), callRaise: new Set(), callBet: (hc) => holdsKing(hc) };
  const fx = fixtureFromState(`toy-river-${kind}`, limpedTo('river', board, 10000), 1, hole, 7001 + (kind === 'value' ? 0 : 1));
  return { id: `river-${kind}`, fx, spec, model: toyModel(spec, `toy-river-${kind}`), actions: [{ label: 'check', c: { kind: 'check' } }, { label: 'bet 150', c: { kind: 'bet', to: 150 } }], heroEquity: NaN };
}

export function toyFlopShove(): Toy {
  const board = parseCards('9c 5h 2d');
  const hole = parseCards('Ad 9d') as [CardId, CardId];
  const spec: ToyVillainSpec = {
    limp: classes('TT JJ QQ 55 22 87s 76s A5s KQo'), callRaise: new Set(),
    callBet: (hc) => ['TT', 'JJ', 'QQ', '55', '22'].includes(handClass(hc[0], hc[1])),
  };
  const fx = fixtureFromState('toy-flop-shove', limpedTo('flop', board, 2000), 1, hole, 7003);
  return { id: 'flop-shove', fx, spec, model: toyModel(spec, 'toy-flop-shove'), actions: [{ label: 'check', c: { kind: 'check' } }, { label: 'shove', c: { kind: 'bet', to: 1900 } }], heroEquity: NaN };
}

export function toyPreflopShove(): Toy {
  const hole = parseCards('9s 8s') as [CardId, CardId];
  const spec: ToyVillainSpec = { limp: new Set(), callRaise: classes('AA KK'), callBet: () => false };
  const fx = fixtureFromState('toy-preflop-shove', headsUp(2000, 0), 0, hole, 7004);
  return { id: 'preflop-shove', fx, spec, model: toyModel(spec, 'toy-preflop-shove'), actions: [{ label: 'fold', c: { kind: 'fold' } }, { label: 'shove', c: { kind: 'raise', to: 2000 } }], heroEquity: NaN };
}

// ---------- exact values (independent arithmetic) ----------

function villainCombos(dead: readonly CardId[], ok: (hc: [CardId, CardId]) => boolean): [CardId, CardId][] {
  const d = new Set(dead);
  const out: [CardId, CardId][] = [];
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) if (!d.has(a) && !d.has(b) && ok([a, b])) out.push([a, b]);
  return out;
}
const cmp = (hero: CardId[], vil: CardId[]) => Math.sign(evaluateHand(hero) - evaluateHand(vil));

/** Exact EV (chips from the decision) of each listed action, the villain's range size and Hero's raw showdown equity. */
export function exactToy(t: Toy): { ev: Record<string, number>; combos: number; equity: number } {
  const fx = t.fx; const hero = fx.heroHole; const board = fx.board;
  if (t.id.startsWith('river')) {
    const V = villainCombos([...hero, ...board], (hc) => t.spec.limp.has(handClass(hc[0], hc[1])));
    let chk = 0, bet = 0, eq = 0;
    const b = 150;
    for (const v of V) {
      const r = cmp([...hero, ...board], [...v, ...board]);
      const sd = r > 0 ? 200 : r === 0 ? 100 : 0;
      eq += r > 0 ? 1 : r === 0 ? 0.5 : 0;
      chk += sd;
      bet += t.spec.callBet(v, board) ? (r > 0 ? 200 + b : r === 0 ? 100 : -b) : 200;
    }
    return { ev: { check: chk / V.length, 'bet 150': bet / V.length }, combos: V.length, equity: eq / V.length };
  }
  if (t.id === 'flop-shove') {
    const V = villainCombos([...hero, ...board], (hc) => t.spec.limp.has(handClass(hc[0], hc[1])));
    const S = 1900;
    let chk = 0, sh = 0, eq = 0;
    for (const v of V) {
      const dead = new Set([...hero, ...board, ...v]);
      const rest: CardId[] = []; for (let c = 0; c < 52; c++) if (!dead.has(c)) rest.push(c);
      let w = 0, n = 0;
      for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
        const bd = [...board, rest[i], rest[j]];
        const r = cmp([...hero, ...bd], [...v, ...bd]);
        w += r > 0 ? 1 : r === 0 ? 0.5 : 0; n++;
      }
      const e = w / n; eq += e;
      chk += 200 * e;
      sh += t.spec.callBet(v, board) ? e * (4000) - S : 200;
    }
    return { ev: { check: chk / V.length, shove: sh / V.length }, combos: V.length, equity: eq / V.length };
  }
  // preflop-shove: villain's hand is uniform over all unseen combos (it has not acted); it calls with callRaise only.
  const all = villainCombos(hero, () => true);
  const callers = all.filter((v) => t.spec.callRaise.has(handClass(v[0], v[1])));
  let callEv = 0;
  for (const v of callers) {
    const dead = new Set([...hero, ...v]);
    const rest: CardId[] = []; for (let c = 0; c < 52; c++) if (!dead.has(c)) rest.push(c);
    let w = 0, n = 0;
    const hb = [hero[0], hero[1], 0, 0, 0, 0, 0], vb = [v[0], v[1], 0, 0, 0, 0, 0];
    const m = rest.length;
    for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) for (let c = b + 1; c < m; c++) for (let d = c + 1; d < m; d++) for (let e = d + 1; e < m; e++) {
      hb[2] = vb[2] = rest[a]; hb[3] = vb[3] = rest[b]; hb[4] = vb[4] = rest[c]; hb[5] = vb[5] = rest[d]; hb[6] = vb[6] = rest[e];
      const x = evaluateHand(hb), y = evaluateHand(vb);
      w += x > y ? 1 : x === y ? 0.5 : 0; n++;
    }
    // Called all-in for 2000 each: Hero's chips from the decision (1950 behind) are 4000·equity − 1950.
    callEv += 4000 * (w / n) - 1950;
  }
  // A fold by the villain returns Hero's uncalled chips and wins the 150 pot: +150 from the decision.
  const shove = (callEv + 150 * (all.length - callers.length)) / all.length;
  return { ev: { fold: 0, shove }, combos: all.length, equity: NaN };
}
