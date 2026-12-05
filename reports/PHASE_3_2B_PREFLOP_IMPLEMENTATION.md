# Phase 3.2B: raise-size-aware preflop strategy and range consistency

Date: 2026-12-04. Branch `autonomous-bot`, from `c3f4a8c` (0.9.3). Baseline: the unchanged production strategy of
`c3f4a8c` (version 2 preflop, registration precedence, no corrections), which stays the default for versions 1, 2
and 3.

The candidate is one flag, `PreflopCorrections.contextual` (`src/bot/strategy/preflop.ts`), **off by default**. Benchmark
engine id: `v2-ctx`. The 3.1c flag `priceAware` was not used or enabled.

**Outcome: candidate REJECTED for production; the unchanged baseline stays the default.**

In deterministic tests the candidate fixes the 2026-11-29 defects:
- Q8o and Q4o fold;
- 65s no longer 3-bets a 5bb open from a chart made for 2.5bb;
- no more 17-40bb jams from 100bb charts;
- blind defence against small opens is identical to the baseline.

The pre-registered development benchmark (seeds 36036-36045) failed three gates:
1. **Validity:** the call-anything negative control was significantly *rewarded* on the six-handed punisher pool.
2. **Degradation bound:** on the two pools that did punish it (version 2 self-play), the candidate was level with
   the baseline, +10.4 ± 24.7 bb/100. That is too uncertain to rule out a material loss.
3. **Legality:** the candidate threw on 2 decisions. This bug is fixed and regression-tested.

Per the rule, the held-out seeds (37000+) were **not** run and no improvement is claimed. The flag stays
off-by-default and experimental, as `priceAware` does.

---

## 1. Root causes addressed

| Phase 3.2A finding | Root cause | What the candidate does |
|---|---|---|
| **A** h22 Q8o calls 9bb more (needs 30%, equity 24%) | Squeeze/overcall band (`preflop.ts` branch 5b) decides calls with no price input | Every call that is not taken from a chart used within its assumptions must pass a **price gate** (§2.2) |
| **B** same answer from a 2bb to a 10bb open | No size input to the band, the chart branch or the opponent model | The open size is read, bucketed (standard ≤ 3.5bb, large ≤ 6bb, very large > 6bb) and enters chart applicability, the gate's price and the opener-range hypotheses |
| **C** h26 Q4o call from a 7-hand read | `scaleRange` widening = union with an unrelated equity prefix, plus a step at 5% | `scaleRangeSmooth`: widening adds exactly (s − 1) × the range's own mass; a 1.06 read widens a range by 6% |
| **D** one caller turns BB defence from the chart into a wider band (Q8o call, 65s fold) | No `vs-open-call` data; band ordered by heads-up equity only | With callers, the continue set is **bounded by the heads-up chart for the same seats**, then price-gated |
| **E** opponents' open ranges ignore the size | `opponentPreflopRange` has no size input | In the gate only: a large open is evaluated against a stated 50/50 mixture of two hypotheses (§4) |
| **F** 100bb chart 3-bets become all-ins at 17-40bb | Commitment rule applied to chart raises outside the chart's stack range | 17-40bb: a raise that would commit Hero is kept only for the opponent model's own re-jam band (or the value band); the rest is price-gated |
| 3.1c / 3.2A §2.2: continuations ranked against fixed top-of-all-hands percentiles | vs-3bet fallback, "top 2% or fold" after a flat, limp-then-raised used chart/band slices unrelated to Hero's range | Continuations are **ranked within Hero's own entering range** (open, isolation raise, limp, flat), then price-gated |

Not addressed (unchanged): chart precedence (registration; the documented-precedence switch was not bundled into this
candidate, to keep one cause per change), the suspected Greenline transcriptions S1/S2 (no source document), rake
(unknown at the table; stated as "not modelled"), unopened-pot ranges, heads-up tables, short stacks (≤ 16bb) and
all-in calls.

## 2. Modified preflop branches

### 2.1 Inputs (`src/bot/strategy/preflop-context.ts`, additive)

`classifyPreflop` already reads the rules engine's state that the tracker maintains; the candidate reads only that
(no second reconstruction of the history). New fields, unused by the shipped engines:

| Field | Meaning | Provenance |
|---|---|---|
| `heroEntry` | Hero's first voluntary action: `rfi`, `iso`, `limp`, `overlimp`, `call`, `3bet`, `4bet+`; otherwise `blind` (SB/BB post), `posted` (re-entry live post: forced, never aggression) or `none` | observed |
| `heroEntryToBB`, `heroCommittedBB` | size of that action; chips Hero already has in this street (sunk) | observed |
| `deadMoneyBB` | antes, dead posts and folded players' chips | observed |
| `callerPositions` | callers since the last raise | observed |
| `openSizeBB`, `openSizeBucket` | first raise minus 1bb per limper; standard / large / very-large | observed (`missing` if the recorded size is not a positive number) |
| `provenance` | positions, sizes, stacks, Hero entry: observed; opponent ranges: inferred; rake: unavailable | – |
| `invalid` | reasons the state is incomplete (invalid raise size, raise without opener, invalid call amount) | – |

Existing inputs used as before: Hero's position and "players behind", dealt-in count, effective stack, opener and
last raiser (seat, position, size, multiple), callers, amount to call, pot, 3-bet / 4-bet history, antes.

### 2.2 The price gate (`src/bot/strategy/preflop-contextual.ts` `priceGate`)

A call is kept only if

```
R × equity × (pot + call) − call − margin × (pot + call) > 0
```

- `equity`: Monte Carlo (2,000 samples) of Hero's actual cards against the engine's own ranges of every player in the
  pot (the same ranges the all-in rule and postflop use).
- `R`: the existing flop realisation factor (`postflop.ts realizationFactor`: 0.92 in position, −0.07 out of
  position, −0.02 per extra opponent), with two bounded, documented corrections: **+0.05** for pairs and suited hands
  when the stack-to-pot ratio after the call is ≥ 6 (hands that win big pots by hitting hard), **−0.03** for offsuit
  non-pairs outside the top 20% (domination).
- `margin`: the all-in rule's 1.5% + 2% per player still to act, **+1%** when the open is non-standard (range
  uncertainty).
- `call`: the increment only; Hero's chips already in (blinds, live posts) are sunk.
- Rake: not modelled (the table's rake is unknown); every gate text says so.

It is a heuristic built from the engine's own models, not an equilibrium computation.

### 2.3 Branch by branch (only when `contextual` is set; reason code in brackets, shown in the decision basis and in `decision.preflop.rule`)

| Branch | Shipped engine | Candidate |
|---|---|---|
| 5a facing one open, chart exists, open ≤ 3.5bb | chart | **unchanged** `[chart-within-assumptions]` |
| 5a facing one open, chart exists, open > 3.5bb | chart (size departure labelled only) | `[chart-outside-size]`: the chart's 3-bets kept only for value hands (top `clamp(0.3 × opener width, 2.5%, 12%)`); its other continuing hands are price-gated calls; the rest folds |
| 5a facing one open, no chart | price-blind band | `[band-gated]`: band 3-bets kept, band calls price-gated (fold-only) |
| 5b open + callers, the heads-up chart for the same seats exists | price-blind band | `[overcall-bounded-by-hu-chart]`: squeeze the band's value only; call candidates = the heads-up chart's continue set (never wider), price-gated |
| 5b open + callers, no heads-up chart (opener earlier than any chart seat, ...) | band | `[band-gated]` |
| 5c Hero limped, faces a raise | chart/band with an "Hero limped" note | `[after-limp-entering-range]`: value raises only; call candidates = hands in the top (1 − price) of Hero's limp range, price-gated |
| 6a facing a 3-bet after a standard (≤ 3.5bb) first-in open, no callers, 3-bet ≤ 4.5× | chart | **unchanged** `[chart-within-assumptions]` |
| 6a/6b facing a 3-bet otherwise (after an isolation raise, a larger open, a squeeze, no chart) | chart or price-blind band | `[vs-3bet-entering-range]`: value re-raises kept; call candidates = the source's calls or hands in the top (1 − price) of Hero's entering range, price-gated |
| 6c Hero flatted, faces a 3-bet | "4-bet top 2%, fold the rest" | `[flat-then-3bet-entering-range]`: same rule with Hero's flat range |
| 17-40bb, a raise the commitment rule turns into an all-in | all-in | `[...+medium-stack-jam-bound]`: all-in only within the opponent model's own re-jam width at that depth (`0.5 × jamFraction(stack)`) or the value band; the rest price-gated |
| state with an invalid size / missing opener | – | `[invalid-state]`: the shipped rule decides (fail-safe) |
| all-in calls, ≤ 16bb, heads-up tables, unopened pots, cold 4-bets, facing 4-bets | – | **unchanged** |

"(1 − price)" is an MDF-style upper bound on how much of the entering range may continue; the gate then removes the
calls the engine's own equity says lose. A hand that is not in the modelled entering range (Hero's earlier action did
not come from it, e.g. a mixed or scripted action) gets no added continuation.

### 2.4 Opponent model

`scaleRangeSmooth` (`src/bot/ranges/preflop-model.ts`) replaces `scaleRange` for chart-derived opponent ranges when
the candidate is on (passed through `buildTable`, `agent.ts`). Width after a read s: exactly width × s (test: 1.01 to
1.5 within 0.1%); narrowing identical to before.

## 3. Range metadata and assumptions

The library already carries per-pack assumptions (`PackAssumptions`: format, players, stack range, ante, rake text,
open size; per spot `stackBB`, `sizing`, `conditional`). Phase 3.2B uses them as applicability limits, not only labels:

| Assumption | Built-in packs | How the candidate treats a departure |
|---|---|---|
| Table size | 6-handed; mapped by players behind | unchanged: same-"behind" seat, labelled (3.2A §2.1); an opener earlier than any chart seat is never answered with the nearest seat's chart inside the new rules |
| Position / action context | spot scenario + seats | the heads-up `vs-open` spot bounds the multiway continue set; the `vs-3bet` chart is applicable only after a standard first-in open with no callers |
| Reference open size | 2.5bb (`openSizeBB`) | applicable up to 3.5bb; beyond: value 3-bets only, other hands price-gated |
| Effective stack | 60-150bb | 17-40bb: chart raises that commit Hero are bounded by the re-jam band; 40-60bb and > 150bb: used as before, labelled |
| Rake | not stated by either pack | not modelled anywhere; stated in every gate text |
| Source / provenance | both packs unverified transcriptions, licence unknown (3.2A §3.2) | unchanged; nothing is described as solver output or GTO |

No chart was edited, added or re-weighted.

## 4. Behaviour on standard and large opens

### 4.1 The four recorded spots (shipped engine → candidate)

`npx tsx sim/bot/preflop-size-sweep.ts --candidate` (neutral reads, seed 7). Fold / call / raise %, then the rule.

| Spot | Open 2 / 2.5 / 3bb | Open 5bb | Open 9 / 10bb |
|---|---|---|---|
| Q8o BB vs CO + SB call, 65.5bb, 4 dealt in | shipped: call (band "continue top 49%") → candidate: **fold** `[overcall-bounded-by-hu-chart]` | call → **fold** | call → **fold** |
| Q4o BB vs CO + SB call, 85bb | fold → fold `[overcall-bounded-by-hu-chart]` | fold → fold | fold → fold |
| 65s BTN vs CO, 91bb, 5 dealt in | 3-bet → **3-bet** `[chart-within-assumptions]` | 3-bet → **fold** `[chart-outside-size]` | 3-bet (to 27-30bb) → **fold** |
| 33 SB vs HJ + CO call, 101.5bb | fold → fold `[overcall-bounded-by-hu-chart]` | fold → fold | fold → fold |

Other sweeps under the candidate:
- **Stack depth** (recorded sizes): at 20bb the computed all-in rule decides as before (Q8o, Q4o fold). From 30 to 200bb
  Q8o and Q4o fold (shipped: Q8o called 30-200bb). 65s over a 5bb open folds at 20-200bb (shipped: **all-in at
  20-30bb**, DEFECT F; 3-bet deeper).
- **Callers** (8-handed, BB vs CO 3bb, 100bb): Q8o and Q4o fold with 0-3 callers (shipped: Q8o called with 1-3);
  **65s calls with 1-2 callers** (shipped: folded) and 3-bets with none; 33 calls with 0-2 callers and folds with 3 (MP open; shipped: called). The multiway
  ordering now favours the suited connector over the dominated offsuit queen (DEFECT D).
- **Hero's seat** (9-handed, UTG 3bb, no caller): identical to the shipped engine (charts within assumptions; early
  seats use the band, whose calls are now gated).
- **No caller, open size** (BB Q8o / Q4o, SB 33): 2-3bb identical to the shipped engine; at 5-10bb the chart is outside
  its size and Q8o, Q4o and 33 fold (shipped: 33 3-bet the SB vs HJ at every size).

### 4.2 Defence width over all 169 hand classes (6-handed, 100bb, combo-weighted)

| Spot | Shipped: call / 3-bet | Candidate: call / 3-bet |
|---|---|---|
| BB vs CO 2.5bb, no caller | 22.6% / 10.1% | 22.6% / 10.1% (identical: chart within assumptions) |
| BB vs CO 2.5bb + BTN call | 43.3% / 6.3% | 26.4% / 6.3% (continue 32.7% = the heads-up chart's width) |
| BB vs CO 5bb, no caller | 22.6% / 10.1% | 9.1% / 5.8% |
| BB vs CO 10bb + SB call | 43.3% / 6.3% | 0.0% / 6.3% |
| BTN vs CO 5bb | 0.0% / 26.2% | 0.4% / 7.6% |

How 2.5bb, 5bb and 10bb opens differ under the candidate:
- **2.5bb (and up to 3.5bb):** the chart decides heads-up exactly as before. With callers, the continue set is the
  heads-up chart's continue set, price-gated (nearly all of it passes at these prices).
- **5bb:** the chart is outside its size assumption. Value 3-bets stay; the rest of the chart's continuing hands must
  pass the gate at a 38-44% price against a 50/50 mixture of the modelled opener range and its strongest 80%.
- **10bb:** same, with the strongest 60% as the tight hypothesis. Out of position and multiway, almost nothing but
  value re-raises passes. This is deliberately conservative: what 5-10bb opens contain is unmeasured (3.2A §6.2).

### 4.3 Large-open opponent ranges

Hypotheses, each weighted 0.5 (population prior; no per-player large-open statistic exists, so nothing updates it):
- *loose*: the large open is the seat's normal (read-adjusted) opening range;
- *strong*: the strongest 80% (open 3.5-6bb) or 60% (open > 6bb) of that range.

The gate evaluates equity against the mixture. Re-raises above 4× the previous raise get the same treatment (80%).
The prior is not fitted to data and is stated in every gate text; the benchmark's 'huge' cells (§6) test the loose
world, where tightening is most likely to cost.

## 5. Reconstructed 2026-11-29 regression cases

Fixture `tests/bot/fixtures/live-2026-11-29-preflop.json` (anonymised), tests in `tests/bot/preflop-contextual-32b.test.ts`.

| Hand | Shipped | Candidate | Rule and reason |
|---|---|---|---|
| h22 Q8o BB, 10bb CO open + SB call, 65.5bb | call | **fold** | `overcall-bounded-by-hu-chart`: the heads-up BB-vs-CO chart folds Q8o; the gate alone also folds it (needs 30.0%) |
| h26 Q4o BB, 9bb CO open + SB call, 85bb | call live (fold with neutral reads) | **fold** with neutral reads and with the live 1.06 read (smooth widening) | `overcall-bounded-by-hu-chart` |
| h10 65s BTN, 5bb CO open | 3-bet to 15bb | **fold** | `chart-outside-size`: 65s is not a value 3-bet; gate 36.4% (37.5% equity × 0.97) against 43.5% + 6.5% margin |
| h32 33 SB, 3bb HJ open + CO call | fold | fold | `overcall-bounded-by-hu-chart`: the chart continues 33; the gate gives 24.9% against 25.0% + 3.5% (a close fold; set-mining value is only the +0.05 realisation credit) |

Range-consistency spots (6-handed, 100bb; tests pin the rule, the reason and gate consistency):

| Spot | Shipped | Candidate | Rule: what decided |
|---|---|---|---|
| 65s, Hero BTN isolated a UTG limp to 4bb, UTG 3-bets to 12bb | fold | fold | `vs-3bet-entering-range`: 65s ranks at 95% of Hero's BTN-ISO range; only the top 69% (1 − price) may continue |
| QJs, Hero over-limped on the BTN, BB raises to 6bb, UTG folds | fold | fold | `after-limp-entering-range`: rank 46% of the limp range (a candidate); gate 39.5% against 37.0% + 2.5% margin: fold by a hair |
| T9s, Hero CO opened 2.5bb, BTN 3-bets to 7.5bb | call | call | `chart-within-assumptions` (identical to the shipped engine) |
| T9s, Hero CO opened **5bb**, BTN 3-bets to 15bb | call (chart) | call | `vs-3bet-entering-range`: rank 79% of the CO opening range is outside the top 68%, but the chart continues it; gate 36.5% against 31.7% + 1.5%: call |
| 88 / AJs, Hero HJ flat-called a UTG open, BTN 3-bets to 10bb | fold ("top 2% or fold") | fold | `flat-then-3bet-entering-range`: neither hand is in the modelled flat range (the chart 3-bets or folds them), so Hero's flat did not come from it and no continuation is added |

## 6. Benchmark

Full tables: [reports/PHASE_3_2B_BENCHMARK.md](PHASE_3_2B_BENCHMARK.md), generated by `sim/bot/b32-report.ts` from the
run's JSON lines.

Setup:
- suite `b32`: 10 cells × 4 engines × 2,000 deals;
- development seeds 36000 + cell index (36036-36045);
- 150 postflop samples; paired by deal; 95% intervals; rake applied after the fact;
- wall time about 25 minutes (4 processes).

Engines:
- `v2`: the baseline;
- `v2-ctx`: the candidate;
- `neg-loose-call` (negative control): v2, but every price-blind band fold becomes a call;
- `neg-call-any` (negative control): v2, but every preflop fold facing a raise becomes a call when the call costs at
  most 20bb.

Opponent sizing 'huge' (new, declared before the run) resizes opponents' first raises to 5, 7 or 10bb **without
changing their ranges**. This is the world in which large opens are simply loose opens, where tightening is most
likely to cost.

### 6.1 Results (bb/100; differences paired against v2; `*` = interval excludes 0)

| Cell | v2 | v2-ctx − v2 | neg-loose-call − v2 | neg-call-any − v2 |
|---|---|---|---|---|
| b-hu-nit-100 | +4.3 ± 35.4 | 0.0 (identical: heads-up tables untouched) | 0.0 | **−143.8 ± 62.0 \*** |
| b-hu-caller-100 | +259.1 ± 89.4 | 0.0 | 0.0 | +72.3 ± 50.9 \* |
| b-six-100-std | +183.2 ± 89.7 | **−50.9 ± 49.6 \*** | +52.4 ± 69.0 | +63.6 ± 145.6 |
| b-six-100-huge | +240.3 ± 118.4 | −55.9 ± 75.6 | −40.4 ± 75.6 | −99.7 ± 165.3 |
| b-nine-100-std | +154.8 ± 83.9 | −11.8 ± 41.8 | +78.2 ± 93.9 | +184.9 ± 177.0 \* |
| b-nine-100-huge | +177.1 ± 108.5 | −53.9 ± 81.8 | −47.4 ± 100.2 | +4.3 ± 188.4 |
| b-six-punish-100 (punishing) | +148.4 ± 78.2 | −21.6 ± 27.2 | +5.3 ± 35.9 | **+136.6 ± 94.5 \*** |
| b-nine-punish-100-huge (punishing) | +113.9 ± 68.5 | +10.3 ± 40.0 | +52.0 ± 70.2 | −29.6 ± 127.6 |
| b-six-self-100 (punishing) | −15.4 ± 46.0 | +19.6 ± 38.3 | −10.5 ± 37.6 | **−306.2 ± 129.2 \*** |
| b-nine-self-100-huge (punishing) | +30.6 ± 42.8 | +1.2 ± 31.3 | −2.1 ± 45.6 | **−275.5 ± 118.5 \*** |
| **pooled, all cells** | +129.6 ± 25.5 | **−16.3 ± 14.6 \*** (rake −15.0 ± 14.4 \*) | +8.8 ± 19.8 | −39.3 ± 42.2 (rake −64.5 ± 41.5 \*) |
| **pooled, valid cells** (the two self-play cells) | | +10.4 ± 24.7 (rake +11.6 ± 24.3) | | |

Process measures:
- VPIP: v2 27.1%, v2-ctx 24.4%, neg-loose-call 36.8%, neg-call-any 97.8%.
- Facing a 3-bet, v2-ctx folds 52.1% (v2 53.9%).
- First-in raise rates are identical: the candidate does not touch unopened pots.
- Legality-gate replacements: 0.
- Preflop latency: median 2.0 ms for both; p95 4.1 ms (v2-ctx) against 3.6 ms (v2).

### 6.2 Negative controls (validity gate)

| Punishing cell | neg-call-any − v2 | Valid? |
|---|---|---|
| b-six-punish-100 | +136.6 ± 94.5 (**rewarded**) | no, and the rule stops promotion |
| b-nine-punish-100-huge | −29.6 ± 127.6 | no (not detectably punished) |
| b-six-self-100 | −306.2 ± 129.2 | yes |
| b-nine-self-100-huge | −275.5 ± 118.5 | yes |

- **The negative-control sanity check failed on the value-punisher pools.**
  - Calling every raise up to 20bb with any two cards gained +137 bb/100 against the six-handed punisher pool.
  - At nine-handed it was not detectably punished.
  - This is the Phase 3.1c / 3.2A failure again: those opponents do not make loose calling pay, so they cannot judge a
    change to preflop calling.
  - As instructed, **the strategy-promotion decision stops here**, and the benchmark was not redesigned.
- Version 2 self-play punished the same control heavily (−306 and −276 bb/100), so it is the only credible judge here.
  The heads-up nit also punished it (−144), but heads-up tables are outside the candidate's scope.
- `neg-loose-call` (the 3.1c control) was not significantly negative anywhere. It was positive on the passive pools
  (+52 and +78), and +8.8 ± 19.8 pooled.

### 6.3 The candidate

- **On the valid cells (self-play)** it was level with or slightly ahead of v2: +19.6 ± 38.3 and +1.2 ± 31.3, pooled
  **+10.4 ± 24.7 bb/100**. There is no evidence of degradation, but none of improvement either. The lower bound
  (−14.3) misses the pre-registered −10 bb/100 "material degradation" threshold, so Gate 2 fails as written.
- **On the non-punishing pools** it lost: −50.9 ± 49.6 at six-handed standard, and −16.3 ± 14.6 pooled over all
  cells.
  - This is the direction a fold-leaning change takes against opponents that reward any extra flop (3.2A §7.1).
  - Those pools were declared non-judging before the run, but the result is reported here.
  - It is also what would happen live if real opponents were as passive as those programs. That is the main open risk
    of the candidate's conservatism against large opens.
- **Illegal actions:** 2, in `b-nine-100-std`.
  - **Cause:** the candidate threw a null-size exception on a small raise over four limpers, where "open minus 1bb per
    limper" reached zero. The harness replaced both actions with folds.
  - **Fix:** the open size is never below min(raise, 2bb), and a missing size is flagged as an invalid state. A
    regression test was added.
  - **Recheck:** that cell alone was re-run, giving 0 illegal actions and byte-identical per-deal results (hash
    `745b0c73e4fa36e1` both times). The rest of the suite was not re-run.

### 6.4 Gates

| Gate (brief §8 / pre-registered rule) | Result |
|---|---|
| 1. Q8o and Q4o handled by the intended context-aware policy | **pass** (tests) |
| 2. Large-raise defences no longer reuse small-raise assumptions | **pass**: charts apply only up to 3.5bb; beyond that, the gate and the size hypotheses decide |
| 3. Legitimate small-raise defences remain | **pass**: heads-up spots identical to the baseline at 2-3bb; multiway, the continue set is the heads-up chart's width and nearly all of it passes the gate |
| 4. Betting-history interpretation preserved | **pass**: the classifier fields are additive, and all earlier preflop and context tests pass |
| 5. No illegal actions or tracking regressions | **failed in the run** (2 thrown decisions); fixed afterwards, but not re-validated by a fresh benchmark |
| 6. No demonstrated material degradation against credible opponents | **inconclusive**: +10.4 ± 24.7 on the valid pools, lower bound below −10 |
| 7. The negative control passes before benchmark comparisons are trusted | **fail** on the value-punisher pools (control rewarded); pass on self-play |
| Pre-registered: held-out run | **not run** (development gates failed) |

**Decision: not promoted.** `contextual` stays off in every engine. Unchanged:
- the extension;
- versions 1, 2 and 3, including version 3's preflop fallback to version 2;
- the user's strategy selection.

## 7. Remaining unsupported scenarios

- What 5-10bb opens contain at these tables (the 50/50 prior is a placeholder; needs population data with showdowns).
- Squeeze, vs-squeeze, cold 4-bet and limp-reraise **data**: the candidate bounds and gates the heuristics; it does
  not supply ranges.
- 7-10-handed early seats (behind 6-8): still the `OPEN_BY_BEHIND` heuristic for RFI; `consistentOpener` off.
- 17-40bb: a re-jam bound, not designed 3-bet / call / fold ranges for that depth; 40-60bb and > 150bb use 100bb charts.
- Rake (unknown per table), antes (labelled only), straddles.
- Chart precedence and the suspected Greenline transcriptions (S1, S2).
- Implied odds are a single bounded realisation credit, not a model.
- Postflop play after the new continuations (v1/v2/v3 postflop unchanged).

## 8. Tests and verification

- **Targeted:** `tests/bot/preflop-contextual-32b.test.ts`, **31 tests, all pass**.
  - **Inputs (5):** Hero entry for every kind, size buckets, the limper adjustment, and a re-entry live post (forced,
    not a raise; increment-only price).
  - **Large-raise defence on the four recorded hands (5):** Q8o folds through the chart bound, and the gate alone
    also folds it; Q4o folds with the neutral read and with the live 1.06 read; 65s gets `chart-outside-size`; 33's
    gate prices the increment.
  - **Synthetic large-raise spots (7):**
    - Q8o and Q4o at 2, 2.5 and 3bb;
    - small-open blind defence identical to the baseline (8 hands × 3 sizes);
    - premium hands still re-raise 9-10bb opens;
    - stack depths 20-200bb;
    - DEFECT F flipped;
    - DEFECT D flipped (multiway ordering, never wider than heads-up);
    - heads-up tables untouched.
  - **Range consistency (6):**
    - 65s after Hero's isolation raise;
    - QJs after a limp;
    - a 3-bet after a standard open (identical to the chart);
    - a 3-bet after a 5bb open;
    - a 3-bet after a flat call;
    - the existing Hero commitment.
  - **Opponent model (2):** DEFECT C flipped (width × s within 0.1%); large-open hypotheses stated only for large
    opens.
  - **Safety (6):**
    - an invalid raise size gives `invalid-state` and a legal action;
    - the small-raise-over-many-limpers regression;
    - no opponent ranges gives no call;
    - a 9-handed UTG opener never borrows the 6-max chart in the bound;
    - no illegal action over 7 spots × 25 hand classes;
    - the production default is off and no extension or adapter file sets it.
- **Earlier preflop tests unchanged and passing:**
  - `preflop-audit-32a` (19): its DEFECT pins still describe the shipped engine;
  - `preflop-consistency-31c`;
  - `preflop-context`.
- **Full unit suite** (at most 4 workers, after the exception fix): **99 files, 1,351 tests, all pass**.
- **Static checks:** `tsc --noEmit` and `typecheck:tools` pass. `npm run lint` gives 0 errors; its 190 warnings are
  in unchanged files and in the sim tools (`no-console`). The changed `src/` and test files have none.
- **Not run:**
  - production build and Chromium regressions: the candidate is rejected and no production default changed (brief §9);
  - held-out benchmark: development gates failed.

## Appendix: commands

```
npx vitest run tests/bot/preflop-contextual-32b.test.ts tests/bot/preflop-audit-32a.test.ts tests/bot/preflop-consistency-31c.test.ts tests/bot/preflop-context.test.ts
npx tsx sim/bot/preflop-size-sweep.ts --candidate            (sweeps with the candidate)
npx tsx sim/bot/v4-bench.ts --suite b32 --seed-base 36000 --deals 2000 --cells <ids> --json run.jsonl
npx tsx sim/bot/b32-report.ts run*.jsonl --title "..." --out report.md
```
