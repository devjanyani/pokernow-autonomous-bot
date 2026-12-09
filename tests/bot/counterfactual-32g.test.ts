// Phase 3.2G: correctness of the decision-point counterfactual evaluator (src/bot/sim/counterfactual.ts).
// reports/PHASE_3_2G_COUNTERFACTUAL_EVALUATOR.md §3-§4.
import { describe, expect, it } from 'vitest';
import { CardId, handClass, parseCards } from '../../src/bot/cards';
import { applyAction, createHand, HandState, IllegalActionError } from '../../src/bot/table/engine';
import {
  checkFixture, ContinuationModel, DecisionFixture, drawRunout, evaluateDecision, FIXTURE_KEYS, fixtureFromState, HistoryImpossibleError,
  rollout, sampleHolding, summarize, t975,
} from '../../src/bot/sim/counterfactual';
import { v2Model } from '../../src/bot/sim/counterfactual-models';
import { exactToy, toyFlopShove, toyPreflopShove, toyRiver } from '../../src/bot/sim/counterfactual-toys';
import { Policy, PolicyView } from '../../src/bot/sim/table';
import { Rng } from '../../src/bot/cards';

const C = (s: string) => parseCards(s);
const hole = (s: string) => C(s) as [CardId, CardId];
const checkCall: Policy = { name: 'check-call', act: ({ la }) => ({ kind: la.canCheck ? 'check' : la.canCall ? 'call' : 'fold' }) };
const checkFold: Policy = { name: 'check-fold', act: ({ la }) => ({ kind: la.canCheck ? 'check' : 'fold' }) };
const fixedModel = (opp: Policy, hero: Policy = checkCall): ContinuationModel => ({ name: 'fixed', build: (fx) => ({ opponents: new Map(fx.config.seats.filter((s) => s.seat !== fx.heroSeat).map((s) => [s.seat, opp])), hero }) });

function fixture(id: string, n: number, button: number, stacks: number[], heroSeat: number, heroCards: string, steps: (h: HandState) => void): DecisionFixture {
  const h = createHand({ handId: id, tableSeats: n, buttonSeat: button, smallBlind: 50, bigBlind: 100, seats: stacks.map((stack, seat) => ({ seat, playerId: seat === heroSeat ? 'hero' : `p${seat}`, stack })) });
  steps(h);
  return fixtureFromState(id, h, heroSeat, hole(heroCards), 12345);
}
/** Heads-up, Hero in the big blind (seat 1) facing a raise to `to` by the button (seat 0). */
const huFacingRaise = (to: number, rake = false) => fixture(`hu-raise-${to}-${rake}`, 2, 0, [10000, 10000], 1, 'Ah Kh', (h) => applyAction(h, { seat: 0, kind: 'raise', to }));

describe('accounting from the decision point', () => {
  it('fold is worth exactly zero, whatever Hero already invested (investments are sunk)', () => {
    const fx3 = fixture('sunk', 6, 3, Array(6).fill(10000), 0, 'Qs Jd', (h) => {
      // Hero UTG opens to 250, everyone folds to the BB, who 3-bets to 900; Hero faces the 3-bet with 250 invested.
      applyAction(h, { seat: 0, kind: 'raise', to: 250 }); for (const s of [1, 2, 3, 4]) applyAction(h, { seat: s, kind: 'fold' }); applyAction(h, { seat: 5, kind: 'raise', to: 900 });
    });
    const m = v2Model();
    for (let i = 0; i < 5; i++) {
      const hd = sampleHolding(fx3, m.build(fx3).opponents, new Rng(i));
      const r = rollout(fx3, m.build(fx3), hd.holes, drawRunout(hd.stub, 5, new Rng(99 + i)), { kind: 'fold' }, 7 + i);
      expect(r.value).toBe(0);
      expect(r.nets.get(0)).toBe(-250);                                  // the whole-hand net still shows the sunk 250
    }
  });
  it('an incremental call is counted once: win = pot − call, loss = −call, tie = half pot − call', () => {
    const fx = huFacingRaise(300);
    const cont = fixedModel(checkCall).build(fx);
    const runout = C('2c 7d 9s 3h 4c');
    const win = rollout(fx, cont, new Map([[0, hole('Qs Jd')]]), runout, { kind: 'call' }, 1);
    const lose = rollout(fx, cont, new Map([[0, hole('9h 9d')]]), runout, { kind: 'call' }, 1);
    const tie = rollout(fx, cont, new Map([[0, hole('Ad Kd')]]), runout, { kind: 'call' }, 1);
    expect([win.value, lose.value, tie.value]).toEqual([600 - 200, -200, 300 - 200]);
    for (const r of [win, lose, tie]) expect([...r.nets.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });
  it('side pots and all-ins: a short all-in wins the main pot, Hero the side pot', () => {
    // Three-handed, button 0 (Hero, 10000), SB 1 (10000), BB 2 (500). Hero first to act, raises to 2000.
    const fx = fixture('side', 3, 0, [10000, 10000, 500], 0, 'Kh Kd', () => undefined);
    const cont = fixedModel(checkCall).build(fx);
    const r = rollout(fx, cont, new Map([[1, hole('7c 2d')], [2, hole('As Ac')]]), C('Qh 8s 5d 3c Jh'), { kind: 'raise', to: 2000 }, 3);
    // main pot 3 × 500 to the short stack; side pot 2 × 1500 to Hero; Hero invested 2000 from the decision.
    expect(r.value).toBe(3000 - 2000);
    expect(r.nets.get(2)).toBe(1500 - 500);
    expect(r.nets.get(1)).toBe(-2000);
    expect([...r.nets.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });
  it('rake: no flop no drop, otherwise min(5%, 3bb) charged to the winner; a fold still scores zero', () => {
    const t = toyRiver('value');
    const cont = t.model.build(t.fx);
    const v = new Map([[0, hole('Qd Qc')]]);
    const rake = { pct: 0.05, capBB: 3 };
    expect(rollout(t.fx, cont, v, [], { kind: 'check' }, 1, rake).value).toBe(200 - 10);
    expect(rollout(t.fx, cont, v, [], { kind: 'check' }, 1).value).toBe(200);
    expect(rollout(t.fx, cont, v, [], { kind: 'fold' }, 1, rake).value).toBe(0);
    const p = toyPreflopShove();
    const r = rollout(p.fx, p.model.build(p.fx), new Map([[1, hole('7c 2d')]]), C('2c 3c 4c 5c 6c'), { kind: 'raise', to: 2000 }, 1, rake);
    expect(r.value).toBe(150);                                           // villain folds preflop: no rake
    expect(r.rake).toBe(0);
  });
  it('legal raises only: an under-minimum or wrong-kind branch is rejected; legal sizes are accepted', () => {
    const fx = huFacingRaise(300);
    const cont = fixedModel(checkCall).build(fx);
    const v = new Map([[0, hole('Qs Jd')]]);
    const run = C('2c 7d 9s 3h 4c');
    expect(() => rollout(fx, cont, v, run, { kind: 'raise', to: 400 }, 1)).toThrow(IllegalActionError);   // min is 500
    expect(() => rollout(fx, cont, v, run, { kind: 'bet', to: 600 }, 1)).toThrow(IllegalActionError);
    expect(() => rollout(fx, cont, v, run, { kind: 'raise', to: 20000 }, 1)).toThrow(IllegalActionError);
    expect(rollout(fx, cont, v, run, { kind: 'raise', to: 500 }, 1).illegal).toBe(0);
    expect(rollout(fx, cont, v, run, { kind: 'raise', to: 10000 }, 1).illegal).toBe(0);
  });
  it('multiway continuation with version 2 everywhere: chips conserved, every action legal, nets sum to zero', () => {
    const fx = fixture('multi', 6, 3, Array(6).fill(10000), 0, 'Ts 9s', () => undefined);
    const m = v2Model(); const cont = m.build(fx);
    let decisions = 0;
    for (let i = 0; i < 6; i++) {
      const hd = sampleHolding(fx, cont.opponents, new Rng(40 + i));
      for (const b of [{ kind: 'raise' as const, to: 250 }, { kind: 'call' as const }]) {
        const r = rollout(fx, cont, hd.holes, drawRunout(hd.stub, 5, new Rng(i)), b, 900 + i);
        expect(r.illegal).toBe(0);
        expect(Math.abs([...r.nets.values()].reduce((a, x) => a + x, 0))).toBeLessThan(1e-9);
        decisions += r.decisions;
      }
    }
    expect(decisions).toBeGreaterThan(12);
  }, 120000);
});

describe('hidden holdings: conditional sampling and information integrity', () => {
  it('a deterministic range is reproduced exactly, uniformly over its live combos, never using known cards', () => {
    const t = toyRiver('value');
    const opp = t.model.build(t.fx).opponents;
    const known = new Set([...t.fx.heroHole, ...t.fx.board]);
    const count = new Map<string, number>();
    const rng = new Rng(5);
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const hd = sampleHolding(t.fx, opp, rng);
      const v = hd.holes.get(0)!;
      expect(known.has(v[0]) || known.has(v[1])).toBe(false);
      const cls = handClass(v[0], v[1]);
      expect(t.spec.limp.has(cls)).toBe(true);
      count.set(cls, (count.get(cls) ?? 0) + 1);
    }
    // live combos per class (exactToy enumerates them independently): 46 in total
    const ex = exactToy(t);
    expect(ex.combos).toBe(46);
    const live: Record<string, number> = { AKo: 6, AKs: 2, KQs: 2, KQo: 6, QQ: 6, JJ: 6, TT: 6, A9s: 3, A9o: 9 };
    for (const [cls, k] of Object.entries(live)) {
      const p = k / 46, e = n * p, sd = Math.sqrt(n * p * (1 - p));
      expect(Math.abs((count.get(cls) ?? 0) - e)).toBeLessThan(4 * sd);
    }
  });
  it('stochastic actions are weighted by their probability (open AA always, KK half the time: KK share 1/3)', () => {
    const opener: Policy = { name: 'opener', act: ({ hole: hc, rng, la }) => { const c = handClass(hc[0], hc[1]); return c === 'AA' || (c === 'KK' && rng.next() < 0.5) ? { kind: 'raise', to: 250 } : { kind: la.canCheck ? 'check' : 'fold' }; } };
    // Three-handed: button 0 opens, SB 1 folds (always), Hero BB 2 to act.
    const fx = fixture('stoch', 3, 0, [10000, 10000, 10000], 2, '7c 2d', (h) => { applyAction(h, { seat: 0, kind: 'raise', to: 250 }); applyAction(h, { seat: 1, kind: 'fold' }); });
    const sbFolds: Policy = { name: 'sb', act: () => ({ kind: 'fold' }) };
    const opp = new Map<number, Policy>([[0, opener], [1, sbFolds]]);
    const rng = new Rng(11);
    let kk = 0; const n = 3000;
    for (let i = 0; i < n; i++) { const v = sampleHolding(fx, opp, rng).holes.get(0)!; const c = handClass(v[0], v[1]); expect(['AA', 'KK']).toContain(c); if (c === 'KK') kk++; }
    expect(Math.abs(kk / n - 1 / 3)).toBeLessThan(4 * Math.sqrt((1 / 3) * (2 / 3) / n));
  });
  it('a history the model cannot produce is reported, not silently accepted', () => {
    const fx = fixture('impossible', 2, 0, [10000, 10000], 1, 'Ah Kh', (h) => applyAction(h, { seat: 0, kind: 'raise', to: 300 }));
    expect(() => sampleHolding(fx, new Map([[0, checkFold]]), new Rng(1), 500)).toThrow(HistoryImpossibleError);
  });
  it('fixtures hold only public information and Hero cards; policies never see other holes or unrevealed board', () => {
    const fx = fixture('integrity', 6, 3, Array(6).fill(10000), 1, 'Js Th', (h) => { applyAction(h, { seat: 0, kind: 'raise', to: 250 }); });
    checkFixture(fx);
    expect(Object.keys(fx).every((k) => (FIXTURE_KEYS as readonly string[]).includes(k))).toBe(true);
    expect(JSON.stringify(fx)).not.toMatch(/deck|holes|stub|runout/);
    expect(() => checkFixture({ ...fx, deck: [1, 2, 3] } as unknown as DecisionFixture)).toThrow(/unexpected field/);
    const m = v2Model(); const cont = m.build(fx);
    const hd = sampleHolding(fx, cont.opponents, new Rng(3));
    const runout = drawRunout(hd.stub, 5, new Rng(4));
    const seen: string[] = [];
    const spy = (p: Policy): Policy => ({
      name: p.name,
      act(v: PolicyView) {
        expect(Object.keys(v).sort()).toEqual(['h', 'hole', 'la', 'rng', 'seat']);
        const mine = v.seat === fx.heroSeat ? fx.heroHole : hd.holes.get(v.seat)!;
        expect(v.hole).toEqual(mine);
        const shown = { preflop: 0, flop: 3, turn: 4, river: 5 }[v.h.street];
        expect(v.h.board).toEqual(runout.slice(0, shown));                // nothing beyond the current street
        seen.push(JSON.stringify(v.h));
        return p.act(v);
      },
    });
    const spied = { opponents: new Map([...cont.opponents].map(([s, p]) => [s, spy(p)])), hero: spy(cont.hero) };
    for (const b of [{ kind: 'call' as const }, { kind: 'raise' as const, to: 800 }]) rollout(fx, spied, hd.holes, runout, b, 77);
    // the public state handed to the policies carries no hole cards, deck or runout field
    expect(seen.length).toBeGreaterThan(2);
    for (const s of seen) expect(s).not.toMatch(/"hole|holes|deck|runout|stub/);
  }, 120000);
});

describe('estimator: exactness, pairing, reproducibility', () => {
  it('identical actions give exactly zero difference in every paired holding', () => {
    const fx = fixture('ident', 6, 3, Array(6).fill(10000), 0, '8h 8c', () => undefined);
    const r = evaluateDecision(fx, v2Model(), { kind: 'raise', to: 250 }, { kind: 'raise', to: 250 }, { holdings: 6, runouts: 2, mode: 'paired' });
    expect(r.clusters.every((c) => c.d === 0)).toBe(true);
    expect(r.diff.mean).toBe(0);
  }, 120000);
  it('reproducible: the same fixture, model and seed give identical estimates', () => {
    const fx = fixture('repro', 6, 3, Array(6).fill(10000), 0, 'Ad 5d', () => undefined);
    const go = () => { const r = evaluateDecision(fx, v2Model(), { kind: 'raise', to: 250 }, { kind: 'fold' }, { holdings: 5, runouts: 2, mode: 'paired' }); return JSON.stringify({ c: r.clusters, d: r.diff }); };
    expect(go()).toBe(go());
  }, 120000);
  it('toys: more raw equity is not the better action, and a 0%-equity bluff beats checking (exact values)', () => {
    const v = exactToy(toyRiver('value')), b = exactToy(toyRiver('bluff'));
    expect(v.equity).toBeGreaterThan(0.6);
    expect(v.ev.check).toBeGreaterThan(v.ev['bet 150']);
    expect(v.ev.check - v.ev['bet 150']).toBeCloseTo((16 / 46) * 150, 9);
    expect(b.equity).toBe(0);
    expect(b.ev['bet 150']).toBeCloseTo((30 / 54) * 200 - (24 / 54) * 150, 9);
    expect(b.ev['bet 150']).toBeGreaterThan(b.ev.check);
  });
  it('the estimator reproduces the exact toy values, paired and independent (common random numbers leave the mean unchanged)', () => {
    for (const t of [toyRiver('value'), toyRiver('bluff'), toyFlopShove()]) {
      const ex = exactToy(t);
      const [A, B] = t.actions;
      const truth = (ex.ev[A.label] - ex.ev[B.label]) / 100;
      for (const mode of ['paired', 'independent'] as const) {
        const r = evaluateDecision(t.fx, t.model, A.c, B.c, { holdings: 1500, runouts: 2, mode });
        expect(Math.abs(r.diff.mean - truth)).toBeLessThan(4 * r.diff.se);
        expect(Math.abs(r.a.mean - ex.ev[A.label] / 100)).toBeLessThan(4 * r.a.se + 1e-12);
      }
    }
  }, 120000);
  it('preflop shove versus fold: exact over all boards, reproduced by the estimator', () => {
    const t = toyPreflopShove();
    const ex = exactToy(t);
    expect(ex.ev.shove).toBeGreaterThan(100);
    const r = evaluateDecision(t.fx, t.model, t.actions[1].c, t.actions[0].c, { holdings: 6000, runouts: 1, mode: 'paired' });
    expect(Math.abs(r.diff.mean - ex.ev.shove / 100)).toBeLessThan(4 * r.diff.se);
  }, 120000);
  it('Student-t quantile and summary', () => {
    expect(t975(19)).toBeCloseTo(2.093, 2);
    expect(t975(5)).toBeCloseTo(2.571, 2);
    expect(t975(1e9)).toBeCloseTo(1.96, 2);
    const s = summarize([1, 2, 3, 4]);
    expect(s.mean).toBe(2.5); expect(s.se).toBeCloseTo(Math.sqrt(5 / 3 / 4), 12);
  });
});

