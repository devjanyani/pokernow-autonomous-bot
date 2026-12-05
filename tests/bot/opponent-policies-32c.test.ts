// Phase 3.2C: do the benchmark opponents (src/bot/sim/independent.ts) execute their written specifications?
// Implementation correctness only (does the code do what its comment says), not strategic quality. Deterministic
// fixtures for single spots; seeded action-distribution checks for frequencies.
import { describe, expect, it } from 'vitest';
import { CardId, parseCards, Rng, shuffledDeck } from '../../src/bot/cards';
import {
  maniacPolicy, nitPolicy, potOddsCallerPolicy, trapperPolicy, valuePunisherPolicy,
} from '../../src/bot/sim/independent';
import { Policy } from '../../src/bot/sim/table';
import { ActionInput, applyAction, awaitingBoard, createHand, dealBoard, HandState, legalActions, potTotal } from '../../src/bot/table/engine';
import { riverPercentile } from '../../sim/bot/evaluator-diag';

const cardsOf = (s: string): CardId[] => parseCards(s.match(/../g)!.join(' '));
type Step = Omit<ActionInput, 'seat'>;
const hand = (n: number, button = 0): HandState => createHand({
  handId: `p32c-${n}-${button}`, buttonSeat: button, smallBlind: 50, bigBlind: 100,
  seats: Array.from({ length: n }, (_, s) => ({ seat: s, playerId: `p${s}`, stack: 10000 })),
});
function play(h: HandState, steps: Step[], board: CardId[] = []): HandState {
  let bi = 0;
  for (const st of steps) {
    while (awaitingBoard(h)) { const k = h.street === 'preflop' ? 3 : 1; dealBoard(h, board.slice(bi, bi + k)); bi += k; }
    applyAction(h, { seat: h.toAct!, ...st });
  }
  while (awaitingBoard(h) && bi < board.length) { const k = h.street === 'preflop' ? 3 : 1; dealBoard(h, board.slice(bi, bi + k)); bi += k; }
  return h;
}
const act = async (p: Policy, h: HandState, hole: string, seed = 1) => {
  const c = cardsOf(hole) as [CardId, CardId];
  return p.act({ h, seat: h.toAct!, hole: c, la: legalActions(h)!, rng: new Rng(seed) });
};
/** A heads-up limped pot checked to the river; the big blind (first to act postflop) is to act on the river. */
const riverCheckedTo = (board: CardId[]) => play(hand(2, 0), [{ kind: 'call' }, { kind: 'check' }, { kind: 'check' }, { kind: 'check' }, { kind: 'check' }, { kind: 'check' }], board);

/** Random heads-up river spots, checked to the player, with the hand's percentile among all holdings on that board. */
async function riverSample(p: Policy, n: number, seed: number, facingBetFrac = 0): Promise<{ pct: number; kind: string }[]> {
  const rng = new Rng(seed);
  const out: { pct: number; kind: string }[] = [];
  for (let i = 0; i < n; i++) {
    const deck = shuffledDeck(rng);
    const hole = [deck[0], deck[1]] as [CardId, CardId];
    const board = deck.slice(4, 9);
    const h = play(hand(2, 0), [{ kind: 'call' }, { kind: 'check' }, { kind: 'check' }, { kind: 'check' }, { kind: 'check' }, { kind: 'check' }], board);
    expect(h.street).toBe('river');
    if (facingBetFrac > 0) {
      // The big blind checks, the button bets `facingBetFrac` of the pot; the policy is now the big blind facing it.
      applyAction(h, { seat: h.toAct!, kind: 'check' });
      applyAction(h, { seat: h.toAct!, kind: 'bet', to: Math.round(facingBetFrac * potTotal(h)) });
    }
    const a = await p.act({ h, seat: h.toAct!, hole, la: legalActions(h)!, rng: new Rng(seed * 7919 + i) });
    out.push({ pct: riverPercentile(hole, board), kind: a.kind });
  }
  return out;
}
const freq = (xs: { pct: number; kind: string }[], lo: number, hi: number, kinds: string[]) => {
  const b = xs.filter((x) => x.pct >= lo && x.pct < hi);
  return { n: b.length, f: b.length ? b.filter((x) => kinds.includes(x.kind)).length / b.length : NaN };
};

describe('value-punisher (src/bot/sim/independent.ts) follows its specification', () => {
  it('preflop: opens the top ~12% to 2.5bb, isolates a limper with the top 8% to 2bb, 3-bets the top 4% to 1.8x, never limps', async () => {
    const p = valuePunisherPolicy(60);
    // 6-max, button seat 0: UTG (seat 3) is first in.
    expect(await act(p, hand(6), 'AhAs')).toEqual({ kind: 'raise', to: 250 });
    expect(await act(p, hand(6), '7h2c')).toEqual({ kind: 'fold' });
    expect(await act(p, hand(6), 'Th9h')).toEqual({ kind: 'fold' });           // outside 12%, early position: no limp
    const limped = play(hand(6), [{ kind: 'call' }]);                           // UTG limps; HJ to act
    expect(await act(p, limped, 'AhKh')).toEqual({ kind: 'raise', to: 200 });
    expect(await act(p, limped, 'QhJc')).toEqual({ kind: 'fold' });
    const opened = play(hand(6), [{ kind: 'raise', to: 250 }]);                 // UTG opens; HJ to act
    expect(await act(p, opened, 'KhKs')).toEqual({ kind: 'raise', to: 450 });  // 1.8 x 250
    expect(await act(p, opened, 'AhJc')).toEqual({ kind: 'call' });            // top 10%: flat
    expect(await act(p, opened, '9h8h')).toEqual({ kind: 'fold' });
  });

  it('preflop: first-in open frequency over random hands is 12% early and about 15.6% late (the 1.3 factor)', async () => {
    const p = valuePunisherPolicy(60);
    const rng = new Rng(321);
    let early = 0, late = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const d = shuffledDeck(rng);
      const hole = `${'23456789TJQKA'[d[0] >> 2]}${'hdcs'[d[0] & 3]}${'23456789TJQKA'[d[1] >> 2]}${'hdcs'[d[1] & 3]}`;
      if ((await act(p, hand(6), hole)).kind === 'raise') early++;
      const btn = play(hand(6), [{ kind: 'fold' }, { kind: 'fold' }, { kind: 'fold' }]);  // folded to the button
      if ((await act(p, btn, hole)).kind === 'raise') late++;
    }
    expect(early / N).toBeGreaterThan(0.09); expect(early / N).toBeLessThan(0.15);
    expect(late / N).toBeGreaterThan(0.125); expect(late / N).toBeLessThan(0.19);
  });

  it('river checked to: bets 75% of the pot with its strong hands, checks the middle, bluffs the bottom heads-up', async () => {
    const xs = await riverSample(valuePunisherPolicy(160), 500, 11);
    expect(freq(xs, 0.85, 1.01, ['bet']).f).toBeGreaterThan(0.95);
    expect(freq(xs, 0.4, 0.55, ['bet']).f).toBeLessThan(0.05);
    expect(freq(xs, 0, 0.1, ['bet']).f).toBeGreaterThan(0.8);
    // The specification's ratio: about one bluff for every two value bets.
    const bets = xs.filter((x) => x.kind === 'bet');
    const bluffShare = bets.filter((x) => x.pct < 0.4).length / bets.length;
    expect(bluffShare).toBeGreaterThan(0.2); expect(bluffShare).toBeLessThan(0.45);
    const h = riverCheckedTo(cardsOf('2c7d9hJsKd'));
    const a = await act(valuePunisherPolicy(160), h, 'KhKs');
    expect(a).toEqual({ kind: 'bet', to: Math.round(0.75 * potTotal(h)) });
  });

  it('river facing a 75% pot bet: folds weak hands, continues with good ones, raises the best', async () => {
    const xs = await riverSample(valuePunisherPolicy(160), 500, 12, 0.75);
    expect(freq(xs, 0, 0.3, ['fold']).f).toBeGreaterThan(0.95);
    expect(freq(xs, 0.7, 0.85, ['call', 'raise']).f).toBeGreaterThan(0.9);
    expect(freq(xs, 0.93, 1.01, ['raise']).f).toBeGreaterThan(0.9);
  });
});

describe('value-punisher: what the specification implies (strategic property, not an implementation bug)', () => {
  // Its continue bar is a percentile among RANDOM hands, scaled by the price; it never asks what the bettor's line
  // represents. Facing a pot-sized river bet the bar is 0.3 + 0.6 / 3 = 0.5 standing, i.e. roughly every hand above
  // the median of random holdings: it pays off big bets with medium pairs, which is how a loose caller's flopped two
  // pair, trips and straights get paid (reports/PHASE_3_2C_EVALUATOR_VALIDATION.md §3).
  it('calls a pot-sized river bet with most hands above the median of random holdings', async () => {
    const xs = await riverSample(valuePunisherPolicy(160), 600, 21, 1);
    expect(freq(xs, 0.6, 0.8, ['call', 'raise']).f).toBeGreaterThan(0.85);
    expect(freq(xs, 0, 0.35, ['fold']).f).toBeGreaterThan(0.95);
  });

  it('never folds an overpair on a low flop to a 4x check-raise', async () => {
    const p = valuePunisherPolicy(160);
    const h = play(hand(2, 0), [{ kind: 'raise', to: 250 }, { kind: 'call' }], cardsOf('7d5c3h'));
    applyAction(h, { seat: h.toAct!, kind: 'check' });
    applyAction(h, { seat: h.toAct!, kind: 'bet', to: 375 });
    applyAction(h, { seat: h.toAct!, kind: 'raise', to: 1500 });                // the check-raise: 4x
    for (let s = 1; s <= 20; s++) expect((await act(p, h, 'QhQs', s)).kind).not.toBe('fold');
  });
});

describe('the other independent opponents follow their specifications', () => {
  it('nit: tight preflop, and does not pay off a river bet with weak or medium hands', async () => {
    const p = nitPolicy(160);
    expect((await act(p, hand(6), 'AhAs')).kind).toBe('raise');
    expect((await act(p, hand(6), 'KhTc')).kind).toBe('fold');
    const xs = await riverSample(p, 400, 13, 0.75);
    expect(freq(xs, 0, 0.6, ['call', 'raise']).f).toBeLessThan(0.05);
    expect(freq(xs, 0.9, 1.01, ['call', 'raise']).f).toBeGreaterThan(0.9);
  });

  it('pot-odds-caller: calls whenever raw equity beats the price (station), and never bluffs', async () => {
    const p = potOddsCallerPolicy(160);
    const vsHalf = await riverSample(p, 400, 14, 0.5);
    expect(freq(vsHalf, 0.35, 1.01, ['call', 'raise']).f).toBeGreaterThan(0.9);   // price 25%: calls down light
    expect(freq(vsHalf, 0, 0.15, ['fold']).f).toBeGreaterThan(0.9);
    const checked = await riverSample(p, 400, 15);
    expect(freq(checked, 0, 0.6, ['bet']).f).toBe(0);
  });

  it('maniac: bets about 72% of the time when checked to, whatever it holds', async () => {
    const xs = await riverSample(maniacPolicy(80), 400, 16);
    for (const [lo, hi] of [[0, 0.33], [0.33, 0.66], [0.66, 1.01]]) {
      const f = freq(xs, lo, hi, ['bet']).f;
      expect(f).toBeGreaterThan(0.6); expect(f).toBeLessThan(0.84);
    }
  });

  it('trapper: checks a monster on the flop, then raises a bet with it most of the time', async () => {
    const p = trapperPolicy(160);
    const board = cardsOf('AdKc2s');
    const flop = play(hand(2, 0), [{ kind: 'call' }, { kind: 'check' }], board);
    expect(flop.street).toBe('flop');
    for (let s = 1; s <= 20; s++) expect((await act(p, flop, 'AhAs', s)).kind).toBe('check');
    applyAction(flop, { seat: flop.toAct!, kind: 'check' });
    applyAction(flop, { seat: flop.toAct!, kind: 'bet', to: 150 });
    let raises = 0;
    for (let s = 1; s <= 40; s++) if ((await act(p, flop, 'AhAs', s)).kind === 'raise') raises++;
    expect(raises / 40).toBeGreaterThan(0.45); expect(raises / 40).toBeLessThan(0.85);  // spec: 65% on the flop
  });
});
