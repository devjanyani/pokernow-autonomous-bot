// ============================================================
// Phase 3.3B: before / after comparison of the four preflop flags (MEASUREMENT ONLY; src/ never imports it).
//
//   npx tsx sim/bot/b33-preflop-compare.ts targeted --out t.json
//       169-class tables for the targeted configurations (open sizes, callers, stack depths, table sizes), for v2, each
//       flag alone and all four together: widths, the hands that change, the sizes chosen and a legality check.
//   npx tsx sim/bot/b33-preflop-compare.ts sweep --engine E --out e.jsonl
//       Every Phase 3.3A coverage state (3,354; 2/6/9/10-handed, 15-200bb) x 20 sample hands: the decision mix and size.
//   npx tsx sim/bot/b33-preflop-compare.ts diff --base v2.jsonl e1.jsonl ... --out d.json
//       Decisions that differ from v2, split into "explained" (the flag's own note is in the basis, or for smoothScale
//       an opener seated earlier than any chart seat) and "unexpected".
// ============================================================

import * as fs from 'fs';
import { CLASS_ORDER } from '../../src/bot/ranges/range';
import { decide, Engine, Mix, state, Step } from './a33-preflop-audit';
import { createHand } from '../../src/bot/table/engine';

const opt = (f: string, d = '') => { const i = process.argv.indexOf(`--${f}`); return i >= 0 ? process.argv[i + 1] : d; };
const ENGINES: Engine[] = ['v2', 'p1', 'p2', 'p3', 'p4', 'all'];
const combos = (c: string) => (c.length === 2 ? 6 : c[2] === 's' ? 4 : 12);
const key = (m: Mix) => `f${m.fold.toFixed(3)} c${m.call.toFixed(3)} r${m.raise.toFixed(3)} a${m.allin.toFixed(3)}`;

interface Config { id: string; n: number; stack: number; script: Step[]; hero: string; flag: string }
const labels = (n: number): string[] => {
  const h = createHand({ handId: 'l', tableSeats: Math.max(n, 2), buttonSeat: 0, smallBlind: 50, bigBlind: 100, seats: Array.from({ length: n }, (_, i) => ({ seat: i, playerId: `p${i}`, stack: 10000 })) });
  return h.seats.slice().sort((a, b) => a.pos!.preflopOrder - b.pos!.preflopOrder).map((s) => s.pos!.label);
};

export function configs(): Config[] {
  const out: Config[] = [];
  const sizes = [2, 2.5, 3, 4, 6, 8, 10];
  for (const s of sizes) {
    out.push({ id: `BB vs BTN ${s}bb`, n: 6, stack: 100, script: [['BTN', 'raise', s]], hero: 'BB', flag: 'sizeGraded' });
    out.push({ id: `BB vs UTG ${s}bb`, n: 6, stack: 100, script: [['UTG', 'raise', s]], hero: 'BB', flag: 'sizeGraded' });
    out.push({ id: `BTN vs CO ${s}bb`, n: 6, stack: 100, script: [['CO', 'raise', s]], hero: 'BTN', flag: 'sizeGraded' });
    out.push({ id: `SB vs BTN ${s}bb`, n: 6, stack: 100, script: [['BTN', 'raise', s]], hero: 'SB', flag: 'sizeGraded' });
  }
  for (const s of [3, 6]) out.push({ id: `9max BB vs UTG ${s}bb`, n: 9, stack: 100, script: [['UTG', 'raise', s]], hero: 'BB', flag: 'sizeGraded' });
  for (const s of [2.5, 4, 6, 10]) {
    out.push({ id: `BB vs CO ${s}bb + BTN`, n: 6, stack: 100, script: [['CO', 'raise', s], ['BTN', 'call']], hero: 'BB', flag: 'multiwayBound' });
    out.push({ id: `BB vs CO ${s}bb + BTN, SB`, n: 6, stack: 100, script: [['CO', 'raise', s], ['BTN', 'call'], ['SB', 'call']], hero: 'BB', flag: 'multiwayBound' });
  }
  for (const s of [2.5, 4]) out.push({ id: `BTN vs HJ ${s}bb + CO`, n: 6, stack: 100, script: [['HJ', 'raise', s], ['CO', 'call']], hero: 'BTN', flag: 'multiwayBound' });
  out.push({ id: 'SB vs UTG 3bb + CO, BTN', n: 6, stack: 100, script: [['UTG', 'raise', 3], ['CO', 'call'], ['BTN', 'call']], hero: 'SB', flag: 'multiwayBound' });
  for (const s of [3, 6]) out.push({ id: `9max BB vs UTG ${s}bb + HJ`, n: 9, stack: 100, script: [['UTG', 'raise', s], ['HJ', 'call']], hero: 'BB', flag: 'multiwayBound' });
  for (const st of [15, 17, 20, 25, 30, 40, 50]) {
    out.push({ id: `${st}bb BB vs CO 2.5bb`, n: 6, stack: st, script: [['CO', 'raise', 2.5]], hero: 'BB', flag: 'mediumStackJam' });
    out.push({ id: `${st}bb BTN vs CO 2.5bb`, n: 6, stack: st, script: [['CO', 'raise', 2.5]], hero: 'BTN', flag: 'mediumStackJam' });
    out.push({ id: `${st}bb CO opens, BTN 3-bets 7.5bb`, n: 6, stack: st, script: [['CO', 'raise', 2.5], ['BTN', 'raise', 7.5]], hero: 'CO', flag: 'mediumStackJam' });
  }
  for (const n of [9, 10]) for (const l of labels(n).slice(0, 5)) out.push({ id: `${n}max BTN vs ${l} 3bb`, n, stack: 100, script: [[l, 'raise', 3]], hero: 'BTN', flag: 'smoothScale' });
  return out;
}

function targeted() {
  const rows: unknown[] = [];
  for (const c of configs()) {
    const h = state(c.n, c.stack, c.script, c.hero, `b33-${c.id}`);
    if (!h) { rows.push({ id: c.id, impossible: true }); continue; }
    const per: Record<string, Record<string, { m: Mix; to: number | null }>> = {};
    let illegal = 0;
    for (const e of ENGINES) {
      per[e] = {};
      for (const cl of CLASS_ORDER) { const d = decide(e, h, cl.name); per[e][cl.name] = { m: d.mix, to: d.to }; if (!d.legal) illegal++; }
    }
    const width = (e: string) => {
      let tot = 0; const w = { cont: 0, call: 0, raise: 0, allin: 0 };
      for (const cl of CLASS_ORDER) { const k = combos(cl.name), m = per[e][cl.name].m; tot += k; w.cont += k * (1 - m.fold); w.call += k * m.call; w.raise += k * m.raise; w.allin += k * m.allin; }
      return { cont: w.cont / tot, call: w.call / tot, raise: w.raise / tot, allin: w.allin / tot };
    };
    const changed = Object.fromEntries(ENGINES.filter((e) => e !== 'v2').map((e) => [e, CLASS_ORDER.filter((cl) => key(per[e][cl.name].m) !== key(per.v2[cl.name].m) || per[e][cl.name].to !== per.v2[cl.name].to).map((cl) => cl.name)]));
    const sizes = Object.fromEntries(ENGINES.map((e) => [e, [...new Set(CLASS_ORDER.map((cl) => per[e][cl.name].to).filter((x) => x !== null))]]));
    rows.push({ id: c.id, flag: c.flag, widths: Object.fromEntries(ENGINES.map((e) => [e, width(e)])), changed, sizes, illegal, perClass: Object.fromEntries(CLASS_ORDER.map((cl) => [cl.name, Object.fromEntries(ENGINES.map((e) => [e, per[e][cl.name]]))])) });
    console.error(c.id, 'done');
  }
  return rows;
}

// ---------- sweep over the 3.3A coverage states ----------

const SWEEP_HANDS = ['AA', 'QQ', 'TT', '77', '22', 'AKs', 'AQo', 'AJo', 'A5s', 'A4o', 'KQs', 'KJo', 'K7s', 'K5o', 'QJs', 'Q8o', 'T9s', '76s', '65s', '72o'];
interface SweepState { id: string; n: number; stack: number; script: Step[]; hero: string; earlyOpener: boolean }
function sweepStates(): SweepState[] {
  const out: SweepState[] = [];
  for (const n of [2, 6, 9, 10]) for (const stack of [15, 25, 40, 60, 100, 200]) {
    const L = labels(n), nb = L.length - 1;
    const early = (l: string) => L.indexOf(l) < L.length - 6;               // more than 5 players behind
    const add = (sit: string, script: Step[], hero: string) => out.push({ id: `${n}|${stack}|${sit}|${script.map((s) => s.join(' ')).join(',')}|${hero}`, n, stack, script, hero, earlyOpener: script.length > 0 && early(script[0][0]) });
    const open = (i: number) => (L[i] === 'SB' ? 3 : 2.5);
    const tb = (j: number, o: number) => (L[j] === 'SB' || L[j] === 'BB' ? 4 : 3) * o;
    for (let i = 0; i < nb; i++) add('unopened', [], L[i]);
    for (let j = 1; j <= nb; j++) add('limp', [[L[0], 'call']], L[j]);
    for (let i = 0; i < nb; i++) for (let j = i + 1; j <= nb; j++) add('open', [[L[i], 'raise', open(i)]], L[j]);
    for (let i = 0; i < nb - 1; i++) for (let j = i + 2; j <= nb; j++) add('open+caller', [[L[i], 'raise', open(i)], [L[i + 1], 'call']], L[j]);
    for (let i = 0; i < nb; i++) for (let j = i + 1; j <= nb; j++) add('3bet', [[L[i], 'raise', open(i)], [L[j], 'raise', tb(j, open(i))]], L[i]);
    if (n > 2) for (let i = 0; i < nb - 1; i++) for (let k = i + 2; k <= nb; k++) add('flat-then-3bet', [[L[i], 'raise', open(i)], [L[i + 1], 'call'], [L[k], 'raise', 4 * open(i) + 2.5]], L[i + 1]);
    if (n > 2) for (let i = 0; i < nb - 1; i++) for (let k = i + 2; k <= nb; k++) add('cold-3bet', [[L[i], 'raise', open(i)], [L[i + 1], 'raise', 3 * open(i)]], L[k]);
    for (let i = 0; i < nb; i++) for (let j = i + 1; j <= nb; j++) add('4bet', [[L[i], 'raise', open(i)], [L[j], 'raise', tb(j, open(i))], [L[i], 'raise', 2.3 * tb(j, open(i))]], L[j]);
  }
  return out;
}

function sweep(e: Engine, out: string) {
  fs.writeFileSync(out, '');
  let n = 0, illegal = 0;
  for (const st of sweepStates()) {
    const h = state(st.n, st.stack, st.script, st.hero, `b33s-${st.id}`);
    if (!h) continue;
    const rec: Record<string, [string, string]> = {};
    for (const c of SWEEP_HANDS) {
      const d = decide(e, h, c);
      if (!d.legal) illegal++;
      const note = d.basis.filter((b) => b.startsWith('phase 3.3B')).map((b) => b.split(':')[0].replace('phase 3.3B ', '')).join('+');
      rec[c] = [`${key(d.mix)}${d.to !== null ? ` @${d.to}` : ''}`, note];
    }
    fs.appendFileSync(out, JSON.stringify({ id: st.id, early: st.earlyOpener, rec }) + '\n');
    n++;
  }
  console.error(`${e}: ${n} states, ${illegal} illegal candidate(s)`);
}

function diff(base: string, files: string[]) {
  const load = (f: string) => new Map(fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { const x = JSON.parse(l); return [x.id, x]; }));
  const B = load(base);
  const res: Record<string, unknown> = {};
  for (const f of files) {
    const E = load(f);
    let decisions = 0, changed = 0, explained = 0;
    const unexpected: string[] = [], bySit: Record<string, number> = {};
    for (const [id, x] of E) {
      const b = B.get(id);
      if (!b) continue;
      for (const [c, [k, note]] of Object.entries(x.rec as Record<string, [string, string]>)) {
        decisions++;
        if (b.rec[c][0] === k) continue;
        changed++;
        const sit = id.split('|')[2];
        bySit[sit] = (bySit[sit] ?? 0) + 1;
        // smoothScale changes no basis note: it is expected only where an opener is seated earlier than any chart seat.
        if (note || (f.includes('p4') || f.includes('all')) && x.early) explained++;
        else unexpected.push(`${id} ${c}: ${b.rec[c][0]} -> ${k}`);
      }
    }
    res[f.replace(/^.*[\\/]/, '')] = { decisions, changed, explained, unexpected: unexpected.length, bySituation: bySit, examples: unexpected.slice(0, 20) };
  }
  return res;
}

function main() {
  const [cmd] = process.argv.slice(2);
  const out = opt('out');
  const t0 = Date.now();
  if (cmd === 'targeted') fs.writeFileSync(out, JSON.stringify(targeted()));
  else if (cmd === 'sweep') sweep(opt('engine') as Engine, out);
  else if (cmd === 'diff') fs.writeFileSync(out, JSON.stringify(diff(opt('base'), process.argv.filter((a) => a.endsWith('.jsonl') && a !== opt('base'))), null, 1));
  else { console.error('usage: targeted | sweep | diff'); process.exit(2); }
  console.error(`${cmd}: ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

if (process.argv[1] && /b33-preflop-compare\.ts$/.test(process.argv[1])) main();
