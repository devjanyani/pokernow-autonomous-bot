// Phase 3.2D: the duplicate-deal mode of src/bot/sim/table.ts playSession and its use by sim/bot/v4-bench.ts runCell.
// Correct pairing, equal exposure, no future or hidden-card leakage, no bias, and the batch-means statistics.
import { describe, expect, it } from 'vitest';
import { randomPolicy } from '../../src/bot/sim/policies';
import { HandResult, Policy, PolicyView, playSession } from '../../src/bot/sim/table';
import { batchMeans, requiredHands, T19, varPerHand } from '../../sim/bot/d32-report';
import { cells32b, runCell } from '../../sim/bot/v4-bench';

const holesBySeat = (r: HandResult) => [...r.holes.entries()].sort((a, b) => a[0] - b[0]).map(([s, c]) => `${s}:${c.join(',')}`).join(' ');

async function session(players: { playerId: string; policy: Policy }[], hands: number, seed: number, duplicate: boolean) {
  const rs: HandResult[] = [];
  const res = await playSession({ players, hands, seed, smallBlind: 50, bigBlind: 100, startStack: 10000, mode: 'cash', duplicate, onHand: (r) => rs.push(r) });
  return { rs, res };
}
const six = (mk: (id: string) => Policy) => ['hero', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ playerId: id, policy: mk(id) }));

describe('duplicate deals (playSession)', () => {
  it('replays one deck per deal: same cards per physical seat and same board in every rotation; each player holds every seat once', async () => {
    const { rs } = await session(six(() => randomPolicy()), 60, 101, true);
    expect(rs.length).toBe(60);
    for (let d = 0; d < 10; d++) {
      const deal = rs.slice(d * 6, d * 6 + 6);
      expect(new Set(deal.map(holesBySeat)).size).toBe(1);
      expect(new Set(deal.map((r) => r.h.buttonSeat)).size).toBe(1);
      // Boards: the dealt part of the same 5 cards (shorter when the hand ended early).
      const full = deal.reduce((a, r) => (r.h.board.length > a.length ? r.h.board : a), [] as number[]);
      for (const r of deal) expect(full.slice(0, r.h.board.length)).toEqual(r.h.board);
      for (const id of ['hero', 'b', 'f']) {
        const seats = deal.map((r) => r.h.seats.find((s) => s.playerId === id)!.seat);
        const labels = deal.map((r) => r.h.seats.find((s) => s.playerId === id)!.pos!.label);
        expect(new Set(seats).size).toBe(6);
        expect(new Set(labels).size).toBe(6);
      }
    }
  });

  it('is unbiased: identical policies give the measured player exactly zero on every deal (ordinary mode does not)', async () => {
    const dup = await session(six(() => randomPolicy()), 240, 202, true);
    for (const x of dup.res.totals.get('hero')!.perDeal) expect(Math.abs(x)).toBeLessThan(1e-9);
    const ord = await session(six(() => randomPolicy()), 240, 202, false);
    expect(ord.res.totals.get('hero')!.perDeal.some((x) => Math.abs(x) > 0.5)).toBe(true);
  });

  it('shows a policy only its own cards and the board dealt so far', async () => {
    const seen: string[] = [];
    const spy = (id: string): Policy => ({
      name: id,
      act(v: PolicyView) {
        const n = { preflop: 0, flop: 3, turn: 4, river: 5 }[v.h.street];
        if (v.h.board.length !== n) seen.push(`board ${v.h.board.length} on ${v.h.street}`);
        if (Object.keys(v).sort().join(',') !== 'h,hole,la,rng,seat') seen.push('extra view field');
        if (JSON.stringify(v.h).includes('hole')) seen.push('hole cards in the hand state');
        return { kind: v.la.canCheck ? 'check' : 'call' };
      },
    });
    await session(six(spy), 60, 303, true);
    expect(seen).toEqual([]);
  });
});

describe('duplicate deals in the benchmark harness (runCell)', () => {
  const self = cells32b().find((c) => c.id === 'b-six-self-100')!;
  it('pairs engines on identical decks and seats, is reproducible, and averages each deal over its six hands', async () => {
    const decks = (e: 'v2' | 'neg-nit') => { const out: string[] = []; const nets: number[] = []; return { out, nets, run: () => runCell(self, e, 4, 99401, 30, { onHand: (r, s) => { out.push(holesBySeat(r)); nets.push((r.nets.get(s) ?? 0) / 100); } }, { duplicate: true }) }; };
    const a = decks('v2'), b = decks('neg-nit'), a2 = decks('v2');
    const ra = await a.run(), rb = await b.run(), ra2 = await a2.run();
    expect(ra.deals).toBe(4); expect(ra.hands).toBe(24); expect(ra.duplicate).toBe(true);
    expect(b.out).toEqual(a.out);                       // same cards to the same physical seats, hand by hand
    expect(ra2.hash).toBe(ra.hash);                     // reproducible
    for (let d = 0; d < 4; d++) expect(ra.perDeal[d]).toBeCloseTo(a.nets.slice(d * 6, d * 6 + 6).reduce((x, y) => x + y, 0) / 6, 9);
    expect(rb.stats.illegal).toBe(0);
  }, 300000);

  it('leaves ordinary runs unchanged (one hand per deal)', async () => {
    const r = await runCell(self, 'neg-nit', 6, 99402, 30);
    expect(r.deals).toBe(6); expect(r.duplicate).toBeUndefined();
  }, 120000);
});

describe('batch-means statistics (sim/bot/d32-report.ts)', () => {
  it('computes the batch-means interval and the required sample size by hand', () => {
    const xs = Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : -1) + (i < 20 ? 0.5 : -0.5));   // 20 batches of 2
    const bm = batchMeans(xs);
    expect(bm.batch).toBe(2);
    expect(bm.bb100).toBeCloseTo(0, 9);
    // batch means: ten of 0.5 and ten of -0.5 -> sd = sqrt(20 * 0.25 / 19)
    expect(bm.ci95).toBeCloseTo(100 * T19 * Math.sqrt((20 * 0.25) / 19 / 20), 9);
    expect(varPerHand([1, -1, 1, -1], 6)).toBeCloseTo((4 / 3) * 6, 9);
    // sigma = 25bb per hand: n = 625 * (2.8016 / 0.5)^2 ≈ 19,623
    expect(requiredHands(625)).toBe(Math.ceil(625 * ((1.959964 + 0.841621) / 0.5) ** 2));
  });
});
