// Phase 3.2A: preflop range architecture, coverage and raise-size audit (documents and pins CURRENT behaviour).
// Each "DEFECT" test pins what the shipped engine does today, so Phase 3.2B can flip it deliberately. Nothing here
// changes production code. Recorded spots: anonymised fixture of the 2026-11-29 session, hands 10, 22, 26 and 32.
import * as fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent } from '../../src/bot/agent';
import { CardId, Rng } from '../../src/bot/cards';
import { rebuildHand, RecordedHand, recordedHeroCards } from '../../src/bot/diag/rebuild';
import { multiwayEquity } from '../../src/bot/equity/equity';
import { rangeFraction, rangeFromClasses, toWeighted } from '../../src/bot/ranges/range';
import { scaleRange } from '../../src/bot/ranges/preflop-model';
import { charts as greenline } from '../../src/core/ranges/greenline-gto';
import { defaultLibrary } from '../../src/bot/strategy/library/builtin';
import { decidePreflop } from '../../src/bot/strategy/preflop';
import { HandState, legalActions, potTotal, seatOf } from '../../src/bot/table/engine';
import { engineView } from '../../sim/bot/preflop-consistency';
import { sweepRow, SweepSpot } from '../../sim/bot/preflop-size-sweep';

const FIX = 'tests/bot/fixtures/live-2026-11-29-preflop.json';
const hands = (JSON.parse(fs.readFileSync(FIX, 'utf8')) as { hands: RecordedHand[] }).hands;
const rec = (n: string) => hands.find((h) => h.handId.endsWith(`:h${n}`))!;
function at(n: string, seq: number): { h: HandState; seat: number; cards: [CardId, CardId] } {
  const r = rec(n);
  const h = rebuildHand(r, seq);
  expect(h.toAct).toBe(r.heroSeat);
  return { h, seat: r.heroSeat!, cards: recordedHeroCards(r)! };
}
const v2 = () => new BotAgent({ seed: 7 });
const needed = (h: HandState, seat: number) => { const la = legalActions(h, seat)!; return la.callAmount / (potTotal(h) + la.callAmount); };

describe('fixture: the 2026-11-29 spots are reconstructed exactly', () => {
  it('no player name or table id is in the committed fixture', () => {
    for (const r of hands) for (const s of r.seats) { expect(s.name).toBe(`P${s.seat}`); expect(s.playerId).toBe(`p${s.seat}`); }
    expect(hands.map((h) => h.handId.split(':h')[1]).sort()).toEqual(['10', '22', '26', '32']);
  });
  it('h22 #5 (Q8o): BB, CO raised to 10bb, SB called; 9bb to call into 21bb (needs 30%), 4 dealt in, 65.5bb', () => {
    const { h, seat } = at('22', 5);
    expect(seatOf(h, seat).pos!.label).toBe('BB');
    expect(h.seats.filter((s) => s.dealtIn).length).toBe(4);
    expect(legalActions(h, seat)!.callAmount).toBe(18);
    expect(potTotal(h)).toBe(42);
    expect(needed(h, seat)).toBeCloseTo(0.3, 6);
    expect(seatOf(h, seat).stack + seatOf(h, seat).streetCommit).toBe(131);
  });
  it('h26 #5 (Q4o): BB, CO raised to 9bb, SB called; 8bb to call into 19bb (needs 29.6%), 85bb', () => {
    const { h, seat } = at('26', 5);
    expect(seatOf(h, seat).pos!.label).toBe('BB');
    expect(legalActions(h, seat)!.callAmount).toBe(16);
    expect(potTotal(h)).toBe(38);
    expect(seatOf(h, seat).stack + seatOf(h, seat).streetCommit).toBe(170);
  });
  it('h10 #4 (65s): BTN, CO opened to 5bb, nobody else in; 5bb to call into 6.5bb, 5 dealt in, 91bb', () => {
    const { h, seat } = at('10', 4);
    expect(seatOf(h, seat).pos!.label).toBe('BTN');
    expect(h.seats.filter((s) => s.dealtIn).length).toBe(5);
    expect(legalActions(h, seat)!.callAmount).toBe(10);
    expect(potTotal(h)).toBe(13);
  });
  it('h32 #5 (33): SB, HJ opened to 3bb, CO called; 2.5bb to call into 7.5bb (needs 25%), 101.5bb', () => {
    const { h, seat } = at('32', 5);
    expect(seatOf(h, seat).pos!.label).toBe('SB');
    expect(legalActions(h, seat)!.callAmount).toBe(5);
    expect(potTotal(h)).toBe(15);
    expect(seatOf(h, seat).stack + seatOf(h, seat).streetCommit).toBe(203);
  });
});

describe('the recorded decisions, reproduced with the shipped engine (version 2, no corrections, neutral profiles)', () => {
  it('DEFECT A (h22): Q8o calls 9bb more through the price-blind squeeze band although equity against the engine\'s OWN ranges is below the price', () => {
    const { h, seat, cards } = at('22', 5);
    const { d, villains } = engineView(h, seat, cards, {}, 2000);
    expect(d.action).toBe('call');
    expect(d.preflop?.situation).toBe('facing-open-callers');
    expect(d.preflop?.source).toBe('heuristic');
    expect(d.basis.some((b) => /continue top \d+%/.test(b))).toBe(true);
    const live = villains.filter((v) => !seatOf(h, v.seat).folded && v.line !== 'unacted');
    const e = multiwayEquity(cards, [], live.map((v) => toWeighted(v.range, cards).range), 20000, 11);
    expect(e.equity).toBeLessThan(needed(h, seat) - 0.03);   // about 24% against 30% needed, before any realisation discount
  });
  it('h26 (Q4o) with neutral profiles folds; the recorded call needs the live opener read (see DEFECT C)', () => {
    const { h, seat, cards } = at('26', 5);
    expect(v2().decideSync(h, seat, cards, 2000).action).toBe('fold');
  });
  it('DEFECT C (h26): a 6% looser read of the opener (the live profile) widens its modelled range by ~30% and turns the Q4o fold into a call', () => {
    const { h, seat, cards } = at('26', 5);
    const { villains } = engineView(h, seat, cards, {}, 2000);
    const opener = villains.find((v) => v.line === 'open')!;
    const widened = villains.map((v) => (v === opener ? { ...v, range: scaleRange(v.range, 1.06) } : v));
    expect(rangeFraction(widened.find((v) => v.seat === opener.seat)!.range) / rangeFraction(opener.range)).toBeGreaterThan(1.2);
    const r = decidePreflop(h, seat, cards, widened, new Map(), new Rng(7), 1, defaultLibrary());
    expect(r.candidates[r.chosen].action).toBe('call');
    const band = Number(/continue top (\d+)%/.exec(r.basis.join(' '))![1]);
    expect(band).toBeGreaterThanOrEqual(55);   // Q4o sits at the 58.8th percentile; with the neutral read the band is about 50%
  });
  it('h10 (65s): 3-bets to 15bb from the Greenline BTN-vs-open-CO chart, made for a 2.5bb open, against a 5bb open', () => {
    const { h, seat, cards } = at('10', 4);
    const d = v2().decideSync(h, seat, cards, 2000);
    expect(d.label).toBe('raise to 30 (15.0bb)');
    expect(d.basis.join(' ')).toMatch(/Greenline 6-max chart, BTN-vs-open-CO/);
    expect(d.basis.join(' ')).toMatch(/made for a 2\.5bb open, the raise faced is to 5\.0bb/);
  });
  it('h10 (65s): with documented precedence the Pekarstas spot is chosen and 65s folds (the two packs disagree on this spot)', () => {
    const { h, seat, cards } = at('10', 4);
    const d = new BotAgent({ seed: 7, preflopCorrections: { precedence: 'documented' } }).decideSync(h, seat, cards, 2000);
    expect(d.action).toBe('fold');
    expect(d.basis.join(' ')).toMatch(/Pekarstas 6-max chart, BTN-vs-open-CO/);
  });
  it('h32 (33): folds through the squeeze band (continue top 10%); without the caller the SB chart 3-bets it', () => {
    const { h, seat, cards } = at('32', 5);
    const d = v2().decideSync(h, seat, cards, 2000);
    expect(d.action).toBe('fold');
    expect(d.basis.some((b) => /continue top 10%/.test(b))).toBe(true);
    const solo = sweepRow({ players: 5, hero: '3c3s', heroPos: 'SB', openerPos: 'HJ', openBB: 3, callers: [], stackBB: 100 });
    expect(solo.freqs.raise).toBe(1);
    expect(solo.source).toBe('chart-approx');
  });
});

describe('raise-size sensitivity (synthetic spots, sim/bot/preflop-size-sweep.ts)', () => {
  const base: SweepSpot = { players: 4, hero: 'Qs8c', heroPos: 'BB', openerPos: 'CO', openBB: 2, callers: ['SB'], stackBB: 65.5 };
  it('DEFECT B: the squeeze/overcall band reads neither the price nor the open size: Q8o BB continues identically from a 2bb to a 10bb open', () => {
    const rows = [2, 2.5, 3, 5, 9, 10].map((s) => sweepRow({ ...base, openBB: s }));
    for (const r of rows) { expect(r.freqs.call).toBe(1); expect(r.rule).toBe(rows[0].rule); }
    expect(rows[5].needed).toBeGreaterThan(rows[0].needed + 0.13);
  });
  it('DEFECT D: one caller switches BB defence from the chart (Q8o folds at every size) to a far wider band (Q8o calls at every size)', () => {
    for (const s of [2, 3, 10]) {
      expect(sweepRow({ ...base, openBB: s, callers: [] }).freqs.fold).toBe(1);
      expect(sweepRow({ ...base, openBB: s }).freqs.call).toBe(1);
    }
  });
  it('DEFECT E: the opponent model gives an opener the same range whatever its size (2bb or 10bb)', () => {
    const a = sweepRow({ ...base, openBB: 2 }), b = sweepRow({ ...base, openBB: 10 });
    expect(a.openerRangePct).toBeCloseTo(b.openerRangePct!, 6);
  });
  it('chart branch: the size departure is labelled but never changes the action (65s BTN 3-bets a 10bb CO open)', () => {
    const r = sweepRow({ players: 5, hero: '6s5s', heroPos: 'BTN', openerPos: 'CO', openBB: 10, callers: [], stackBB: 91 });
    expect(r.sizeNote).toBe(true);
    expect(r.freqs.raise).toBe(1);
    expect(r.raiseToBB).toBe(30);
  });
  it('DEFECT F: a 100bb chart 3-bet becomes an all-in at 20-30bb through the commitment rule (65s jams over a 5bb open)', () => {
    for (const d of [20, 30]) expect(sweepRow({ players: 5, hero: '6s5s', heroPos: 'BTN', openerPos: 'CO', openBB: 5, callers: [], stackBB: d }).freqs.allin).toBe(1);
  });
});

describe('range sources', () => {
  it('DEFECT C (mechanism): scaleRange jumps at a 5% widening: the CO chart range goes from 27.8% to ~35%', () => {
    const lib = defaultLibrary();
    const m = lib.find({ scenario: 'rfi', players: 6, heroBehind: 3, effStackBB: 100 })!;
    const base = rangeFromClasses(lib.classWeights(m, ['raise', 'allin']));
    const f = (s: number) => rangeFraction(scaleRange(base, s));
    expect(f(1.04)).toBeCloseTo(f(1), 9);
    expect(f(1.05) / f(1)).toBeGreaterThan(1.2);
    expect(f(0.95) / f(1)).toBeGreaterThan(0.9);   // narrowing is proportional; only widening jumps
  });
  it('SUSPECTED TRANSCRIPTION ERROR: Greenline BTN-vs-open-CO "3-bet" set is almost the CO opening range itself (26% 3-bet vs Pekarstas 14%)', () => {
    const nonFold = (k: string) => new Set(Object.entries(greenline[k]).filter(([, c]) => c !== 'fold').map(([cls]) => cls));
    const tb = nonFold('BTN-vs-open-CO'), rfi = nonFold('CO-RFI');
    const shared = [...tb].filter((c) => rfi.has(c)).length;
    expect(shared / tb.size).toBeGreaterThan(0.9);
    expect(shared / rfi.size).toBeGreaterThan(0.9);
  });
  it('production default: registration precedence and no Phase 3.1 / 3.1c correction (priceAware stays off)', () => {
    const a = new BotAgent({ seed: 7 }) as unknown as { corrections: Record<string, unknown>; library: { precedence: string } };
    expect(a.corrections.priceAware ?? false).toBe(false);
    expect(a.library.precedence).toBe('registration');
  });
});
