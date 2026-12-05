// ============================================================
// Phase 3.2C: observed opponent tendencies in recorded play-money debug bundles. Aggregates only: no player names,
// ids or seat-level rows are printed, and no hole cards except anonymous class counts of hands revealed at showdown.
//
//   npx tsx sim/bot/live-tendencies.ts <bundle.json> [<bundle.json> ...] [--out reports/x.md]
//
// Scope and limits (stated in the output):
//   - opponents only (Hero's seat excluded); hands the tracker marked valid AND observed to the end;
//   - every amount in big blinds of that hand;
//   - proportions with Wilson 95% intervals and a shrunk estimate toward a STATED neutral prior (Beta prior of
//     strength K = 20 hands); the priors are round numbers, not population data;
//   - hand strength only where cards were shown; nothing is inferred about hidden hands;
//   - a small, selected sample (the tables and hours the bot played), not population data.
// ============================================================

import * as fs from 'fs';
import { handClass, parseCardStrict } from '../../src/bot/cards';
import { classPercentile } from '../../src/bot/ranges/range';
import type { RecordedHand } from '../../src/bot/diag/rebuild';

type Seat = { seat: number; dealtIn: boolean; playerId?: string | null; position?: string | null; shown?: string[] | null };
type Rec = Omit<RecordedHand, 'seats'> & { valid?: boolean; observedToEnd?: boolean; wentToShowdown?: boolean; seats: Seat[] };
const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--out');
const outIdx = process.argv.indexOf('--out');
const K = 20;

function wilson(x: number, n: number): [number, number] {
  if (!n) return [NaN, NaN];
  const z = 1.96, p = x / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d, w = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - w), Math.min(1, c + w)];
}
const P = (x: number) => `${(100 * x).toFixed(0)}%`;
function row(label: string, x: number, n: number, prior: number): string {
  const [lo, hi] = wilson(x, n);
  return `| ${label} | ${x} / ${n} | ${n ? P(x / n) : '—'} | ${n ? `${P(lo)}-${P(hi)}` : '—'} | ${P(prior)} | ${P((x + K * prior) / (n + K))} |`;
}
const posGroup = (p?: string | null) => (!p ? '?' : p === 'BTN' || p === 'CO' || p === 'SB' || p === 'BB' ? p : p === 'HJ' || p === 'MP' || p === 'LJ' ? 'MP/HJ' : 'EP');

function main(): void {
  const recs: Rec[] = [];
  const perFile: string[] = [];
  for (const f of files) {
    const all = (JSON.parse(fs.readFileSync(f, 'utf8').trimStart()) as { handRecords?: Rec[] }).handRecords ?? [];
    const ok = all.filter((r) => r.valid !== false && r.observedToEnd !== false && r.heroSeat !== null);
    perFile.push(`${f.split(/[\\/]/).pop()}: ${all.length} hands recorded, ${ok.length} valid and observed to the end`);
    recs.push(...ok);
  }
  let seatHands = 0, vpip = 0, pfr = 0, firstIn = 0, opens = 0, limps = 0, facing = 0, fFold = 0, fCall = 0, f3 = 0;
  let cbOpp = 0, cb = 0, sawFlop = 0, wtsd = 0, facingBet = 0, foldBet = 0;
  const aggr: Record<string, [number, number]> = { flop: [0, 0], turn: [0, 0], river: [0, 0] };
  const openSizes = new Map<string, number[]>();
  const bigOpeners = new Set<string>();   // distinct opponents with a first raise of 5-12bb (counted, never printed)
  let bigOpens = 0;
  const shown: { line: string; size: number | null; pct: number; cls: string }[] = [];
  for (const r of recs) {
    const bb = r.bigBlind;
    const acts = r.events.filter((e) => !e.kind.startsWith('post'));
    const pre = acts.filter((e) => e.street === 'preflop');
    const lastRaiser = [...pre].reverse().find((e) => e.kind === 'raise')?.seat;
    const firstRaise = pre.find((e) => e.kind === 'raise');
    let raises = 0, limpers = 0;
    const seen = new Set<number>();
    for (const e of pre) {
      if (e.seat !== r.heroSeat && !seen.has(e.seat)) {
        if (raises === 0 && limpers === 0) {
          firstIn++;
          if (e.kind === 'raise') {
            opens++;
            const g = posGroup(r.seats.find((s) => s.seat === e.seat)?.position);
            if (!openSizes.has(g)) openSizes.set(g, []);
            openSizes.get(g)!.push(e.to / bb);
            if (e.to / bb >= 5 && e.to / bb < 12) { bigOpens++; bigOpeners.add(r.seats.find((s) => s.seat === e.seat)?.playerId ?? `seat${e.seat}`); }
          } else if (e.kind === 'call') limps++;
        } else if (raises === 1) { facing++; if (e.kind === 'fold') fFold++; else if (e.kind === 'call') fCall++; else if (e.kind === 'raise') f3++; }
      }
      seen.add(e.seat);
      if (e.kind === 'raise') raises++; else if (e.kind === 'call' && raises === 0) limpers++;
    }
    const opp = r.seats.filter((s) => s.dealtIn && s.seat !== r.heroSeat);
    for (const s of opp) {
      seatHands++;
      const mine = pre.filter((e) => e.seat === s.seat);
      if (mine.some((e) => e.kind === 'call' || e.kind === 'raise')) vpip++;
      if (mine.some((e) => e.kind === 'raise')) pfr++;
      const folded = mine.some((e) => e.kind === 'fold');
      if (r.board.length >= 3 && !folded) {
        sawFlop++;
        if (r.wentToShowdown && !acts.some((e) => e.seat === s.seat && e.kind === 'fold')) wtsd++;
      }
      if (s.shown && s.shown.length === 2) {
        const c = s.shown.map((x: string) => parseCardStrict(x));
        if (c[0] !== null && c[1] !== null) {
          const cls = handClass(c[0], c[1]);
          const line = mine.some((e) => e.kind === 'raise') ? (firstRaise?.seat === s.seat ? 'opened (first raise)' : 're-raised') : mine.some((e) => e.kind === 'call') ? 'called / limped' : 'checked the big blind';
          shown.push({ line, size: firstRaise?.seat === s.seat ? firstRaise.to / bb : null, pct: classPercentile(cls), cls });
        }
      }
    }
    for (const st of ['flop', 'turn', 'river']) {
      let bet = false, first = true;
      for (const e of acts.filter((x) => x.street === st)) {
        if (e.seat !== r.heroSeat) {
          aggr[st][1]++;
          if (e.kind === 'bet' || e.kind === 'raise') aggr[st][0]++;
          if (bet) { facingBet++; if (e.kind === 'fold') foldBet++; }
          if (st === 'flop' && first && !bet && e.seat === lastRaiser) { cbOpp++; if (e.kind === 'bet') cb++; }
        }
        if (st === 'flop' && e.seat === lastRaiser) first = false;
        if (e.kind === 'bet' || e.kind === 'raise') bet = true;
      }
    }
  }
  const L: string[] = [];
  L.push(`Bundles: ${perFile.join('; ')}. Opponent seat-hands: ${seatHands}. Wilson 95% intervals; "shrunk" = (x + ${K}·prior) / (n + ${K}) toward the stated round-number prior.`, '');
  L.push('| Measure (opponents) | x / n | Raw | 95% interval | Prior | Shrunk |', '|---|---|---|---|---|---|');
  L.push(row('VPIP (per seat-hand dealt in)', vpip, seatHands, 0.3));
  L.push(row('PFR', pfr, seatHands, 0.15));
  L.push(row('First in: open-raise', opens, firstIn, 0.5));
  L.push(row('First in: open-limp', limps, firstIn, 0.2));
  L.push(row('Facing one raise: fold', fFold, facing, 0.6));
  L.push(row('Facing one raise: call', fCall, facing, 0.3));
  L.push(row('Facing one raise: 3-bet', f3, facing, 0.08));
  L.push(row('Flop c-bet by the preflop raiser', cb, cbOpp, 0.6));
  for (const st of ['flop', 'turn', 'river']) L.push(row(`${st} aggression (bets + raises / actions)`, aggr[st][0], aggr[st][1], 0.3));
  L.push(row('Fold to a postflop bet or raise', foldBet, facingBet, 0.45));
  L.push(row('Went to showdown (of seat-hands seeing the flop)', wtsd, sawFlop, 0.3));
  L.push('');
  L.push('First-raise (open) sizes by position, opponents only:', '', '| Position | Opens | Median (bb) | < 2.75 | 2.75-3.5 | 3.5-5 | 5-8 | 8-12 | 12-25 | ≥ 25 (jam-sized) |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const g of ['EP', 'MP/HJ', 'CO', 'BTN', 'SB', 'BB', '?']) {
    const s = openSizes.get(g);
    if (!s?.length) continue;
    const n = (lo: number, hi: number) => s.filter((x) => x >= lo && x < hi).length;
    L.push(`| ${g} | ${s.length} | ${s.slice().sort((a, b) => a - b)[Math.floor(s.length / 2)].toFixed(1)} | ${n(0, 2.75)} | ${n(2.75, 3.5)} | ${n(3.5, 5)} | ${n(5, 8)} | ${n(8, 12)} | ${n(12, 25)} | ${n(25, 1e9)} |`);
  }
  L.push('');
  L.push('Hands shown at showdown, by preflop line (standard ranking percentile: 0 = AA, 1 = 32o). Only shown hands; a hand that was folded is never seen, so these are the hands that reached showdown, not ranges:', '', '| Preflop line | Shown | Median percentile | Top 10% | Top 25% | Worse than 50% | Classes |', '|---|---|---|---|---|---|---|');
  const lines = [...new Set(shown.map((s) => s.line))];
  for (const ln of lines) {
    const xs = shown.filter((s) => s.line === ln);
    const pc = xs.map((s) => s.pct).sort((a, b) => a - b);
    L.push(`| ${ln} | ${xs.length} | ${pc[Math.floor(pc.length / 2)].toFixed(2)} | ${xs.filter((s) => s.pct <= 0.1).length} | ${xs.filter((s) => s.pct <= 0.25).length} | ${xs.filter((s) => s.pct > 0.5).length} | ${xs.map((s) => s.cls).sort().join(' ')} |`);
  }
  L.push('', `First-in opens of 5-12bb: ${bigOpens}, made by ${bigOpeners.size} distinct opponents.`);
  for (const [lo, hi, label] of [[0, 5, 'under 5bb'], [5, 12, '5-12bb'], [12, 1e9, '12bb or more (mostly jams)']] as [number, number, string][]) {
    const xs = shown.filter((s) => s.size !== null && s.size >= lo && s.size < hi);
    const pc = xs.map((s) => s.pct).sort((a, b) => a - b);
    L.push(`- First raisers ${label} who showed down: ${xs.length}${xs.length ? `; median percentile ${pc[Math.floor(pc.length / 2)].toFixed(2)}; top 10%: ${xs.filter((s) => s.pct <= 0.1).length}, top 25%: ${xs.filter((s) => s.pct <= 0.25).length}, worse than 50%: ${xs.filter((s) => s.pct > 0.5).length}; ${xs.map((s) => s.cls).sort().join(' ')}` : ''}.`);
  }
  const text = L.join('\n');
  if (outIdx >= 0) fs.writeFileSync(process.argv[outIdx + 1], text + '\n');
  console.log(text);
}

main();
