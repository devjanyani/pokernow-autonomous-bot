// Phase 3.3A: pins the CURRENT preflop behaviour the audit found (reports/PHASE_3_3A_PREFLOP_AUDIT.md §3-§4), so that
// Phase 3.3B changes each one deliberately. These are documentation of the shipped version 2 engine (and of the frozen,
// disabled `contextual` candidate), not endorsements: a 3.3B fix is expected to flip the marked assertions.
import { describe, expect, it } from 'vitest';
import { decide, state } from '../../sim/bot/a33-preflop-audit';

const cont = (m: { fold: number }) => 1 - m.fold;
const SAMPLE = ['AA', 'TT', '55', '22', 'AKo', 'AJo', 'A4o', 'KQo', 'K5o', 'Q8o', 'J7o', 'AQs', 'A5s', 'K7s', 'T9s', '76s', '65s', 'J4s'];

describe('version 2: facing-raise decisions do not read the open size (AUDIT-1, confirmed defect; 3.3B flips)', () => {
  it('BB vs a button open: the same action mix for every sampled hand at 2bb and at 10bb', () => {
    const small = state(6, 100, [['BTN', 'raise', 2]], 'BB')!, big = state(6, 100, [['BTN', 'raise', 10]], 'BB')!;
    for (const c of SAMPLE) expect(decide('v2', big, c).mix).toEqual(decide('v2', small, c).mix);
    // e.g. 76s is 3-bet against an 8bb open, as against a 2.5bb one
    expect(decide('v2', state(6, 100, [['BTN', 'raise', 8]], 'BB')!, '76s').mix.raise).toBe(1);
  });
});

describe('version 2: one caller switches the big blind to a wider, price-blind band (AUDIT-2, confirmed defect A/D; 3.3B flips)', () => {
  it('Q8o, K5o and A4o fold to a 4bb CO open heads-up but call it once the button has called, also at 6bb', () => {
    for (const c of ['Q8o', 'K5o', 'A4o']) {
      expect(decide('v2', state(6, 100, [['CO', 'raise', 4]], 'BB')!, c).mix.fold).toBe(1);
      expect(decide('v2', state(6, 100, [['CO', 'raise', 4], ['BTN', 'call']], 'BB')!, c).mix.call).toBe(1);
      expect(decide('v2', state(6, 100, [['CO', 'raise', 6], ['BTN', 'call']], 'BB')!, c).mix.call).toBe(1);
    }
  });
});

describe('version 2: no stack-depth adaptation between 20bb and 200bb (AUDIT-3, strong concern; 3.3B flips at 17-40bb)', () => {
  it('UTG opening decisions and BTN responses to a CO open are identical at 25bb and 200bb', () => {
    for (const c of SAMPLE) {
      expect(decide('v2', state(6, 25, [], 'UTG')!, c).mix).toEqual(decide('v2', state(6, 200, [], 'UTG')!, c).mix);
      expect(cont(decide('v2', state(6, 25, [['CO', 'raise', 2.5]], 'BTN')!, c).mix)).toBe(cont(decide('v2', state(6, 200, [['CO', 'raise', 2.5]], 'BTN')!, c).mix));
    }
  });
});

describe('version 2: chart provenance chains (AUDIT-4, strong concern)', () => {
  it('the BTN 3-bet vs a CO open comes from Greenline (3-bet or fold, no flats) and the answer to the 4-bet from Pekarstas', () => {
    const tb = decide('v2', state(6, 100, [['CO', 'raise', 2.5]], 'BTN')!, 'KJo');
    expect(tb.basis.join(' ')).toMatch(/Greenline/);
    for (const c of SAMPLE) expect(decide('v2', state(6, 100, [['CO', 'raise', 2.5]], 'BTN')!, c).mix.call).toBe(0);
    const v4 = decide('v2', state(6, 100, [['CO', 'raise', 2.5], ['BTN', 'raise', 7.5], ['CO', 'raise', 18]], 'BTN')!, 'KJo');
    expect(v4.basis.join(' ')).toMatch(/Pekarstas/);
  });
});

describe('version 2: full-ring early openers are answered with the 6-max UTG chart (AUDIT-5, coverage gap)', () => {
  it('9-handed, the button gives the same answer to a UTG, UTG+1, MP and LJ open, citing the nearest seat', () => {
    const spots = ['UTG', 'UTG+1', 'MP', 'LJ'].map((l) => state(9, 100, [[l, 'raise', 3]], 'BTN')!);
    for (const c of SAMPLE) { const m = decide('v2', spots[3], c).mix; for (const h of spots) expect(decide('v2', h, c).mix).toEqual(m); }
    expect(decide('v2', spots[0], 'AQs').basis.join(' ')).toMatch(/nearest seat/);
  });
});

describe('contextual candidate (disabled): a cliff at 3.5bb (AUDIT-6, risk of excessive folding)', () => {
  it('suited and paired hands the chart defends at 3bb are folded by the candidate at 4bb in the big blind vs a button open', () => {
    const at3 = state(6, 100, [['BTN', 'raise', 3]], 'BB')!, at4 = state(6, 100, [['BTN', 'raise', 4]], 'BB')!;
    const dropped = ['K7s', 'T9s', '65s', '22', 'J4s'].filter((c) => cont(decide('ctx', at3, c).mix) > 0.5 && cont(decide('ctx', at4, c).mix) < 0.5);
    expect(dropped.length).toBeGreaterThanOrEqual(3);
  });
});
