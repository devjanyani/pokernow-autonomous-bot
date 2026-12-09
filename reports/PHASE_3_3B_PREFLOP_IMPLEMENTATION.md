# Phase 3.3B: targeted preflop strategy corrections (four flags, all OFF)

Status: **implemented and tested (2026-12-08). No flag is enabled by default and none is shipped.**
- A default agent, and the extension (which never sets `preflopCorrections`), decide exactly as before. A test checks
  this.
- No postflop, execution, profiling or UI code changed.
- `contextual` stays disabled and untouched.
- No self-play or counterfactual evaluator was used as evidence. Every result below is deterministic: the agent's own
  `decideSync`, with action frequencies read from the decision, over all 169 hand classes.

## 1. Files changed

| File | Change |
|---|---|
| `src/bot/strategy/preflop.ts` | `PreflopCorrections` gains `multiwayBound`, `sizeGraded`, `mediumStackJam`, `smoothScale`; P1-P3 logic; `handShape`, `multiwayCategory`, `MULTIWAY_PRICE` exported; basis notes `phase 3.3B ...` |
| `src/bot/ranges/preflop-model.ts` | `PreflopRangeOptions.positionalFallback` (P4); `EARLIEST_CHART_BEHIND` |
| `src/bot/agent.ts` | one line: `smoothScale` turns on smooth tendency scaling and the positional fallback (`contextual` still turns on only the smooth scaling, as before) |
| `sim/bot/a33-preflop-audit.ts` | engines `p1`-`p4`, `all`; `decide` reports the raise size and checks legality |
| `sim/bot/b33-preflop-compare.ts` (new) | `targeted` (169-class tables), `sweep` (3,354 states), `diff` |
| `tests/bot/preflop-33b.test.ts` (new) | 25 tests |
| `reports/PHASE_3_3B_COMPARISON_DATA.json` (new) | widths, changed hands, sizes, sweep diff |

## 2. Flags, order and precedence

| Flag | States it can change | Source of the rule |
|---|---|---|
| `multiwayBound` (P1) | facing one raise **with callers**, no chart (the heuristic band), Hero not yet in, effective stack > 16bb | engineering heuristic, informed by R1 / R3 directions |
| `sizeGraded` (P2) | facing one raise **without callers** (chart or band), open larger than the opener's documented size, > 16bb | R1 direction (solver-backed, qualitative); the retention formula is a heuristic |
| `mediumStackJam` (P3) | 17-40bb, a raise the commitment rule (≥ 45% of the stack) would turn into an all-in | engineering safety constraint |
| `smoothScale` (P4) | opponent ranges: tendency scaling, and lines answering an opener seated earlier than any chart seat (7-10 handed) | engineering consistency (3.2A defect C, 3.3A §1.3) |

**Order inside `decidePreflop`:**
1. The existing branch produces the mix.
2. P1 or P2 applies. Their states are disjoint (callers vs no callers).
3. The frozen `contextual` / `priceAware` blocks run.
4. Legalisation.
5. P3 replaces the commitment rule's raise→all-in conversion in its states.
6. P4 acts earlier, on the opponent ranges every branch reads.

**Interactions:**
- No flag sets another.
- With `contextual` on, P1-P3 do nothing: `contextual` owns those states (tested). P4 composes with it.
- P4 can change P1's results at 7-10 handed tables, because P1's offsuit window reads the callers' modelled ranges.
  Example, 9-max BB vs UTG + HJ: P1 alone continues 23.7% (3bb) / 18.9% (6bb), P1 + P4 21.9% / 17.0%. This is the
  only interaction found.
- In the 3,354-state sweep, all four together change exactly the union of the four separately
  (1,546 + 0 + 102 + 156 = 1,804).

## 3. Defects and corrections

### P1 `multiwayBound` (3.3A D2: price-blind multiway band that calls weak offsuit hands)

**Before.** The band continued the top `v + callW` of the raw-equity ordering, whatever the price:
- the BB's width grew with callers (49.6% → 54.8%);
- it called Q8o, K5o and A4o against a 4bb or 6bb open with a caller;
- it folded 65s while calling 76s.

**After.** No equity calculation. The rule:
- **Value squeezes** (the band's raise share) are unchanged.
- **Calls** depend on hand shape. Each category has a **price ceiling** (equity share of the pot after the call):

| Category | Ceiling |
|---|---|
| pair | 0.30 |
| suited ace / suited broadway / K9s+ | 0.27 |
| suited connector or one/two-gapper, low card ≥ 4 | 0.26 |
| other suited, high card ≥ T and low card ≥ 5 (**only when closing the action**) | 0.20 |
| offsuit broadway | 0.25 |
| everything else (Q8o, Q4o, K5o, A4o, J7o, ...) | never calls |

**Adjustments to the ceiling:**
- +0.03 when Hero closes the action;
- +0.02 when Hero has position on everyone;
- −0.015 per player still to act (squeeze risk);
- for pairs and suited hands, +0.01 per extra caller (at most +0.03).

**Further conditions:**
- **Implied odds:** pairs and suited connectors need a stack behind of at least 12× the call.
- **Opener and caller ranges:** an offsuit broadway must be inside the narrowest range in the pot (the opener's, or a
  caller's + 5 points). In the top half of that range, it gets +5 points of ceiling.

**What the rule is not:**
- not a subset rule (it widens the small blind with two callers and a cheap price: 6.5% → 17.0%, and the 9-handed BB only goes
  from 28.4% to 23.7%);
- not "equity > pot odds".

### P2 `sizeGraded` (3.3A D1: size-blind responses)

**Before.**
- BB vs BTN: 53.2% continue from 2bb to 10bb.
- 76s 3-bet to 32bb against an 8bb open.

**After.** At or below the reference size, the chart is unchanged.
- The reference is the opener's documented open size in the same pack: Greenline 3bb UTG / MP / SB, 2.5bb CO / BTN.
  Otherwise it is the pack's stated 2.5bb.

**Above the reference:**
- **Value 3-bets** (top `clamp(0.3 × opener width, 2.5%, 12%)`) are kept.
- **Bluff 3-bets** are phased out linearly from 1× to 2× the reference. Their share becomes a call candidate.
- **Call candidates** (the source's calls plus released bluffs) are kept **strongest-first in the equity ordering**:
  - The kept fraction of the candidate set is R = 1 − (p − p_ref) / (p_zero − p_ref).
  - p is the price to call (the call over the pot after the call). It accounts for Hero's posted blind and the actual
    stack.
  - p_ref is the same price at the reference size; p_zero = max(0.45, p_ref + 0.08).
  - Pairs are kept while the stack behind is 15× the call and p ≤ 0.40.
- **3-bet multiple:** (3 IP / 4 OOP) − 0.5 × log2(size / reference), never below 2.5×.
- **Never wider than the chart.** Responses to small opens (2bb) are not widened: no data supports a width.

### P3 `mediumStackJam` (3.3A D3: undesigned all-ins at 17-40bb)

**Before.** Any chart or band raise that reached 45% of the stack became an all-in. Example: 76s and A5s jammed 20bb
over a 2.5bb open.

**After.** At 17-40bb:
- The all-in is kept only for the **value / re-jam band**: top max(½ × the opponent model's jam width, the value band)
  for that raise level.
- The rest of the raise share:
  - from 25bb, raises to the largest **non-committing** size (40% of the stack), if that is a legal raise of at least
    2× the bet;
  - otherwise, and always below 25bb, **calls** if the price is ≤ 30%, else folds (checks when free).
- 15bb (short-stack branch) and ≥ 41bb are unchanged.

### P4 `smoothScale` (3.2A C and the 3.3A full-ring discontinuity)

**(a) Tendency scaling.** `scaleRangeSmooth` replaces `scaleRange`. A 1.06 read now widens a 27.8% range by 6%, not
by more than 15%. Narrowing has no dead zone.

**(b) Positional fallback.**
- When a line answers an opener with more than 5 players behind, the nearest chart seat's range is used, narrowed by
  openFraction(opener) / openFraction(5).
- Previously it switched to a percentile band.
- The modelled 9-max button 3-bet range was 4.8 / 5.4 / 6.3% vs UTG / UTG+1 / MP, then **11.3% vs LJ** (a 79% jump),
  while the openers' widths only go 11.0 / 12.5 / 14.5 / 15.5%.
- With P4 it rises monotonically with no jump. Chart seats are unchanged.

Neither `contextual`'s equity price gate nor its chart-to-heuristic switch was imported.

**Not changed by P4:** Hero's own answer to early openers (3.3A D7, the nearest-seat chart). That is backlog item P7.

## 4. Before / after tables (169 classes, combo-weighted continue %; 6-max 100bb unless stated)

**P2, continue % (call + 3-bet) by open size:**

| Spot | 2bb | 2.5bb | 3bb | 4bb | 6bb | 8bb | 10bb |
|---|---|---|---|---|---|---|---|
| BB vs BTN, v2 | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 |
| BB vs BTN, P2 | 53.2 | 53.2 | 45.7 | 35.1 | 23.1 | 15.5 | 11.8 |
| BB vs UTG, v2 | 24.9 | 24.9 | 24.9 | 24.9 | 24.9 | 24.9 | 24.9 |
| BB vs UTG, P2 (reference 3bb) | 24.9 | 24.9 | 24.9 | 20.0 | 13.4 | 7.4 | 5.0 |
| BTN vs CO, v2 (3-bet or fold) | 26.2 | 26.2 | 26.2 | 26.2 | 26.2 | 26.2 | 26.2 |
| BTN vs CO, P2 | 26.2 | 26.2 | 25.5 | 21.0 | 12.1 | 9.3 | 7.6 |
| SB vs BTN, v2 | 29.4 | 29.4 | 29.4 | 29.4 | 29.4 | 29.4 | 29.4 |
| SB vs BTN, P2 | 29.4 | 29.4 | 28.8 | 24.8 | 16.0 | 13.3 | 11.8 |
| 9-max BB vs UTG, P2 | – | – | 24.9 | – | 12.8 | – | – |

**Calls vs 3-bets:**
- BB vs BTN: v2 calls 39.4% and 3-bets 13.9% at every size.
- P2 calls 32.8 / 24.2 / 14.1 / 6.4 / 2.7% at 3 / 4 / 6 / 8 / 10bb, and 3-bets 12.9 / 11.0 / 9.0 / 9.0 / 9.0%.
- This matches R1's direction: calling falls with size, 3-bets fall much less.
- **No cliff:** in 0.25bb steps from 2.5bb to 5bb, the BB never drops more than 7 points per step (tested).
- For comparison, `contextual` falls from 53.2% at 3bb to 31.5% at 4bb.

**P2 3-bet sizes, BB vs BTN:**

| Open | v2 | P2 |
|---|---|---|
| 4bb | 16bb | 14.6bb |
| 8bb | 32bb | 25.3bb |
| 10bb | 40bb | 30bb |

**P1, BB continue % with callers:**

| Spot | v2 | P1 |
|---|---|---|
| BB vs CO 2.5bb + BTN | 49.6 | 26.4 |
| BB vs CO 4bb + BTN | 49.6 | 21.6 |
| BB vs CO 6bb + BTN | 49.6 | 21.6 |
| BB vs CO 10bb + BTN | 49.6 | 13.0 |
| BB vs CO 2.5bb + BTN, SB | 54.8 | 26.4 |
| BB vs CO 4bb or 6bb + BTN, SB | 54.8 | 26.4 |
| BB vs CO 10bb + BTN, SB | 54.8 | 20.5 |
| BTN vs HJ 2.5bb + CO | 14.8 | 9.2 |
| BTN vs HJ 4bb + CO | 14.8 | 4.6 |
| SB vs UTG 3bb + CO, BTN | 6.5 | 17.0 |
| 9-max BB vs UTG 3bb + HJ | 28.4 | 23.7 (21.9 with P4) |
| 9-max BB vs UTG 6bb + HJ | 28.4 | 18.9 (17.0 with P4) |

Value-squeeze shares are identical to v2 in every spot. Two callers at 4-6bb give a wider range than one (26.4% vs
21.6%): the price is better and pairs / suited hands get the per-caller bonus.

**P3, BB vs a CO 2.5bb open:**

| Stack | v2 | P3 |
|---|---|---|
| 17bb | 22.6% call, 10.1% all-in | 25.1% call, 7.6% all-in |
| 20bb | 22.6% call, 10.1% all-in | 26.4% call, 6.3% all-in |
| 15, 25, 30, 40, 50bb | – | identical to v2 |

- **CO opens and faces a 7.5bb BTN 3-bet** (17 / 20 / 25 / 30bb): the CO's all-in share drops from 4.1% to 3.5%
  (3.2% at 30bb). The hands removed now call or fold, depending on the price.

## 5. Hand-specific regression outcomes (all deterministic tests)

| Case | Before (v2) | After |
|---|---|---|
| Q8o / K5o / A4o, BB vs CO 4bb or 6bb + BTN | call | fold (P1); also folds at 2.5 and 10bb, from the BTN and SB, with one or two callers, and at 9-max |
| Q4o in the same spots | fold | fold |
| 65s, BB vs CO 2.5bb + BTN | fold | call |
| 76s, BB vs CO 2.5bb + BTN | call | call |
| 65s / 76s, BB vs CO 4bb + BTN | fold / call | call / call |
| 65s / 76s, SB vs UTG 3bb + 2 callers | fold | call |
| 65s / 76s, BB vs CO 10bb + BTN | fold / call | fold / fold |
| 65s / 76s, BTN vs HJ 2.5bb + CO | fold | fold |
| 22, BB vs CO 4bb + BTN / 10bb + BTN | call / call | call / fold (implied odds 10x < 12x) |
| 76s, BB vs BTN 8bb | 3-bet to 32bb | fold (P2) |
| AA, BB vs BTN 8bb | 3-bet to 32bb | 3-bet to 25.3bb |
| AA / KK / QQ / AKs, BB vs BTN 10bb | 3-bet | 3-bet; A5s / 76s / 65s no longer 3-bet |
| 76s / A5s, BB vs CO 2.5bb at 17bb and 20bb | all-in | call (P3) |
| AA / KK / AKs, same | all-in | all-in |

## 6. All-169-hand coverage results

**Targeted tables** (`b33-preflop-compare.ts targeted`):
- 75 configurations × 169 classes × 6 engines (v2, P1, P2, P3, P4, all). 0 illegal candidates.
- Changed classes per configuration (flag vs v2) are listed in `PHASE_3_3B_COMPARISON_DATA.json`. Examples:
  - BB vs BTN: 53 classes at 3bb, 72 at 4bb, 90 at 6bb, 100 at 8bb, 105 at 10bb; 0 at 2 and 2.5bb.
  - BB vs CO + BTN: 38 classes at 2.5bb, 52 at 4-6bb, 64 at 10bb.
  - 20bb BB vs CO: 11 classes.

**Global sweep:** every Phase 3.3A coverage state (3,354; 2/6/9/10-handed; 15-200bb; 8 situations) × 20 sample hands
= 67,080 decisions per engine.

| Flag | Decisions changed | Situations | Explained by the flag's own note (P4: early opener) | Unexpected | Illegal |
|---|---|---|---|---|---|
| P1 | 1,546 | open + caller only | 1,546 | **0** | 0 |
| P2 | 0 | – (the sweep uses standard 2.5-3bb sizes, at or below the reference) | – | **0** | 0 |
| P3 | 102 | open 24, 3-bet 78 (25 and 40bb states) | 102 | **0** | 0 |
| P4 | 156 | 3-bet 60, flat-then-3bet 96 (7-10 handed, early openers) | 156 | **0** | 0 |
| all four | 1,804 (= the sum) | as above | 1,804 | **0** | 0 |

## 7. Unexpected or questionable decision changes

The sweep found no change outside each flag's states. Within them, these results deserve review before any release:

1. **P2 drops suited broadways first** (QJs, QTs, JTs fold vs an 8bb button open) while keeping A5s 79% and KTs as a
   call. The retention order is the raw-equity ordering. R1's deep unraked example keeps suited broadways and pairs vs
   a 7x open. At 100bb raked, folding is closer. **Strategic uncertainty.**
2. **P2: 98s / 97s keep 40% of their 3-bet vs a 4bb open, and fold the rest.** As bluff 3-bets they are phased out;
   as call candidates they rank too low in raw equity to be kept. **Heuristic artefact of equity ordering.**
3. **P2: small pairs (22, 33) fold vs an 8bb button open** (stack 13× the call < 15×). That is the set-mining
   threshold choice.
4. **P1: ATo / AJo still call a 10bb open + caller in the BB** (top half of the narrowest range in the pot gets +5
   points of ceiling). Large opens may represent stronger ranges (3.3A U4), which P1 does not model.
5. **P3: KQs at 20bb** mixes 33% all-in and 67% call (the value-band boundary falls inside its class).
6. **P1 + P4 at 9-max:** P4 narrows the modelled caller range, so P1's offsuit window narrows (23.7% → 21.9% at 3bb,
   18.9% → 17.0% at 6bb).
   Expected and stated.

## 8. Remaining unvalidated assumptions

**Explicit solver-backed conclusions used, directionally only (R1, GTO Wizard):**
- larger opens deserve fewer calls, even against an unchanged range;
- 3-bet frequency falls much less than calling;
- a slightly smaller 3-bet multiple against larger opens.

**Educational / reference-chart approximations:**
- The Greenline / Pekarstas charts themselves, unverified (3.3A U1).
- The opener's documented open size (Greenline page 4) used as P2's reference.

**Engineering safety constraints:**
- P3's 45% commitment threshold (inherited);
- P3's 40% non-committing raise, the 25bb raise-and-fold floor and the 30% call price;
- P4's proportional narrowing.

**Heuristic choices needing future evaluation:**
- P1's category ceilings, adjustments and 12× implied-odds test.
- P2's retention formula (p_zero = 0.45), raw-equity retention order, 15× pair rule, bluff phase-out between 1× and
  2× and the 3-bet multiple.
- P3's jam band.
- Rake: PokerNow is usually unraked, while R1 / R3's numbers are raked.
- What 5-10bb live opens represent (3.3A U4).

No exact solver frequency was introduced anywhere.

## 9. Candidates for a supervised release (Phase 3.3C, on instruction)

Ordered by how safe and well-founded each is. None should be judged by the unqualified self-play or counterfactual
evaluators. The route is supervised play, with each decision's `phase 3.3B` basis note logged and reviewed.

| Order | Flag | Why |
|---|---|---|
| 1 | `mediumStackJam` (P3) | **Safety constraint.** It removes undesigned all-ins only, keeps value jams, changes 102 / 67,080 sweep decisions and nothing outside 17-40bb. Lowest risk. |
| 2 | `smoothScale` (P4) | Opponent-model consistency only. With neutral reads it changes no six-max decision. At full ring it touches only lines facing early openers. Low risk. |
| 3 | `multiwayBound` (P1) | Fixes the confirmed live defect (Q8o / K5o-type multiway calls). Its ceilings are heuristic, and it narrows BB multiway defence substantially (49.6% → 21.6-26.4%). Candidate for supervised release, with review of §7.4. |
| 4 | `sizeGraded` (P2) | Largest behaviour change, and the most frequent live spot (56% of faced live opens were ≥ 5bb). Best supported directionally (R1), most heuristic in detail (§7.1-7.3). Release only after a review of its hand ordering, possibly with a playability-adjusted order instead of raw equity. |

No flag is enabled by default.

Reproduce:

```
npx tsx sim/bot/b33-preflop-compare.ts targeted --out t.json
npx tsx sim/bot/b33-preflop-compare.ts sweep --engine v2 --out v2.jsonl     # and p1, p2, p3, p4, all
npx tsx sim/bot/b33-preflop-compare.ts diff --base v2.jsonl p1.jsonl p2.jsonl p3.jsonl p4.jsonl all.jsonl --out d.json
npx vitest run tests/bot/preflop-33b.test.ts tests/bot/preflop-audit-33a.test.ts
```
