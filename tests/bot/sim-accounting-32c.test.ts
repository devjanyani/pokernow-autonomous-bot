// Phase 3.2C: evaluator accounting. The rules engine's own pot, side-pot, uncalled-bet, odd-chip and conservation
// tests live in tests/bot/engine.test.ts; these check the session and benchmark layers built on it
// (src/bot/sim/table.ts playSession / bb100 / pairedDiff, sim/bot/v4-bench.ts runCell / rakedNet / opponent seeding).
import { describe, expect, it } from 'vitest';
import { HandResult, Policy, PolicyView, bb100, pairedDiff, playSession } from '../../src/bot/sim/table';
import { potBreakdown, potTotal } from '../../src/bot/table/engine';
import { cells32b, opponentFor, rakedNet, runCell } from '../../sim/bot/v4-bench';

type Act = ReturnType<Policy['act']>;
const scripted = (name: string, f: (v: PolicyView) => Act): Policy => ({ name, act: f });
const checkFold = (v: PolicyView): Act => ({ kind: v.la.canCheck ? 'check' : 'fold' });
const checkCall = (v: PolicyView): Act => ({ kind: v.la.canCheck ? 'check' : 'call' });
const jam = (v: PolicyView): Act => (v.la.canRaise ? { kind: v.la.raiseKind, to: v.la.maxRaiseTo } : checkCall(v));

async function collect(players: { playerId: string; policy: Policy }[], hands: number, seed: number, extra: Partial<Parameters<typeof playSession>[0]> = {}) {
  const rs: HandResult[] = [];
  const res = await playSession({ players, hands, seed, smallBlind: 50, bigBlind: 100, startStack: 10000, mode: 'cash', onHand: (r) => rs.push(r), ...extra });
  return { rs, res };
}

describe('session accounting (cash)', () => {
  it('conserves chips per hand, resets stacks every hand, posts exactly the blinds, and totals match the per-hand nets', async () => {
    const players = ['a', 'b', 'c', 'd'].map((id, i) => ({ playerId: id, policy: scripted(id, i % 2 ? checkCall : jam) }));
    const { rs, res } = await collect(players, 120, 4242);
    const sums = new Map<string, number>();
    for (const r of rs) {
      let net = 0;
      for (const v of r.nets.values()) net += v;
      expect(Math.abs(net)).toBeLessThan(1e-9);
      for (const s of r.h.seats) {
        expect(s.startStack).toBe(10000);
        expect(r.nets.get(s.seat)!).toBeGreaterThanOrEqual(-10000);
        sums.set(s.playerId, (sums.get(s.playerId) ?? 0) + r.nets.get(s.seat)! / 100);
      }
      const posts = r.h.events.filter((e) => e.kind.startsWith('post'));
      expect(posts.map((e) => [e.kind, e.amount])).toEqual([['post-sb', 50], ['post-bb', 100]]);
    }
    for (const [id, t] of res.totals) expect(t.net).toBeCloseTo(sums.get(id)!, 6);
  });

  it('settles uneven all-ins: nobody loses more than their stack or wins more than they could cover from each opponent', async () => {
    const stacks = [1500, 4000, 9000, 20000];
    const players = stacks.map((_, i) => ({ playerId: `p${i}`, policy: scripted(`p${i}`, jam) }));
    const { rs } = await collect(players, 80, 77, { stacks });
    let multi = 0;
    for (const r of rs) {
      const st = new Map(r.h.seats.map((s) => [s.seat, s.startStack]));
      if (r.h.seats.filter((s) => s.allIn).length >= 3) multi++;
      for (const s of r.h.seats) {
        const n = r.nets.get(s.seat)!;
        expect(n).toBeGreaterThanOrEqual(-st.get(s.seat)! - 1e-9);
        let cover = 0;
        for (const o of r.h.seats) if (o.seat !== s.seat) cover += Math.min(st.get(s.seat)!, st.get(o.seat)!);
        expect(n).toBeLessThanOrEqual(cover + 1e-9);
      }
    }
    expect(multi).toBeGreaterThan(40); // side pots were actually exercised
  });

  it('charges a fold exactly what was already in, and a call-then-fold exactly the incremental call on top', async () => {
    // Seat order is fixed; the button rotates. "hero" folds everything except: from the big blind it calls one raise
    // and then folds the flop to a bet.
    const raiser = scripted('raiser', (v) => (v.h.street === 'preflop' && v.h.raisesThisStreet === 0 && v.la.canRaise ? { kind: 'raise', to: 300 } : v.h.street === 'flop' && v.la.canRaise ? { kind: v.la.raiseKind, to: v.la.minRaiseTo } : checkCall(v)));
    const hero = scripted('hero', (v) => (v.h.street === 'preflop' && v.h.seats.find((s) => s.seat === v.seat)!.pos!.isBigBlind && v.la.canCall ? { kind: 'call' } : checkFold(v)));
    const { rs } = await collect([{ playerId: 'hero', policy: hero }, { playerId: 'r', policy: raiser }, { playerId: 'f', policy: scripted('f', checkFold) }], 30, 5);
    const seen = new Set<string>();
    for (const r of rs) {
      const hs = r.h.seats.find((s) => s.playerId === 'hero')!;
      const net = r.nets.get(hs.seat)!;
      if (hs.pos!.isSmallBlind) { expect(net).toBe(-50); seen.add('sb'); }
      else if (hs.pos!.isBigBlind) { expect(net).toBe(-300); seen.add('bb'); }   // 100 blind + 200 call, folds the flop
      else { expect(net).toBe(0); seen.add('btn'); }
    }
    expect(seen).toEqual(new Set(['sb', 'bb', 'btn']));
  });

  it('ignores tournament blind levels in cash mode', async () => {
    const players = ['a', 'b', 'c'].map((id) => ({ playerId: id, policy: scripted(id, checkCall) }));
    const { rs } = await collect(players, 30, 9, { levels: [{ hands: 5, smallBlind: 50, bigBlind: 100 }, { hands: 5, smallBlind: 500, bigBlind: 1000 }] });
    for (const r of rs) { expect(r.h.bigBlind).toBe(100); for (const s of r.h.seats) expect(s.startStack).toBe(10000); }
  });
});

describe('pairing and rotation', () => {
  it('deals the same cards to every seat on the same deal whatever the measured seat does', async () => {
    const cards = (rs: HandResult[]) => rs.map((r) => [...r.holes.entries()].map(([s, c]) => `${s}:${c.join(',')}`).join(' '));
    const opp = (id: string) => ({ playerId: id, policy: scripted(id, checkCall) });
    const a = await collect([{ playerId: 'hero', policy: scripted('x', jam) }, opp('o1'), opp('o2'), opp('o3'), opp('o4'), opp('o5')], 60, 31);
    const b = await collect([{ playerId: 'hero', policy: scripted('y', checkFold) }, opp('o1'), opp('o2'), opp('o3'), opp('o4'), opp('o5')], 60, 31);
    expect(cards(a.rs)).toEqual(cards(b.rs));
  });

  it('rotates the button so the measured seat plays every position equally often', async () => {
    const players = ['hero', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ playerId: id, policy: scripted(id, checkFold) }));
    const { rs } = await collect(players, 600, 3);
    const by = new Map<string, number>();
    for (const r of rs) { const l = r.h.seats.find((s) => s.playerId === 'hero')!.pos!.label; by.set(l, (by.get(l) ?? 0) + 1); }
    expect(by.size).toBe(6);
    for (const n of by.values()) expect(n).toBe(100);
  });

  it('seeds self-play opponents by seat, so a cell does not depend on what ran before it in the process (Phase 3.2C fix)', async () => {
    // Before 3.2C the version 2 opponents took seeds from a module counter (500 + k mod 8, k counting every opponent
    // ever built), so two engines on the same "paired" cell met differently seeded opponents.
    const self = cells32b().find((c) => c.id === 'b-six-self-100')!;
    const a = await runCell(self, 'v2', 12, 99321, 30);
    const b = await runCell(self, 'v2', 12, 99321, 30);
    expect(b.hash).toBe(a.hash);
    expect(opponentFor('bot-v2', 3).name).toBe('bot-v2');
  }, 240000);
});

describe('statistics', () => {
  it('bb/100 and its 95% interval match a hand computation; a paired difference of identical runs is exactly zero', () => {
    const xs = [1, -2, 3, 0.5, -1.5, 2];
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1));
    const r = bb100(xs);
    expect(r.bb100).toBeCloseTo(100 * mean, 9);
    expect(r.ci95).toBeCloseTo(196 * sd / Math.sqrt(xs.length), 9);
    const d = pairedDiff(xs, xs);
    expect(d.bb100).toBe(0);
    expect(d.ci95).toBe(0);
    // The paired interval is computed on per-deal differences, not from the two marginal intervals.
    const ys = xs.map((x) => x + 0.1);
    expect(pairedDiff(ys, xs).bb100).toBeCloseTo(10, 9);
    expect(pairedDiff(ys, xs).ci95).toBeCloseTo(0, 9);
  });

  it('rake: no flop no drop, capped, charged only to winners in proportion to winnings', async () => {
    const players = ['hero', 'b', 'c'].map((id) => ({ playerId: id, policy: scripted(id, checkCall) }));
    const { rs } = await collect(players, 60, 12);
    let flops = 0;
    for (const r of rs) {
      const hs = r.h.seats.find((s) => s.playerId === 'hero')!;
      const net = r.nets.get(hs.seat)!, raked = rakedNet(r, hs.seat, { pct: 0.05, capBB: 3 });
      if (r.h.board.length < 3 || net <= 0) { expect(raked).toBe(net); continue; }
      flops++;
      let won = 0;
      for (const v of r.nets.values()) if (v > 0) won += v;
      const contested = potTotal(r.h) - (potBreakdown(r.h).uncalled?.amount ?? 0);
      expect(net - raked).toBeCloseTo(Math.min(300, 0.05 * contested) * (net / won), 9);
    }
    expect(flops).toBeGreaterThan(5);
  });
});
