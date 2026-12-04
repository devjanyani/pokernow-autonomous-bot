// ============================================================
// Phase 3.2A diagnostic: what the benchmark opponents actually do, measured from played hands.
// Small and descriptive: it explains WHY a loose-calling control can gain against a pool (Phase 3.1c), it does not
// rank engines. Hero is version 2 (no corrections); the pool is one of the benchmark pools.
//
//   npx tsx sim/bot/opponent-profile-diag.ts [--pool independent|punisher|self] [--hands 300] [--seed 35200] [--stack 100]
//
// Reported per pool:
//   preflop   opponents' VPIP / PFR, open sizes, how often Hero's open meets a 3-bet, how often a Hero call is squeezed
//   postflop  how often Hero's bet or raise takes the pot at once (every opponent folds), split by street;
//             how often opponents bet into Hero; opponents' showdown frequency once they see a flop
//   result    Hero's net (bb) in hands where Hero's last preflop action was a CALL and Hero saw a flop, against the
//             chips that call cost: what a marginal preflop call earns in this pool
// ============================================================


import { INDEPENDENT_FACTORIES, PUNISHER_FACTORIES } from '../../src/bot/sim/independent';
import { botPolicy } from '../../src/bot/sim/policies';
import { playSession, Policy } from '../../src/bot/sim/table';
import { ActionEvent } from '../../src/bot/table/engine';

const arg = (f: string, d: string) => { const i = process.argv.indexOf(`--${f}`); return i >= 0 ? process.argv[i + 1] : d; };
const BB = 100;
const HERO = 'hero';

export const POOLS: Record<string, string[]> = {
  independent: ['pot-odds-caller', 'mdf-defender', 'trapper', 'nit', 'raiser'],
  punisher: ['value-punisher', 'value-punisher', 'value-punisher', 'adaptive-punisher', 'pot-odds-caller'],
  self: ['v2', 'v2', 'v2', 'v2', 'v2'],
};

function make(k: string, i: number): Policy {
  if (k === 'v2') return botPolicy({ engine: 'v2', seed: 100 + i, samples: 300, name: 'v2', observe: true });
  return (INDEPENDENT_FACTORIES[k] ?? PUNISHER_FACTORIES[k])();
}

export interface PoolProfile {
  pool: string; hands: number;
  oppVpip: number; oppPfr: number; openSizesBB: Record<string, number>;
  heroOpens: number; heroOpen3bet: number; heroCalls: number; heroCallSqueezed: number;
  heroBets: Record<string, { n: number; takenAtOnce: number }>;
  oppLeadsIntoHero: { chances: number; bets: number };
  heroCallFlop: { n: number; netBB: number; costBB: number };
  oppShowdownAfterFlop: { saw: number; showdown: number };
}

export async function profilePool(pool: string, hands: number, seed: number, stackBB: number): Promise<PoolProfile> {
  const hero = botPolicy({ engine: 'v2', seed: 7, samples: 300, name: HERO, observe: true });
  const players = [{ playerId: HERO, policy: hero as Policy }, ...POOLS[pool].map((k, i) => ({ playerId: `${k}-${i}`, policy: make(k, i) }))];
  const p: PoolProfile = {
    pool, hands: 0, oppVpip: 0, oppPfr: 0, openSizesBB: {}, heroOpens: 0, heroOpen3bet: 0, heroCalls: 0, heroCallSqueezed: 0,
    heroBets: { flop: { n: 0, takenAtOnce: 0 }, turn: { n: 0, takenAtOnce: 0 }, river: { n: 0, takenAtOnce: 0 } },
    oppLeadsIntoHero: { chances: 0, bets: 0 }, heroCallFlop: { n: 0, netBB: 0, costBB: 0 }, oppShowdownAfterFlop: { saw: 0, showdown: 0 },
  };
  let oppSeen = 0, vp = 0, pfr = 0;
  await playSession({
    players, hands, seed, smallBlind: BB / 2, bigBlind: BB, startStack: stackBB * BB, mode: 'cash',
    onHand: (r) => {
      p.hands++;
      const h = r.h;
      const hs = h.seats.find((s) => s.playerId === HERO)!;
      const ev = h.events as ActionEvent[];
      const pre = ev.filter((e) => e.street === 'preflop' && !e.kind.startsWith('post'));
      // Opponents' preflop.
      for (const s of h.seats.filter((x) => x.dealtIn && x.seat !== hs.seat)) {
        oppSeen++;
        const mine = pre.filter((e) => e.seat === s.seat);
        if (mine.some((e) => e.kind === 'call' || e.kind === 'raise')) vp++;
        if (mine.some((e) => e.kind === 'raise')) pfr++;
      }
      const first = pre.find((e) => e.kind === 'raise');
      if (first && first.seat !== hs.seat) { const k = (first.to / BB).toFixed(1); p.openSizesBB[k] = (p.openSizesBB[k] ?? 0) + 1; }
      // Hero opened (first raise, nobody raised before) and met a 3-bet; Hero called a raise and a raise came after.
      if (first && first.seat === hs.seat) { p.heroOpens++; if (pre.filter((e) => e.kind === 'raise').length >= 2) p.heroOpen3bet++; }
      const heroPre = pre.filter((e) => e.seat === hs.seat);
      const lastHero = heroPre[heroPre.length - 1];
      if (lastHero && lastHero.kind === 'call' && pre.slice(0, pre.indexOf(lastHero)).some((e) => e.kind === 'raise')) {
        p.heroCalls++;
        if (pre.slice(pre.indexOf(lastHero) + 1).some((e) => e.kind === 'raise')) p.heroCallSqueezed++;
      }
      const sawFlop = ev.some((e) => e.street === 'flop');
      // A preflop call (of a raise) as Hero's last preflop action, and a flop was dealt: Hero is in the flop.
      if (sawFlop && lastHero?.kind === 'call' && pre.slice(0, pre.indexOf(lastHero)).some((e) => e.kind === 'raise')) {
        p.heroCallFlop.n++;
        p.heroCallFlop.netBB += (r.nets.get(hs.seat) ?? 0) / BB;
        p.heroCallFlop.costBB += heroPre.reduce((m, e) => Math.max(m, e.to), 0) / BB;
      }
      // Postflop: Hero's bets/raises that took the pot at once; opponents' leads into Hero.
      for (const st of ['flop', 'turn', 'river'] as const) {
        const se = ev.filter((e) => e.street === st);
        se.forEach((e, i) => {
          if (e.seat === hs.seat && (e.kind === 'bet' || e.kind === 'raise')) {
            p.heroBets[st].n++;
            const after = se.slice(i + 1);
            if (after.length && after.every((x) => x.kind === 'fold')) p.heroBets[st].takenAtOnce++;
          }
        });
        // Opponent first-to-act chances on a street where Hero is still in and nobody has bet yet.
        let open = true;
        for (const e of se) {
          if (e.seat !== hs.seat && open && (e.kind === 'check' || e.kind === 'bet')) { p.oppLeadsIntoHero.chances++; if (e.kind === 'bet') p.oppLeadsIntoHero.bets++; }
          if (e.kind === 'bet' || e.kind === 'raise') open = false;
        }
      }
      if (sawFlop) for (const s of h.seats.filter((x) => x.dealtIn && x.seat !== hs.seat && ev.some((e) => e.street === 'flop' && e.seat === x.seat))) {
        p.oppShowdownAfterFlop.saw++;
        if (r.reveals.has(s.seat)) p.oppShowdownAfterFlop.showdown++;
      }
    },
  });
  p.oppVpip = vp / Math.max(1, oppSeen); p.oppPfr = pfr / Math.max(1, oppSeen);
  return p;
}

async function main() {
  const pools = arg('pool', 'independent,punisher,self').split(',');
  const hands = Number(arg('hands', '300')), seed = Number(arg('seed', '35200')), stack = Number(arg('stack', '100'));
  const pc = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(0)}% (${a}/${b})` : '–');
  console.log(`| Pool | Opp VPIP / PFR | Opens faced by size (bb: count) | Hero open met a 3-bet | Hero call then raised behind | Hero bet takes pot at once: flop / turn / river | Opp leads when checked to | Opp showdown after seeing flop | Hero after calling preflop and seeing a flop: hands, net bb/hand |`);
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const pool of pools) {
    const p = await profilePool(pool, hands, seed, stack);
    const sizes = Object.entries(p.openSizesBB).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => `${k}: ${v}`).join(', ');
    console.log(`| ${pool} (${p.hands} hands) | ${(100 * p.oppVpip).toFixed(0)}% / ${(100 * p.oppPfr).toFixed(0)}% | ${sizes} | ${pc(p.heroOpen3bet, p.heroOpens)} | ${pc(p.heroCallSqueezed, p.heroCalls)} | ${['flop', 'turn', 'river'].map((s) => pc(p.heroBets[s].takenAtOnce, p.heroBets[s].n)).join(' / ')} | ${pc(p.oppLeadsIntoHero.bets, p.oppLeadsIntoHero.chances)} | ${pc(p.oppShowdownAfterFlop.showdown, p.oppShowdownAfterFlop.saw)} | ${p.heroCallFlop.n}, ${(p.heroCallFlop.netBB / Math.max(1, p.heroCallFlop.n)).toFixed(2)} |`);
  }
}

if (process.argv[1] && /opponent-profile-diag\.ts$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
