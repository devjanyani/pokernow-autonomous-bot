// ============================================================
// Phase 3.2A: two read-only facts from recorded debug bundles (aggregates and seat numbers only, never names).
//
//   npx tsx sim/bot/live-preflop-facts.ts sizes <bundle.json> [<bundle.json> ...]
//       distribution of the first raise's size (in big blinds), and how many of the first raises Hero faced were 5bb+
//   npx tsx sim/bot/live-preflop-facts.ts replay <bundle.json> <hand number>:<event count> [...]
//       replays the session's earlier hands into ONE agent (observeHand), so the opponent reads are those the live
//       agent had, then prints the decision and the modelled ranges at each requested point. Only the rule lines of
//       the basis are printed (they carry no player names); seats are numbers.
// ============================================================

import * as fs from 'fs';
import { BotAgent } from '../../src/bot/agent';
import { rebuildHand, RecordedHand, recordedHeroCards } from '../../src/bot/diag/rebuild';
import { rangeFraction } from '../../src/bot/ranges/range';
import type { VillainModel } from '../../src/bot/strategy/villains';
import { HandState, seatOf } from '../../src/bot/table/engine';

const load = (f: string) => (JSON.parse(fs.readFileSync(f, 'utf8').trimStart()) as { handRecords?: RecordedHand[] }).handRecords ?? [];
const num = (r: RecordedHand) => Number(r.handId.split(':')[2]);

function sizes(files: string[]) {
  console.log('| Bundle | Hands | First raises | Median (bb) | < 2.75 | 2.75-3.5 | 3.5-5 | 5-8 | >= 8 | Hero faced a first raise | of which >= 5bb |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const f of files) {
    const s: number[] = [];
    let faced = 0, big = 0;
    const recs = load(f);
    for (const r of recs) {
      const pre = r.events.filter((e) => e.street === 'preflop' && !e.kind.startsWith('post'));
      const first = pre.find((e) => e.kind === 'raise');
      if (!first) continue;
      const bb = first.to / r.bigBlind;
      s.push(bb);
      const heroAt = pre.findIndex((e) => e.seat === r.heroSeat);
      if (first.seat !== r.heroSeat && heroAt > pre.indexOf(first)) { faced++; if (bb >= 5) big++; }
    }
    const n = (lo: number, hi: number) => s.filter((x) => x >= lo && x < hi).length;
    const med = s.length ? s.slice().sort((a, b) => a - b)[Math.floor(s.length / 2)] : NaN;
    console.log(`| ${f.split(/[\\/]/).pop()} | ${recs.length} | ${s.length} | ${med} | ${n(0, 2.75)} | ${n(2.75, 3.5)} | ${n(3.5, 5)} | ${n(5, 8)} | ${n(8, 1e9)} | ${faced} | ${big} |`);
  }
}

function replay(file: string, points: string[]) {
  const want = new Map(points.map((p) => { const [h, e] = p.split(':').map(Number); return [h, e] as const; }));
  const agent = new BotAgent({ seed: 7 });
  for (const r of load(file).slice().sort((a, b) => num(a) - num(b))) {
    const e = want.get(num(r));
    if (e !== undefined && r.heroSeat !== null) {
      const h = rebuildHand(r, e), hero = recordedHeroCards(r)!;
      const d = agent.decideSync(h, r.heroSeat, hero, 2000);
      const prep = (agent as unknown as { prepare(h: HandState, s: number, c: unknown): { villains: VillainModel[] } }).prepare(h, r.heroSeat, hero);
      console.log(`hand ${num(r)} at event ${e}: ${d.label} (${d.preflop?.situation}, ${d.preflop?.source})`);
      for (const b of d.basis.filter((x) => /^(heuristic: vs|precomputed-chart|computed:)/.test(x))) console.log(`   ${b}`);
      for (const v of prep.villains.filter((x) => !seatOf(h, x.seat).folded && x.line !== 'unacted')) {
        console.log(`   seat ${v.seat} ${seatOf(h, v.seat).pos!.label}: ${v.line}, range ${(100 * rangeFraction(v.range)).toFixed(1)}%, read looseness ${v.tend.looseness.toFixed(2)} aggression ${v.tend.preflopAggression.toFixed(2)}`);
      }
    }
    try { agent.observeHand(rebuildHand(r)); } catch { /* a hand the rules engine cannot replay is skipped, as live */ }
  }
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'sizes' && rest.length) sizes(rest);
else if (mode === 'replay' && rest.length >= 2) replay(rest[0], rest.slice(1));
else { console.error('usage: live-preflop-facts.ts sizes <bundle...> | replay <bundle> <hand>:<events> ...'); process.exit(2); }
