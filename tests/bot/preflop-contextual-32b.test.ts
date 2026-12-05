// Phase 3.2B: the `contextual` preflop candidate (OFF by default). These tests pin input -> rule -> decision consistency,
// the rule's reason code and its stated price arithmetic; they do not assert that a hand "must" fold or call except
// where the engine's own inputs make the answer unambiguous (the two recorded 2026-11-29 defects, premium hands).
import * as fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent, Decision } from '../../src/bot/agent';
import { CardId, parseCardStrict, Rng } from '../../src/bot/cards';
import { rebuildHand, RecordedHand, recordedHeroCards } from '../../src/bot/diag/rebuild';
import { CLASS_ORDER, rangeFraction, rangeFromClasses } from '../../src/bot/ranges/range';
import { scaleRange, scaleRangeSmooth } from '../../src/bot/ranges/preflop-model';
import { defaultLibrary } from '../../src/bot/strategy/library/builtin';
import { decidePreflop } from '../../src/bot/strategy/preflop';
import { classifyPreflop, openSizeBucket } from '../../src/bot/strategy/preflop-context';
import { priceGate } from '../../src/bot/strategy/preflop-contextual';
import { applyAction, createHand, HandConfig, HandState, legalActions, potTotal, seatOf, validateAction } from '../../src/bot/table/engine';
import { engineView } from '../../sim/bot/preflop-consistency';
import { sweepRow, SweepSpot } from '../../sim/bot/preflop-size-sweep';

const CAND = { contextual: true } as const;
const FIX = 'tests/bot/fixtures/live-2026-11-29-preflop.json';
const hands = (JSON.parse(fs.readFileSync(FIX, 'utf8')) as { hands: RecordedHand[] }).hands;
const rec = (n: string) => hands.find((h) => h.handId.endsWith(`:h${n}`))!;
const at = (n: string, seq: number) => { const r = rec(n); return { h: rebuildHand(r, seq), seat: r.heroSeat!, cards: recordedHeroCards(r)! }; };
const agent = (c: object = CAND) => new BotAgent({ seed: 7, preflopCorrections: c });
const card = (s: string): CardId => parseCardStrict(s)!;
const cards = (s: string): [CardId, CardId] => [card(s.slice(0, 2)), card(s.slice(2, 4))];
const basis32 = (d: Decision) => d.basis.filter((b) => b.startsWith('phase 3.2B'));

/** A table of `players` dealt in (button on the last seat), then a scripted action list by position label up to Hero. */
function scripted(players: number, stackBB: number, script: [string, 'fold' | 'call' | 'raise' | 'check', number?][], extra: Partial<HandConfig> = {}): HandState {
  const BB = 2;
  const h = createHand({ handId: 't32b', tableSeats: 10, seats: Array.from({ length: players }, (_, i) => ({ seat: i + 1, playerId: `p${i + 1}`, name: `P${i + 1}`, stack: stackBB * BB })), buttonSeat: players, smallBlind: 1, bigBlind: BB, ...extra });
  for (const [label, kind, toBB] of script) {
    const s = h.seats.find((x) => x.pos?.label === label)!;
    expect(h.toAct, `script expects ${label} to act`).toBe(s.seat);
    applyAction(h, kind === 'raise' ? { seat: s.seat, kind, to: Math.round(toBB! * BB) } : { seat: s.seat, kind });
  }
  return h;
}
const heroOf = (h: HandState) => h.toAct!;

/** The decision is consistent with the gate text it reports: "call" iff the gate said call (when a gate ran). */
function gateConsistent(d: Decision): void {
  const g = basis32(d).find((b) => b.includes('price gate:'));
  if (!g) return;
  const said = /: (call|fold)$/.exec(g)![1];
  if (d.action === 'call') expect(said).toBe('call');
  if (said === 'fold') expect(d.action).not.toBe('call');
}

describe('inputs: the classifier reports the context the candidate reads', () => {
  it('Hero entry, open size bucket, callers, Hero commitment and dead money (h22 and h32)', () => {
    const a = at('22', 5);
    const c = classifyPreflop(a.h, a.seat);
    expect(c.heroEntry).toBe('blind');
    expect(c.openSizeBB).toBe(10);
    expect(c.openSizeBucket).toBe('very-large');
    expect(c.callerPositions).toEqual(['SB']);
    expect(c.heroCommittedBB).toBe(1);
    expect(c.provenance.rake).toBe('unavailable');
    expect(c.invalid).toEqual([]);
    const b = at('32', 5);
    const c2 = classifyPreflop(b.h, b.seat);
    expect(c2.openSizeBucket).toBe('standard');
    expect(c2.heroCommittedBB).toBe(0.5);
  });
  it('bucket boundaries: 3.5bb is standard, 6bb is large, above 6bb very large', () => {
    expect(openSizeBucket(2)).toBe('standard'); expect(openSizeBucket(3.5)).toBe('standard');
    expect(openSizeBucket(3.6)).toBe('large'); expect(openSizeBucket(6)).toBe('large'); expect(openSizeBucket(6.5)).toBe('very-large');
  });
  it('an open over limpers is sized without the conventional 1bb per limper', () => {
    const h = scripted(6, 100, [['UTG', 'call'], ['HJ', 'raise', 4.5]]);
    const c = classifyPreflop(h, heroOf(h));
    expect(c.opener!.overLimpers).toBe(1);
    expect(c.openSizeBB).toBe(3.5);
    expect(c.openSizeBucket).toBe('standard');
  });
  it('Hero entry: rfi, iso, limp, overlimp, call, 3bet', () => {
    const e = (h: HandState) => classifyPreflop(h, heroOf(h)).heroEntry;
    expect(e(scripted(6, 100, [['UTG', 'raise', 2.5], ['HJ', 'fold'], ['CO', 'fold'], ['BTN', 'raise', 7.5], ['SB', 'fold'], ['BB', 'fold']]))).toBe('rfi');
    expect(e(scripted(6, 100, [['UTG', 'call'], ['HJ', 'raise', 4], ['CO', 'fold'], ['BTN', 'fold'], ['SB', 'fold'], ['BB', 'fold'], ['UTG', 'raise', 12]]))).toBe('iso');
    expect(e(scripted(6, 100, [['UTG', 'call'], ['HJ', 'fold'], ['CO', 'fold'], ['BTN', 'fold'], ['SB', 'fold'], ['BB', 'raise', 5]]))).toBe('limp');
    expect(e(scripted(6, 100, [['UTG', 'call'], ['HJ', 'call'], ['CO', 'fold'], ['BTN', 'fold'], ['SB', 'fold'], ['BB', 'raise', 6], ['UTG', 'fold']]))).toBe('overlimp');
    expect(e(scripted(6, 100, [['UTG', 'raise', 2.5], ['HJ', 'call'], ['CO', 'fold'], ['BTN', 'raise', 10], ['SB', 'fold'], ['BB', 'fold'], ['UTG', 'fold']]))).toBe('call');
    expect(e(scripted(6, 100, [['UTG', 'raise', 2.5], ['HJ', 'raise', 8], ['CO', 'fold'], ['BTN', 'fold'], ['SB', 'fold'], ['BB', 'fold'], ['UTG', 'raise', 20]]))).toBe('3bet');
  });
  it('a re-entry live post is forced: Hero\'s entry is "posted", it is not a raise, and the call is the increment only', () => {
    const h = scripted(6, 100, [['UTG', 'raise', 3]], { extraPosts: [{ seat: 4, live: 2, dead: 1 }] });
    expect(seatOf(h, 4).pos!.label).toBe('HJ');
    const c = classifyPreflop(h, 4);
    expect(c.heroEntry).toBe('posted');
    expect(c.raises).toBe(1);
    expect(c.heroCommittedBB).toBe(1);
    expect(c.toCallBB).toBe(2);
    expect(c.deadMoneyBB).toBeCloseTo(0.5, 9); // the 1-chip dead post; every other chip is a live commitment
  });
});

describe('large-raise defence: the 2026-11-29 cases', () => {
  it('h22 Q8o (BB, 10bb open + SB call): the candidate folds through the heads-up-chart bound; the shipped engine still calls', () => {
    const { h, seat, cards: c } = at('22', 5);
    expect(agent({}).decideSync(h, seat, c, 2000).action).toBe('call');
    const d = agent().decideSync(h, seat, c, 2000);
    expect(d.action).toBe('fold');
    expect(d.preflop?.rule).toBe('overcall-bounded-by-hu-chart');
    expect(basis32(d).join(' ')).toMatch(/open 10\.0bb \(very-large\)/);
    expect(basis32(d).join(' ')).toMatch(/which folds this hand/);
  });
  it('h22 Q8o: the price gate alone would fold it as well (equity x realisation below the 30% price)', () => {
    const { h, seat, cards: c } = at('22', 5);
    const { villains } = engineView(h, seat, c, {}, 2000);
    const r = decidePreflop(h, seat, c, villains, new Map(), new Rng(7), 1, defaultLibrary(), CAND);
    expect(r.candidates[r.chosen].action).toBe('fold');
    const la = legalActions(h, seat)!;
    const g = priceGate(h, seat, c, villains, classifyPreflop(h, seat), new Rng(7), la.callAmount, potTotal(h), 0);
    expect(g.pass).toBe(false);
    expect(g.text).toMatch(/needs 30\.0%/);
  });
  it('h26 Q4o (BB, 9bb open + SB call): folds with neutral reads and with the live 1.06 read', () => {
    const { h, seat, cards: c } = at('26', 5);
    expect(agent().decideSync(h, seat, c, 2000).action).toBe('fold');
    const { villains } = engineView(h, seat, c, {}, 2000);
    const opener = villains.find((v) => v.line === 'open')!;
    const widened = villains.map((v) => (v === opener ? { ...v, range: scaleRangeSmooth(v.range, 1.06) } : v));
    const r = decidePreflop(h, seat, c, widened, new Map(), new Rng(7), 1, defaultLibrary(), CAND);
    expect(r.candidates[r.chosen].action).toBe('fold');
    expect(r.coverage.rule).toBe('overcall-bounded-by-hu-chart');
  });
  it('h10 65s (BTN vs a 5bb CO open): the 2.5bb chart is outside its size assumption, its 3-bet is not a value 3-bet, the gate folds', () => {
    const { h, seat, cards: c } = at('10', 4);
    const d = agent().decideSync(h, seat, c, 2000);
    expect(d.preflop?.rule).toBe('chart-outside-size');
    expect(d.action).toBe('fold');
    expect(basis32(d).join(' ')).toMatch(/needs 43\.5%/);
    gateConsistent(d);
  });
  it('h32 33 (SB vs a 3bb HJ open + CO call): standard size, decided by the heads-up-chart bound and the gate; the gate\'s price is the increment (Hero\'s small blind is sunk)', () => {
    const { h, seat, cards: c } = at('32', 5);
    const d = agent().decideSync(h, seat, c, 2000);
    expect(d.preflop?.rule).toBe('overcall-bounded-by-hu-chart');
    expect(basis32(d).join(' ')).toMatch(/needs 25\.0%/);
    gateConsistent(d);
  });
});

describe('large-raise defence: synthetic spots across sizes, stacks and callers', () => {
  const base: SweepSpot = { players: 4, hero: 'Qs8c', heroPos: 'BB', openerPos: 'CO', openBB: 10, callers: ['SB'], stackBB: 65.5 };
  it('Q8o and Q4o against 2, 2.5 and 3bb opens (with the caller): same rule, chart-bounded, decision consistent with the heads-up chart', () => {
    for (const hero of ['Qs8c', 'Qh4d']) for (const s of [2, 2.5, 3]) {
      const r = sweepRow({ ...base, hero, openBB: s }, CAND);
      expect(r.code).toBe('overcall-bounded-by-hu-chart');
      const hu = sweepRow({ ...base, hero, openBB: s, callers: [] }, CAND);
      expect(hu.code).toBe('chart-within-assumptions');
      // never wider than the heads-up chart for the same seats
      if (hu.freqs.fold === 1) expect(r.freqs.fold).toBe(1);
    }
  });
  it('small opens with no caller: the chart is used exactly as the shipped engine uses it (blind defence preserved)', () => {
    for (const hero of ['Qs8c', 'Qh4d', '6s5s', '3c3s', 'Kd9s', 'Ah5h', 'Tc9c', '8c7c']) for (const s of [2, 2.5, 3]) {
      const sp = { players: 6, hero, heroPos: 'BB', openerPos: 'CO', openBB: s, callers: [], stackBB: 100 };
      const a = sweepRow(sp), b = sweepRow(sp, CAND);
      expect(b.code).toBe('chart-within-assumptions');
      expect(b.freqs).toEqual(a.freqs);
    }
  });
  it('premium hands keep their value re-raise against 9 and 10bb opens, with and without a caller', () => {
    for (const hero of ['AsAh', 'KsKh', 'AsKs']) for (const s of [9, 10]) for (const callers of [[], ['SB']]) {
      const r = sweepRow({ ...base, hero, openBB: s, callers, stackBB: 100 }, CAND);
      expect(r.freqs.raise + r.freqs.allin).toBe(1);
    }
  });
  it('different stacks: at 20bb the computed all-in rule decides (unchanged); deeper, the candidate rule decides', () => {
    const r20 = sweepRow({ ...base, stackBB: 20 }, CAND);
    expect(r20.code).toBeUndefined();
    expect(r20.rule).toMatch(/^computed:/);
    for (const d of [30, 60, 100, 200]) expect(sweepRow({ ...base, stackBB: d }, CAND).freqs.call).toBe(0);
  });
  it('DEFECT F flipped: 65s no longer jams 20-30bb over a 5bb open; a premium still does', () => {
    for (const d of [20, 30]) {
      const r = sweepRow({ players: 5, hero: '6s5s', heroPos: 'BTN', openerPos: 'CO', openBB: 5, callers: [], stackBB: d }, CAND);
      expect(r.freqs.allin).toBe(0);
      const p = sweepRow({ players: 5, hero: 'AsAh', heroPos: 'BTN', openerPos: 'CO', openBB: 5, callers: [], stackBB: d }, CAND);
      expect(p.freqs.allin + p.freqs.raise).toBe(1);
    }
  });
  it('multiway ordering (DEFECT D flipped): with one caller 65s continues at least as often as Q8o, and no hand continues wider than heads-up', () => {
    const sp = (hero: string, callers: string[]) => ({ players: 8, hero, heroPos: 'BB', openerPos: 'CO', openBB: 3, callers, stackBB: 100 });
    const cont = (r: ReturnType<typeof sweepRow>) => 1 - r.freqs.fold;
    expect(cont(sweepRow(sp('6s5s', ['BTN']), CAND))).toBeGreaterThanOrEqual(cont(sweepRow(sp('Qs8c', ['BTN']), CAND)));
    for (const c of CLASS_ORDER.filter((_, i) => i % 7 === 0)) {
      const hero = c.name.length === 2 ? `${c.name[0]}s${c.name[1]}h` : c.name[2] === 's' ? `${c.name[0]}s${c.name[1]}s` : `${c.name[0]}s${c.name[1]}h`;
      const hu = sweepRow(sp(hero, []), CAND), mw = sweepRow(sp(hero, ['BTN']), CAND);
      if (hu.freqs.fold === 1) expect(mw.freqs.fold).toBe(1);
    }
  });
  it('heads-up tables are untouched (same decision, no rule code)', () => {
    for (const hero of ['Qs8c', '6s5s', '3c3s', 'AsKs']) for (const s of [2.5, 5, 10]) {
      const h = scripted(2, 100, [['BTN', 'raise', s]]);
      const a = agent({}).decideSync(h, heroOf(h), cards(hero), 2000), b = agent().decideSync(h, heroOf(h), cards(hero), 2000);
      expect(b.label).toBe(a.label);
      expect(b.preflop?.rule).toBeUndefined();
    }
  });
});

describe('range consistency: continuations ranked within the range Hero entered with', () => {
  it('65s after Hero\'s own isolation raise faces a 3-bet: ranked within Hero\'s isolation range, then price-gated', () => {
    const h = scripted(6, 100, [['UTG', 'call'], ['HJ', 'fold'], ['CO', 'fold'], ['BTN', 'raise', 4], ['SB', 'fold'], ['BB', 'fold'], ['UTG', 'raise', 12]]);
    const d = agent().decideSync(h, heroOf(h), cards('6s5s'), 2000);
    expect(classifyPreflop(h, heroOf(h)).heroEntry).toBe('iso');
    expect(d.preflop?.rule).toBe('vs-3bet-entering-range');
    expect(basis32(d).join(' ')).toMatch(/entered with iso to 4\.0bb/);
    expect(basis32(d).join(' ')).toMatch(/Hero's entering range \(.*BTN-ISO/);
    gateConsistent(d);
  });
  it('QJs after Hero limps and faces a raise: ranked within Hero\'s limp range, then price-gated', () => {
    const h = scripted(6, 100, [['UTG', 'call'], ['HJ', 'fold'], ['CO', 'fold'], ['BTN', 'call'], ['SB', 'fold'], ['BB', 'raise', 6], ['UTG', 'fold']]);
    const d = agent().decideSync(h, heroOf(h), cards('QsJs'), 2000);
    expect(d.preflop?.rule).toBe('after-limp-entering-range');
    expect(basis32(d).join(' ')).toMatch(/Hero's limp range/);
    expect(basis32(d).join(' ')).toMatch(/rank \d+%/);
    gateConsistent(d);
  });
  it('facing a 3-bet after a standard first-in open: the chart is used as-is (same decision as the shipped engine)', () => {
    for (const hero of ['AsQs', 'Tc9c', '6s5s', 'KdJc']) {
      const h = scripted(6, 100, [['UTG', 'fold'], ['HJ', 'fold'], ['CO', 'raise', 2.5], ['BTN', 'raise', 7.5], ['SB', 'fold'], ['BB', 'fold']]);
      const a = agent({}).decideSync(h, heroOf(h), cards(hero), 2000), b = agent().decideSync(h, heroOf(h), cards(hero), 2000);
      expect(b.preflop?.rule).toBe('chart-within-assumptions');
      expect(b.label).toBe(a.label);
    }
  });
  it('facing a 3-bet after a LARGER opening raise (Hero opened to 5bb): outside the chart, ranked within Hero\'s opening range and price-gated', () => {
    const h = scripted(6, 100, [['UTG', 'fold'], ['HJ', 'fold'], ['CO', 'raise', 5], ['BTN', 'raise', 15], ['SB', 'fold'], ['BB', 'fold']]);
    const d = agent().decideSync(h, heroOf(h), cards('Tc9c'), 2000);
    expect(d.preflop?.rule).toBe('vs-3bet-entering-range');
    expect(basis32(d).join(' ')).toMatch(/entered with rfi to 5\.0bb/);
    gateConsistent(d);
  });
  it('Hero flat-called and faces a 3-bet: no longer "top 2% or fold"; ranked within Hero\'s flat range and price-gated', () => {
    const h = scripted(6, 100, [['UTG', 'raise', 2.5], ['HJ', 'call'], ['CO', 'fold'], ['BTN', 'raise', 10], ['SB', 'fold'], ['BB', 'fold'], ['UTG', 'fold']]);
    const d = agent().decideSync(h, heroOf(h), cards('8s8h'), 2000);
    expect(d.preflop?.rule).toBe('flat-then-3bet-entering-range');
    gateConsistent(d);
  });
  it('existing Hero commitment: in the gate, the price is the increment over the pot after the call', () => {
    const h = scripted(6, 100, [['UTG', 'fold'], ['HJ', 'fold'], ['CO', 'raise', 2.5], ['BTN', 'call']]);
    const seat = heroOf(h);
    expect(seatOf(h, seat).pos!.label).toBe('SB');
    const d = agent().decideSync(h, seat, cards('Tc9c'), 2000);
    const la = legalActions(h, seat)!;
    const need = (100 * la.callAmount / (potTotal(h) + la.callAmount)).toFixed(1);
    expect(la.callAmount).toBe(4);  // 2.5bb open (5 chips) minus the 1-chip small blind already in
    const g = basis32(d).find((b) => b.includes('price gate:'));
    if (g) expect(g).toContain(`needs ${need}%`);
  });
});

describe('opponent model: smooth widening and the large-open hypotheses', () => {
  it('DEFECT C flipped: scaleRangeSmooth widens in proportion (no step at 5%), narrowing unchanged', () => {
    const lib = defaultLibrary();
    const m = lib.find({ scenario: 'rfi', players: 6, heroBehind: 3, effStackBB: 100 })!;
    const base = rangeFromClasses(lib.classWeights(m, ['raise', 'allin']));
    const f = (s: number) => rangeFraction(scaleRangeSmooth(base, s)) / rangeFraction(base);
    for (const s of [1.01, 1.04, 1.05, 1.06, 1.1, 1.2, 1.5]) expect(f(s)).toBeCloseTo(s, 3);
    expect(rangeFraction(scaleRangeSmooth(base, 0.9))).toBeCloseTo(rangeFraction(scaleRange(base, 0.9)), 9);
    expect(scaleRangeSmooth(base, 1)).toBe(base);
  });
  it('a large open is evaluated against a stated 50/50 mixture of two hypotheses; a standard open is not', () => {
    const big = at('10', 4);
    expect(basis32(agent().decideSync(big.h, big.seat, big.cards, 2000)).join(' ')).toMatch(/50\/50 mixture of its modelled range and the strongest 80%/);
    const std = at('32', 5);
    expect(basis32(agent().decideSync(std.h, std.seat, std.cards, 2000)).join(' ')).not.toMatch(/mixture/);
  });
});

describe('safety', () => {
  it('a raise with a missing or invalid size: the state is flagged, the shipped rule decides, the action is legal', () => {
    const h = scripted(6, 100, [['UTG', 'fold'], ['HJ', 'fold'], ['CO', 'raise', 3], ['BTN', 'fold'], ['SB', 'fold']]);
    const raise = h.events.find((e) => e.kind === 'raise')!;
    (raise as { to: number }).to = Number.NaN;
    const c = classifyPreflop(h, heroOf(h));
    expect(c.invalid.join(' ')).toMatch(/raise size missing or invalid/);
    expect(c.provenance.sizes).toBe('missing');
    const d = agent().decideSync(h, heroOf(h), cards('Qs8c'), 2000);
    expect(d.preflop?.rule).toBe('invalid-state');
    expect(validateAction(h, { seat: heroOf(h), kind: d.action, to: d.to })).toBeNull();
  });
  it('a small raise over many limpers (development benchmark regression: the open size was 0 and the candidate threw)', () => {
    const h = scripted(9, 100, [['UTG', 'call'], ['UTG+1', 'call'], ['MP', 'call'], ['LJ', 'call'], ['HJ', 'raise', 4], ['CO', 'fold'], ['BTN', 'fold'], ['SB', 'fold']]);
    const c = classifyPreflop(h, heroOf(h));
    expect(c.openSizeBB).toBe(2);
    expect(c.openSizeBucket).toBe('standard');
    for (const hero of ['Qs8c', '6s5s', 'AsAh']) {
      const d = agent().decideSync(h, heroOf(h), cards(hero), 2000);
      expect(d.preflop?.rule).toBeDefined();
      expect(validateAction(h, { seat: heroOf(h), kind: d.action, to: d.to })).toBeNull();
    }
  });
  it('missing opponent range data: no call is justified, nothing throws, the action is legal', () => {
    const { h, seat, cards: c } = at('22', 5);
    const r = decidePreflop(h, seat, c, [], new Map(), new Rng(7), 1, defaultLibrary(), CAND);
    const a = r.candidates[r.chosen];
    expect(a.action).not.toBe('call');
    expect(validateAction(h, { seat, kind: a.action, to: a.to })).toBeNull();
  });
  it('an opener seated earlier than any chart seat (9-handed UTG) never borrows the 6-max UTG chart in the overcall bound', () => {
    const r = sweepRow({ players: 9, hero: 'Qs8c', heroPos: 'BB', openerPos: 'UTG', openBB: 3, callers: ['CO'], stackBB: 100 }, CAND);
    expect(r.code).toBe('band-gated');
  });
  it('no illegal action and no legality-gate replacement over every 7th hand class in eight facing-raise spots', () => {
    const spots: SweepSpot[] = [
      { players: 6, hero: '', heroPos: 'BB', openerPos: 'CO', openBB: 2.5, callers: [], stackBB: 100 },
      { players: 6, hero: '', heroPos: 'BB', openerPos: 'CO', openBB: 10, callers: ['SB'], stackBB: 100 },
      { players: 9, hero: '', heroPos: 'BTN', openerPos: 'UTG', openBB: 7, callers: ['HJ'], stackBB: 40 },
      { players: 9, hero: '', heroPos: 'SB', openerPos: 'MP', openBB: 4, callers: [], stackBB: 25 },
      { players: 4, hero: '', heroPos: 'BTN', openerPos: 'CO', openBB: 5, callers: [], stackBB: 18 },
      { players: 6, hero: '', heroPos: 'CO', openerPos: 'UTG', openBB: 3, callers: ['HJ'], stackBB: 200 },
      { players: 8, hero: '', heroPos: 'BB', openerPos: 'MP', openBB: 12, callers: ['CO', 'BTN'], stackBB: 60 },
      { players: 5, hero: '', heroPos: 'HJ', openerPos: 'HJ', openBB: 3, callers: [], stackBB: 100 },
    ].filter((s) => s.heroPos !== s.openerPos);
    for (const sp of spots) for (const c of CLASS_ORDER.filter((_, i) => i % 7 === 3)) {
      const hero = c.name.length === 2 ? `${c.name[0]}s${c.name[1]}h` : c.name[2] === 's' ? `${c.name[0]}s${c.name[1]}s` : `${c.name[0]}s${c.name[1]}h`;
      const r = sweepRow({ ...sp, hero }, CAND);
      expect(r.freqs.fold + r.freqs.call + r.freqs.raise + r.freqs.allin).toBeCloseTo(1, 9);
      expect(r.rule).not.toMatch(/^safety:/);
    }
  });
  it('production default: the candidate is OFF (versions 1, 2 and 3), registration precedence, and nothing in the extension sets it', () => {
    const a = new BotAgent({ seed: 7 }) as unknown as { corrections: Record<string, unknown>; library: { precedence: string } };
    expect(a.corrections.contextual ?? false).toBe(false);
    expect(a.corrections.priceAware ?? false).toBe(false);
    expect(a.library.precedence).toBe('registration');
    for (const dir of ['src/bot/ext', 'src/bot/adapter']) {
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) expect(fs.readFileSync(`${dir}/${f}`, 'utf8')).not.toMatch(/contextual\s*:/);
    }
  });
});
