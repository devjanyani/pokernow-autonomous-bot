// Phase 3.3B: the four preflop correction flags (reports/PHASE_3_3B_PREFLOP_IMPLEMENTATION.md). Each block first shows
// the shipped defect (flags off), then the corrected behaviour with the flag on, then that nothing else moved.
import { describe, expect, it } from 'vitest';
import { BotAgent } from '../../src/bot/agent';
import { CLASS_ORDER, rangeFraction, rangeFromClasses } from '../../src/bot/ranges/range';
import { opponentPreflopRange, scaleRange, scaleRangeSmooth } from '../../src/bot/ranges/preflop-model';
import { defaultLibrary } from '../../src/bot/strategy/library/builtin';
import { multiwayCategory } from '../../src/bot/strategy/preflop';
import { decide, Engine, state, Step, width } from '../../sim/bot/a33-preflop-audit';

const cont = (m: { fold: number }) => 1 - m.fold;
const at = (script: Step[], hero: string, n = 6, stack = 100) => state(n, stack, script, hero, `t33b-${n}-${stack}-${hero}-${JSON.stringify(script)}`)!;
const SAMPLE = ['AA', 'KK', 'TT', '77', '22', 'AKs', 'AKo', 'AQo', 'AJo', 'A5s', 'A4o', 'KQs', 'KJo', 'K7s', 'K5o', 'QJs', 'Q8o', 'Q4o', 'T9s', '76s', '65s', '72o'];
const same = (a: Engine, b: Engine, h: ReturnType<typeof at>, hands = SAMPLE) => { for (const c of hands) { const x = decide(a, h, c), y = decide(b, h, c); expect([c, x.mix, x.to]).toEqual([c, y.mix, y.to]); } };

describe('P1 multiwayBound: facing a raise that already has callers', () => {
  const spots: [string, Step[], string][] = [];
  for (const s of [2.5, 4, 6, 10]) {
    spots.push([`BB vs CO ${s} + BTN`, [['CO', 'raise', s], ['BTN', 'call']], 'BB']);
    spots.push([`BB vs CO ${s} + BTN, SB`, [['CO', 'raise', s], ['BTN', 'call'], ['SB', 'call']], 'BB']);
  }
  spots.push(['BTN vs HJ 2.5 + CO', [['HJ', 'raise', 2.5], ['CO', 'call']], 'BTN'], ['BTN vs HJ 4 + CO', [['HJ', 'raise', 4], ['CO', 'call']], 'BTN']);
  spots.push(['SB vs UTG 3 + CO, BTN', [['UTG', 'raise', 3], ['CO', 'call'], ['BTN', 'call']], 'SB']);

  it('defect (flag off): v2 calls Q8o, K5o and A4o in the big blind against a CO raise with a caller, at 4bb and 6bb', () => {
    for (const s of [4, 6]) for (const c of ['Q8o', 'K5o', 'A4o']) expect(decide('v2', at([['CO', 'raise', s], ['BTN', 'call']], 'BB'), c).mix.call).toBe(1);
  });
  it('Q8o, Q4o, K5o and A4o never continue, across sizes, positions and caller counts', () => {
    for (const [, sc, hero] of spots) for (const c of ['Q8o', 'Q4o', 'K5o', 'A4o']) expect(decide('p1', at(sc, hero), c).mix.fold).toBe(1);
    const nine = at([['UTG', 'raise', 3], ['HJ', 'call']], 'BB', 9);
    for (const c of ['Q8o', 'Q4o', 'K5o', 'A4o']) expect(decide('p1', nine, c).mix.fold).toBe(1);
  });
  it('65s and 76s continue at good multiway prices and fold against large raises or without position and price', () => {
    for (const c of ['65s', '76s']) {
      expect(decide('p1', at([['CO', 'raise', 2.5], ['BTN', 'call']], 'BB'), c).mix.call).toBe(1);
      expect(decide('p1', at([['CO', 'raise', 4], ['BTN', 'call']], 'BB'), c).mix.call).toBe(1);
      expect(decide('p1', at([['UTG', 'raise', 3], ['CO', 'call'], ['BTN', 'call']], 'SB'), c).mix.call).toBe(1);
      expect(decide('p1', at([['CO', 'raise', 10], ['BTN', 'call']], 'BB'), c).mix.fold).toBe(1);
      expect(decide('p1', at([['HJ', 'raise', 2.5], ['CO', 'call']], 'BTN'), c).mix.fold).toBe(1);
    }
    // v2 folded 65s but called 76s in the same spot (raw-equity band): the shapes are now treated alike
    expect(decide('v2', at([['CO', 'raise', 2.5], ['BTN', 'call']], 'BB'), '65s').mix.fold).toBe(1);
  });
  it('pairs need implied odds: 22 calls 4bb + caller, folds 10bb + caller (stack under 12x the call)', () => {
    expect(decide('p1', at([['CO', 'raise', 4], ['BTN', 'call']], 'BB'), '22').mix.call).toBe(1);
    expect(decide('p1', at([['CO', 'raise', 10], ['BTN', 'call']], 'BB'), '22').mix.fold).toBe(1);
  });
  it('value squeezes are unchanged; strong offsuit broadways keep continuing in position', () => {
    for (const [, sc, hero] of spots) for (const c of ['AA', 'KK', 'TT', 'AKs', 'AKo']) expect(decide('p1', at(sc, hero), c).mix.raise + decide('p1', at(sc, hero), c).mix.allin).toBeCloseTo(decide('v2', at(sc, hero), c).mix.raise + decide('v2', at(sc, hero), c).mix.allin, 9);
    expect(cont(decide('p1', at([['HJ', 'raise', 2.5], ['CO', 'call']], 'BTN'), 'AQo').mix)).toBe(1);
  });
  it('is not a subset rule: some hands continue multiway that the heads-up chart folds', () => {
    // the small blind's heads-up chart is 3-bet or fold; with two callers and a good price, pairs and suited hands call
    const hu = at([['UTG', 'raise', 3]], 'SB'), mw = at([['UTG', 'raise', 3], ['CO', 'call'], ['BTN', 'call']], 'SB');
    const extra = CLASS_ORDER.map((c) => c.name).filter((c) => cont(decide('p1', mw, c).mix) > 0.5 && cont(decide('v2', hu, c).mix) < 0.5);
    expect(extra.length).toBeGreaterThan(0);
    for (const c of extra) expect(multiwayCategory(c)).not.toBe('none');
  });
  it('touches only raise-with-callers states', () => {
    same('p1', 'v2', at([['CO', 'raise', 4]], 'BB'));
    same('p1', 'v2', at([], 'CO'));
    same('p1', 'v2', at([['CO', 'raise', 2.5], ['BTN', 'raise', 7.5]], 'CO'));
  });
});

describe('P2 sizeGraded: responses to a single open of any size', () => {
  const sizes = [2, 2.5, 3, 4, 6, 8, 10];
  const widths = (e: Engine, opener: string, hero: string) => sizes.map((s) => width(e, at([[opener, 'raise', s]], hero)));

  it('defect (flag off): BB defence vs a button open is 53.2% at every size, and 76s 3-bets to 32bb vs an 8bb open', () => {
    for (const w of widths('v2', 'BTN', 'BB')) expect(w.cont).toBeCloseTo(0.532, 3);
    const d = decide('v2', at([['BTN', 'raise', 8]], 'BB'), '76s');
    expect(d.mix.raise).toBe(1); expect(d.to).toBe(3200);
  });
  it('the reference size keeps the chart; larger opens are answered with monotonically less, never more', () => {
    for (const [o, hero] of [['BTN', 'BB'], ['UTG', 'BB'], ['CO', 'BTN'], ['BTN', 'SB']] as const) {
      const v2 = widths('v2', o, hero), p2 = widths('p2', o, hero);
      expect(p2[0].cont).toBeCloseTo(v2[0].cont, 9);            // 2bb: below the reference, unchanged (no widening)
      for (let i = 0; i < sizes.length; i++) expect(p2[i].cont).toBeLessThanOrEqual(v2[i].cont + 1e-9);
      for (let i = 1; i < sizes.length; i++) expect(p2[i].cont).toBeLessThanOrEqual(p2[i - 1].cont + 1e-9);
    }
    expect(widths('p2', 'BTN', 'BB')[1].cont).toBeCloseTo(0.532, 3); // 2.5bb = the button's documented open size
  });
  it('no cliff: between 2.5bb and 5bb in 0.25bb steps the big blind never drops more than 7 points per step', () => {
    let prev = width('p2', at([['BTN', 'raise', 2.5]], 'BB')).cont;
    for (let s = 2.75; s <= 5 + 1e-9; s += 0.25) { const w = width('p2', at([['BTN', 'raise', s]], 'BB')).cont; expect(prev - w).toBeLessThan(0.07); prev = w; }
  });
  it('76s vs an 8bb open: no 3-bet (and never the old 32bb), no call; AA still 3-bets, smaller than 4x', () => {
    const h = at([['BTN', 'raise', 8]], 'BB');
    const d = decide('p2', h, '76s');
    expect(d.mix.raise + d.mix.allin).toBe(0); expect(d.mix.call).toBe(0); expect(d.to).toBeNull();
    const aa = decide('p2', h, 'AA');
    expect(aa.mix.raise).toBe(1); expect(aa.to!).toBeLessThan(3200); expect(aa.to!).toBeGreaterThanOrEqual(2000);
  });
  it('calls, value 3-bets and bluff 3-bets are treated differently at 10bb', () => {
    const h = at([['BTN', 'raise', 10]], 'BB');
    for (const c of ['AA', 'KK', 'QQ', 'AKs']) expect(decide('p2', h, c).mix.raise).toBe(1);        // value 3-bets kept
    for (const c of ['A5s', '76s', '65s']) expect(decide('p2', h, c).mix.raise).toBe(0);              // bluff 3-bets gone
    expect(width('p2', h).call).toBeGreaterThan(0);                                                  // the strongest calls remain
  });
  it('hand-specific: at 6bb the strongest call candidates are kept, the weakest dropped (not one multiplier)', () => {
    const h = at([['BTN', 'raise', 6]], 'BB'), w = width('p2', h);
    expect(w.cont).toBeGreaterThan(0.15); expect(w.cont).toBeLessThan(0.35);
    const fr = Object.values(w.perClass).map((m) => cont(m)).filter((x) => x > 1e-9 && x < 1 - 1e-9);
    expect(fr.length).toBeLessThanOrEqual(4);                                                         // a boundary, not a global scale
  });
  it('touches only single-open states', () => {
    same('p2', 'v2', at([['CO', 'raise', 4], ['BTN', 'call']], 'BB'));
    same('p2', 'v2', at([], 'BTN'));
    same('p2', 'v2', at([['CO', 'raise', 2.5], ['BTN', 'raise', 9]], 'CO'));
  });
});

describe('P3 mediumStackJam: 17-40bb raises that would become all-ins', () => {
  const bbVsCo = (st: number) => at([['CO', 'raise', 2.5]], 'BB', 6, st);
  it('defect (flag off): at 17-20bb every chart 3-bet becomes an all-in (76s, A5s)', () => {
    for (const st of [17, 20]) for (const c of ['76s', 'A5s']) expect(decide('v2', bbVsCo(st), c).mix.allin).toBe(1);
  });
  it('17-20bb: value hands still jam; chart bluff 3-bets call instead (price <= 30%); never an unplanned all-in', () => {
    for (const st of [17, 20]) {
      for (const c of ['AA', 'KK', 'AKs']) expect(decide('p3', bbVsCo(st), c).mix.allin).toBe(1);
      for (const c of ['76s', 'A5s']) { const d = decide('p3', bbVsCo(st), c); expect(d.mix.allin).toBe(0); expect(d.mix.call).toBe(1); }
    }
  });
  it('15bb (short-stack branch) and 30 / 40 / 50bb (no commitment) are unchanged', () => {
    for (const st of [15, 30, 40, 50]) same('p3', 'v2', bbVsCo(st));
  });
  it('every raise it chooses is below 45% of the stack, or an all-in for a value-band hand; all actions legal', () => {
    for (const st of [17, 20, 25, 30, 40]) for (const sc of [[['CO', 'raise', 2.5]], [['CO', 'raise', 2.5], ['BTN', 'raise', 7.5]]] as Step[][]) {
      const hero = sc.length === 2 ? 'CO' : 'BB';
      const h = at(sc, hero, 6, st);
      for (const c of SAMPLE) {
        const d = decide('p3', h, c);
        expect(d.legal).toBe(true);
        if (d.to !== null && d.mix.raise > 0) expect(d.to).toBeLessThan(0.45 * st * 100);
      }
    }
  });
});

describe('P4 smoothScale: opponent ranges', () => {
  it('defect: the old scaling jumps (a 1.06 read widens a 27.8% range by about 25%) and the new one is continuous', () => {
    const lib = defaultLibrary();
    const m = lib.find({ scenario: 'rfi', players: 6, heroBehind: 3, effStackBB: 100 })!;
    const r = rangeFromClasses(lib.classWeights(m, ['raise', 'allin']));
    const f0 = rangeFraction(r);
    expect(rangeFraction(scaleRange(r, 1.06)) / f0).toBeGreaterThan(1.15);
    expect(rangeFraction(scaleRangeSmooth(r, 1.06)) / f0).toBeCloseTo(1.06, 2);
    for (const s of [0.9, 0.97, 1, 1.03, 1.1]) expect(rangeFraction(scaleRangeSmooth(r, s)) / f0).toBeCloseTo(Math.min(0.95 / f0, s), 2);
  });
  it('full ring: the modelled button 3-bet range rises with the opener seat, with no 79% jump between MP and LJ', () => {
    const lib = defaultLibrary();
    for (const n of [9, 10]) {
      const openers = n === 9 ? ['UTG', 'UTG+1', 'MP', 'LJ', 'HJ', 'CO'] : ['UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ', 'HJ', 'CO'];
      const w = (pf: boolean) => openers.map((l) => {
        const h = at([[l, 'raise', 3], ['BTN', 'raise', 9]], 'SB', n);
        const btn = h.seats.find((s) => s.pos!.label === 'BTN')!.seat;
        return rangeFraction(opponentPreflopRange(h, btn, undefined, lib, { positionalFallback: pf }).range);
      });
      const off = w(false), on = w(true);
      const iLJ = openers.indexOf('LJ');
      expect(off[iLJ] / off[iLJ - 1]).toBeGreaterThan(1.6);                                           // the shipped jump
      for (let i = 1; i < on.length; i++) expect(on[i]).toBeGreaterThanOrEqual(on[i - 1] - 1e-9);      // ordering kept
      expect(on[iLJ] / on[iLJ - 1]).toBeLessThan(1.2);
      expect(on[iLJ]).toBeCloseTo(off[iLJ], 9);                                                         // chart seats unchanged
    }
  });
  it('six-max decisions are unchanged with neutral reads', () => {
    same('p4', 'v2', at([['CO', 'raise', 2.5]], 'BTN'));
    same('p4', 'v2', at([['UTG', 'raise', 2.5], ['HJ', 'call']], 'BB'));
  });
});

describe('flags: defaults, independence and combination', () => {
  it('all four default OFF: a default agent decides exactly like v2', () => {
    const def = new BotAgent({ engine: 'v2', seed: 7 });                       // no preflopCorrections at all
    for (const h of [at([['CO', 'raise', 6], ['BTN', 'call']], 'BB'), at([['BTN', 'raise', 8]], 'BB'), at([['CO', 'raise', 2.5]], 'BB', 6, 20)]) {
      for (const c of SAMPLE) { const a = decide('v2', h, c, def), b = decide('v2', h, c); expect([a.mix, a.to]).toEqual([b.mix, b.to]); expect(a.basis.some((x) => x.startsWith('phase 3.3B'))).toBe(false); }
    }
  });
  it('all four together equal each flag alone in that flag\'s own states (the states are disjoint)', () => {
    same('all', 'p1', at([['CO', 'raise', 6], ['BTN', 'call']], 'BB'));
    same('all', 'p2', at([['BTN', 'raise', 6]], 'BB'));
    same('all', 'p3', at([['CO', 'raise', 2.5]], 'BB', 6, 20));
  });
  it('with contextual on, the new flags P1-P3 do not apply (contextual owns those states)', () => {
    const ctx = new BotAgent({ engine: 'v2', seed: 7, preflopCorrections: { contextual: true } });
    const both = new BotAgent({ engine: 'v2', seed: 7, preflopCorrections: { contextual: true, multiwayBound: true, sizeGraded: true, mediumStackJam: true } });
    for (const sc of [[['BTN', 'raise', 6]], [['CO', 'raise', 6], ['BTN', 'call']]] as Step[][]) {
      const h = at(sc, 'BB');
      for (const c of SAMPLE) {
        const cards = decide('v2', h, c);
        void cards;
        const a = decide('ctx', h, c, ctx), b = decide('ctx', h, c, both);
        expect(b.mix).toEqual(a.mix);
      }
    }
  });
  it('every action generated by every flag combination in the targeted states is legal', () => {
    const states = [at([['BTN', 'raise', 8]], 'BB'), at([['CO', 'raise', 6], ['BTN', 'call']], 'BB'), at([['CO', 'raise', 2.5]], 'BB', 6, 20), at([['UTG', 'raise', 3], ['HJ', 'call']], 'BB', 9)];
    for (const h of states) for (const e of ['p1', 'p2', 'p3', 'p4', 'all'] as Engine[]) for (const c of CLASS_ORDER) expect(decide(e, h, c.name).legal).toBe(true);
  });
});
