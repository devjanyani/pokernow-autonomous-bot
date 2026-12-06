// Phase 3.2F: deterministic behaviour of the adaptive preflop opponent (src/bot/sim/adaptive.ts), situations A-J of
// reports/PHASE_3_2F_ADAPTIVE_OPPONENT.md §4.
import { describe, expect, it } from 'vitest';
import { CardId, parseCards } from '../../src/bot/cards';
import { CLASS_ORDER } from '../../src/bot/ranges/range';
import { ADAPTIVE_SPEC, adaptiveOverride, adaptivePolicy, foldEstimate, PlayerProfile, preflopOpportunities } from '../../src/bot/sim/adaptive';
import { HandState, legalActions } from '../../src/bot/table/engine';
import { Policy, playSession } from '../../src/bot/sim/table';
import { act, mk } from './helpers';

// Six-handed, 100bb (bb = 100). Seats 0-5, button 0: SB 1, BB 2, UTG 3, MP 4, CO 5.
const table = () => mk(6, { button: 0, sb: 50, bb: 100, stacks: Array(6).fill(10000) });
const holeOf = (cls: string): [CardId, CardId] => {
  const [a, b] = [cls[0], cls[1]];
  const c = parseCards(a === b ? `${a}h ${b}c` : cls.endsWith('s') ? `${a}h ${b}h` : `${a}h ${b}c`);
  return [c[0], c[1]];
};
/** Fold to the given seat (preflop order 3, 4, 5, 0, 1, 2). */
const foldTo = (h: HandState, seat: number) => { while (h.toAct !== seat) act(h, 'fold'); return h; };
const prof = (o: Partial<{ bb: [number, number]; other: [number, number]; tb: [number, number] }>): PlayerProfile => ({
  open: { BB: { n: o.bb?.[0] ?? 0, f: o.bb?.[1] ?? 0 }, other: { n: o.other?.[0] ?? 0, f: o.other?.[1] ?? 0 } },
  threeBet: { n: o.tb?.[0] ?? 0, f: o.tb?.[1] ?? 0 },
});
/** Hand classes (by percentile) for which the policy steals from `seat`, v2 having folded. */
const steals = (seat: number, profiles: Map<string, PlayerProfile>) => {
  const h = foldTo(table(), seat);
  const la = legalActions(h)!;
  return CLASS_ORDER.filter((c) => adaptiveOverride({ h, seat, hole: holeOf(c.name), la }, 'fold', profiles)?.kind === 'steal');
};
const S = ADAPTIVE_SPEC;
const overFolderBB = () => prof({ bb: [40, 38] });                            // 95% fold to opens over 40 chances

describe('A-B: no history, small samples', () => {
  it('A: with no history the policy never deviates from version 2 in any position, hand or spot', () => {
    for (const seat of [3, 4, 5, 0, 1]) expect(steals(seat, new Map())).toEqual([]);
    expect(foldEstimate(undefined, 'BB')).toEqual({ g: S.priorFoldToOpen.BB, credible: false, n: 0 });
  });
  it('B: three folds in three chances are not proof of over-folding', () => {
    const p = prof({ bb: [3, 3] });
    expect(foldEstimate(p, 'BB').credible).toBe(false);
    expect(foldEstimate(p, 'BB').g).toBe(S.priorFoldToOpen.BB);                // never credited above the prior
    expect(steals(1, new Map([['p2', p]]))).toEqual([]);
    expect(steals(0, new Map([['p2', p]]))).toEqual([]);
  });
});

describe('C-F: over-folding, normal, sticky, several players behind', () => {
  it('C: credible over-folding in the big blind widens stealing from the small blind and the button, monotone in hand strength', () => {
    const m = new Map([['p2', overFolderBB()]]);
    const sb = steals(1, m), btn = steals(0, m);
    expect(sb.length).toBeGreaterThan(20);
    expect(btn.length).toBeGreaterThan(0);
    for (const [list, cap] of [[sb, S.stealMaxPct.SB], [btn, S.stealMaxPct.BTN]] as const) {
      for (const c of list) expect((c.start + c.end) / 2).toBeLessThanOrEqual(cap);
      // monotone: if a hand steals, every stronger hand within the cap steals too
      const worst = Math.max(...list.map((c) => CLASS_ORDER.indexOf(c)));
      expect(list.length).toBe(worst + 1);
    }
  });
  it('D: normal folding (the prior rate over many chances) leaves the policy at version 2', () => {
    const n = 300;
    const m = new Map([['p1', prof({ other: [n, Math.round(n * S.priorFoldToOpen.other)] })], ['p2', prof({ bb: [n, Math.round(n * S.priorFoldToOpen.BB)] })]]);
    for (const seat of [5, 0, 1]) expect(steals(seat, m)).toEqual([]);
  });
  it('E: sticky players are never stolen from or 3-bet light', () => {
    const m = new Map([['p1', prof({ other: [200, 60] })], ['p2', prof({ bb: [200, 40] })], ['p5', prof({ tb: [50, 10] })]]);
    for (const seat of [5, 0, 1]) expect(steals(seat, m)).toEqual([]);
    const h = table(); foldTo(h, 5); act(h, 'raise', 250); act(h, 'fold'); act(h, 'fold');   // CO opens, BTN and SB fold
    for (const c of CLASS_ORDER) expect(adaptiveOverride({ h, seat: 2, hole: holeOf(c.name), la: legalActions(h)! }, 'call', m)).toBeNull();
  });
  it('F: each player behind counts separately: a sticky small blind cancels a big-blind over-folder for a button steal', () => {
    const bbF = prof({ bb: [40, 34] });                                         // 85%: credible, moderate
    const withNormalSB = steals(0, new Map([['p2', bbF]]));
    const withStickySB = steals(0, new Map([['p2', bbF], ['p1', prof({ other: [200, 50] })]]));
    const withFoldingSB = steals(0, new Map([['p2', bbF], ['p1', prof({ other: [200, 196] })]]));
    expect(withStickySB.length).toBeLessThan(withNormalSB.length);
    expect(withStickySB).toEqual([]);
    expect(withFoldingSB.length).toBeGreaterThan(withNormalSB.length);
  });
});

describe('G: position', () => {
  it('never steals from early or middle position; CO ⊆ BTN-sized ranges; blinds vs button order respected', () => {
    const everyone = new Map(['p0', 'p1', 'p2', 'p3', 'p4', 'p5'].map((id) => [id, id === 'p2' ? prof({ bb: [100, 97] }) : prof({ other: [100, 97] })]));
    expect(steals(3, everyone)).toEqual([]);                                   // UTG
    expect(steals(4, everyone)).toEqual([]);                                   // MP
    const co = steals(5, everyone).length, btn = steals(0, everyone).length, sb = steals(1, everyone).length;
    expect(co).toBeGreaterThan(0);
    expect(co).toBeLessThanOrEqual(btn);
    expect(btn).toBeLessThanOrEqual(sb);
  });
  it('does not steal with a short effective stack', () => {
    const h = mk(6, { button: 0, sb: 50, bb: 100, stacks: [1200, 1200, 1200, 1200, 1200, 1200] });
    foldTo(h, 1);
    const m = new Map([['p2', prof({ bb: [100, 99] })]]);
    for (const c of CLASS_ORDER) expect(adaptiveOverride({ h, seat: 1, hole: holeOf(c.name), la: legalActions(h)! }, 'fold', m)).toBeNull();
  });
  it('3-bets a credibly over-folding opener only from where the price works, and only hands within the cap', () => {
    const m = new Map([['p5', prof({ tb: [30, 28] })]]);
    const h = table(); foldTo(h, 5); act(h, 'raise', 250); act(h, 'fold'); act(h, 'fold');
    const la = legalActions(h)!;
    const tb = CLASS_ORDER.filter((c) => adaptiveOverride({ h, seat: 2, hole: holeOf(c.name), la }, 'call', m)?.kind === '3bet');
    expect(tb.length).toBeGreaterThan(0);
    for (const c of tb) expect((c.start + c.end) / 2).toBeLessThanOrEqual(S.threeBetMaxPct);
    const o = adaptiveOverride({ h, seat: 2, hole: holeOf(tb[0].name), la }, 'call', m)!;
    expect(o.to).toBe(250 * S.threeBetMult.OOP);
  });
});

describe('H-J: reproducibility, information, legality', () => {
  const folder = (id: string): Policy => ({ name: `secret-label-${id}`, act: (v) => (v.h.street === 'preflop' && !v.la.canCheck ? { kind: 'fold' } : v.la.canCheck ? { kind: 'check' } : { kind: 'call' }) });
  const session = async (seed: number, stacks?: number[]) => {
    const ads = [0, 1, 2].map((i) => adaptivePolicy({ seed: 500 + i, samples: 30 }));
    const views: string[] = [];
    const spy = (p: Policy): Policy => ({ name: p.name, observe: p.observe?.bind(p), act: (v) => { views.push(JSON.stringify(v.h)); return p.act(v); } });
    const players = [...ads.map((p, i) => ({ playerId: `a${i}`, policy: spy(p) })), ...['f0', 'f1', 'f2'].map((id) => ({ playerId: id, policy: folder(id) }))];
    const events: string[] = [];
    const res = await playSession({ players, hands: 240, seed, smallBlind: 50, bigBlind: 100, startStack: 10000, stacks, mode: 'cash', onHand: (r) => events.push(r.h.events.map((e) => `${e.seat}${e.kind}${e.to}`).join(',')) });
    return { ads, events, res, views };
  };

  it('H, I, J: identical seeds give identical play; profiles come from public actions only; every action is legal; over-folders are exploited', async () => {
    const a = await session(4321), b = await session(4321);
    expect(b.events).toEqual(a.events);                                        // H
    expect(a.res.illegal).toEqual([]);                                         // J
    const st = a.ads.reduce((s, p) => s + p.stats.steals, 0);
    expect(st).toBeGreaterThan(0);                                             // C, in play
    for (const p of a.ads) for (const t of Object.keys(p.stats.byTarget)) expect(t.startsWith('f')).toBe(true);   // never credited to the adaptive bots
    // I: no hidden cards, future board, deck or program label in anything the policy reads
    for (const v of a.views.slice(0, 400)) { expect(v).not.toMatch(/secret-label|deck|hole/); }
    const p = a.ads[0];
    const before = JSON.stringify([...p.profiles]);
    const h = table(); foldTo(h, 5); act(h, 'raise', 250); act(h, 'fold'); act(h, 'fold'); act(h, 'fold');
    const opp = preflopOpportunities(h);
    expect(opp.map((o) => `${o.playerId}:${o.kind}:${o.bucket}:${o.folded}`)).toEqual(['p0:open:other:true', 'p1:open:other:true', 'p2:open:BB:true']);
    // reveals are ignored: observing the same hand with and without showdown cards gives the same profile
    const q1 = adaptivePolicy({ seed: 1, samples: 10 }), q2 = adaptivePolicy({ seed: 1, samples: 10 });
    q1.observe!(h, new Map()); q2.observe!(h, new Map([[5, holeOf('AA')], [2, holeOf('72o')]]));
    expect(JSON.stringify([...q1.profiles])).toBe(JSON.stringify([...q2.profiles]));
    expect(JSON.stringify([...p.profiles])).toBe(before);
  }, 300000);

  it('J: short stacks: no adaptive override, all actions legal', async () => {
    const r = await session(4322, Array(6).fill(1200));
    expect(r.res.illegal).toEqual([]);
    expect(r.ads.reduce((s, p) => s + p.stats.steals + p.stats.threeBets, 0)).toBe(0);
  }, 300000);
});
