// Phase 3.2E: the admission rule and power arithmetic of sim/bot/e32-admission.ts, on synthetic runs (no simulation).
import { describe, expect, it } from 'vitest';
import { E32Run, autocorr, longRunVar, mde80, power, T19_80, verdict } from '../../sim/bot/e32-admission';
import { T19 } from '../../sim/bot/d32-report';

const N = 400;
const series = (f: (i: number) => number) => Array.from({ length: N }, (_, i) => f(i));
const mk = (engine: E32Run['engine'], perDeal: number[], over: Partial<E32Run> = {}): E32Run => ({
  engine, seed: 1, deals: perDeal.length, perDeal, hash: engine, illegal: 0, changed: engine === 'neg-call-raise' ? 50 : 0, preflop: N,
  vpip: engine === 'neg-nit' ? { n: 10, d: 400 } : { n: 100, d: 400 }, accountingErrors: 0, dealHash: 'same', dealPrefix: ['a', 'b'],
  ms: 1, result: { bb100: 0, ci95: 0 }, ...over,
});
const noise = (i: number) => ((i * 7919) % 13) / 13 - 0.5;           // deterministic, mean about 0
const base = () => [mk('v2', series(noise)), mk('neg-call-raise', series((i) => noise(i) - 1 + 0.2 * noise(i * 3))), mk('neg-nit', series((i) => noise(i) - 0.5 + 0.1 * noise(i * 5)))];

describe('Phase 3.2E admission rule', () => {
  it('passes a range when both controls lose with upper bound < 0 and every check holds', () => {
    const v = verdict(base(), [mk('v2', series(noise).slice(0, 50), { dealPrefix: ['a'] })], N);
    expect(v.controls['neg-call-raise'].punished).toBe(true);
    expect(v.controls['neg-nit'].punished).toBe(true);
    expect(v.checks).toEqual({ illegal: true, accounting: true, paired: true, contamination: true, complete: true, reproducible: true });
    expect(v.pass).toBe(true);
  });

  it('fails when one control is not punished, even if the other is', () => {
    const rs = base(); rs[2] = mk('neg-nit', series((i) => noise(i) + (i % 2 ? 0.5 : -0.5)));   // difference has mean exactly 0
    const v = verdict(rs, [], N);
    expect(v.controls['neg-nit'].punished).toBe(false);
    expect(v.pass).toBe(false);
  });

  it('fails on an unpaired deal, an illegal decision, an accounting error, contamination, a short run or a prefix mismatch', () => {
    const pre = [mk('v2', series(noise).slice(0, 50), { dealPrefix: ['a'] })];
    const cases: [string, (rs: E32Run[]) => void, E32Run[]][] = [
      ['paired', (rs) => { rs[1].dealHash = 'other'; }, pre],
      ['illegal', (rs) => { rs[0].illegal = 1; }, pre],
      ['accounting', (rs) => { rs[2].accountingErrors = 1; }, pre],
      ['contamination', (rs) => { rs[0].changed = 1; }, pre],
      ['contamination', (rs) => { rs[2].vpip = { n: 40, d: 400 }; }, pre],
      ['complete', (rs) => { rs[1].deals = N - 1; }, pre],
      ['reproducible', () => undefined, [mk('v2', series((i) => noise(i) + (i === 3 ? 1 : 0)).slice(0, 50), { dealPrefix: ['a'] })]],
    ];
    for (const [k, f, p] of cases) {
      const rs = base(); f(rs);
      const v = verdict(rs, p, N);
      expect((v.checks as Record<string, boolean | null>)[k], k).toBe(false);
      expect(v.pass, k).toBe(false);
    }
    expect(verdict(base(), [], N).checks.reproducible).toBeNull();      // not checked -> cannot pass
    expect(verdict(base(), [], N).pass).toBe(false);
  });
});

describe('Phase 3.2E power arithmetic', () => {
  it('long-run variance of an alternating series is far below its iid variance; autocorrelation of an alternating series is -1', () => {
    const xs = series((i) => (i % 2 ? 1 : -1));
    expect(longRunVar(xs)).toBeCloseTo(0, 9);
    expect(autocorr(xs, 1)).toBeCloseTo(-1, 2);
  });
  it('minimum detectable effect and power at the pre-registered size', () => {
    expect(mde80(400, 18000)).toBeCloseTo(100 * (T19 + T19_80) * Math.sqrt(400 / 18000), 9);
    expect(power(400, 18000, 0)).toBeLessThan(0.04);                  // size of the one-sided 2.5% test
    expect(power(400, 18000, mde80(400, 18000))).toBeGreaterThan(0.77);
    expect(power(400, 18000, mde80(400, 18000))).toBeLessThan(0.83);
    expect(power(100, 18000, 50)).toBeGreaterThan(0.99);
  });
});
