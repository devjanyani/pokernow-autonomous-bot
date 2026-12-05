# Phase 3.2C: preflop evaluator validation

2026-12-05. Branch `autonomous-bot`, from `a9a6b4a`. Version 0.9.3.

**Scope:** evaluation tooling only.
- No production strategy, extension, setting or default changed.
- `contextual` and `priceAware` stay off.

Generated tables, hand traces and the recorded-session aggregates are in
[PHASE_3_2C_DIAGNOSTICS.md](PHASE_3_2C_DIAGNOSTICS.md).

## 0. Verdict

**The evaluator is NOT ready to compare preflop strategies.**
- Under the validity rule registered before the run (reports/V4_PREREGISTERED_SEEDS.md, Phase 3.2C), no cell can judge a
  preflop calling change.
- The 3.2B "punisher" result is explained. It is not an accounting bug: there are two causes.
  1. The control was not the control the report described: about two thirds of its changes were open-limps.
  2. The punisher opponents pay off postflop by construction, so any extra flops seen are profitable against them.
- Two real harness defects were found and fixed:
  - self-play pairing depended on run order;
  - the rake base included the uncalled bet.
- Neither defect changes a 3.2B conclusion.

## 1. Accounting validation

| Item | How it was checked | Result |
|---|---|---|
| Chip conservation | `playHand` throws on any violation; per-hand nets sum to 0 (new session test; engine fuzz 2-10 players with uneven stacks, antes, straddles) | correct |
| Pot construction, side pots, uncalled bets, odd chips | existing `tests/bot/engine.test.ts` (three all-in sizes, uncalled return, split with odd chip, end-to-end side pots); new session test with stacks 15/40/90/200bb all-in | correct: nobody loses more than their stack or wins more than they cover from each opponent |
| Stack updates in cash mode | every hand starts from the configured stack | correct |
| Forced blinds and antes | exactly `post-sb 50`, `post-bb 100` per hand, no antes unless configured | correct |
| All-in handling | short all-in does not reopen betting (existing); multi-all-in settlement (new) | correct |
| Fold EV vs incremental call EV | scripted hands: SB fold −0.5bb, BB fold −1bb, BB call of a 3bb open then flop fold −3bb, other seats 0 | correct; the paired difference therefore compares exactly the incremental chips |
| Tournament logic in cash games | blind levels passed in cash mode are ignored; stacks never carry over | correct |
| Paired-hand randomness | same seed gives the same cards to every seat whatever the measured seat does; bot decisions are seeded per (seed, hand, event count, seat), with no shared stream | correct for independent opponents; **defect for self-play (D1)** |
| Seat and position rotation | 600 deals, 6 players: each position exactly 100 times | correct |
| bb/100 normalisation and 95% interval | hand computation (1.96·sd/√n); the paired interval uses per-deal differences | correct; assumes independent deals (approximate: the bots adapt) |
| Rake (post hoc, 5%, cap 3bb, no flop no drop) | new test | **defect (D2)**: the base included the uncalled bet |

### Defects found (both fixed, both tested)

- **D1. Self-play opponents were not paired.**
  - **Cause:** `sim/bot/v4-bench.ts` seeded each version 2 opponent from a module counter (`500 + k mod 8`). The
    counter `k` counted every opponent ever built in the process.
  - **Effect:** two engines on the "same" self-play cell met differently seeded opponents. The same cell, engine and
    seed run twice in one process gave different results (+28.3 then +43.4 on a 12-deal check).
  - **Fix:** seeds now depend on the field slot (`opponentFor(k, slot)`).
  - **Consequence:**
    - The 3.2B self-play paired differences carried unpaired opponent noise, which widened their intervals; they were
      not biased.
    - The baseline numbers are unchanged, because v2 ran first in its process and so drew seeds 500-504, the same as
      the new by-slot seeds (v2 on `b-six-self-100` reproduces −15.4).
    - The control's number moves from −306.2 to −274.7 under correct pairing.
- **D2. The rake was charged on the uncalled bet.**
  - **Cause:** `rakedNet` used `potTotal`, which still includes a final bet that nobody called.
  - **Effect:** the winner of such a pot was over-charged, up to the 3bb cap.
  - **Fix:** the base is the pot minus the uncalled amount.
  - **Consequence:** raked figures only, never the unraked decision numbers.
- **Specification defect: `neg-call-any` was described in 3.2B as "every preflop fold facing a raise becomes a call".**
  - The code converts every fold whose call costs at most 20bb, including unopened pots. There a 1bb "call" is an
    open-limp and 0.5bb is a small-blind completion.
  - In the reproduction, 916 of its 1,345 changed decisions (68%) had no raise before them.
  - The control is kept frozen so 3.2B stays reproducible. `neg-call-raise` is the control 3.2B described.

The bb/100 interval assumes independent deals. Hero and the self-play bots learn opponent profiles during a session,
so deals are weakly dependent. Not corrected; noted under limitations.

## 2. Why indiscriminate calling won against the punisher pool

Reproduced exactly (`b-six-punish-100`, seed 36042, 2,000 deals): v2 +148.4, `neg-call-any` +284.9, difference
**+136.6 ± 94.5**, the 3.2B figure. Decomposition (diagnostics §2):

1. **Most of the gain came from limping, not from calling raises.**
   - 916 of the 1,345 changed deals were open-limps or small-blind completions, at a mean cost of 0.94bb. They gave
     +2,140bb of the +3,050bb.
   - Calls of a value-punisher raise gave only +289bb over 354 deals (+0.8bb each).
   - Calls of a pot-odds-caller raise gave +621bb over 75 deals.
   - **Limping is cheap here because nobody punishes it:**
     - The value-punisher never limps and isolates limpers only with its top 8%, to a min-raise (2bb).
     - Outside the top 8% it folds even when a limp would be cheap.
     - Its 3-bets are 1.8x.
   - So a limp almost always sees a flop for 1bb.
2. **Hero won far more than its equity after the flop: +3,356bb beyond all-in equity on the flop, +2.5bb per hand.**
   - The changed hands reached the flop with only 35.5% equity against the actual hands (all-in expectation −473bb),
     yet won +2,883bb.
   - **Showdowns:** won showdowns averaged +41.9bb, lost showdowns −16.3bb.
   - **Hero won big pots and lost small ones.** Trace d1994: 73o flops two pair and gets 90bb from both 88 and 99.
3. **Why the punisher pays off.** It measures strength as equity against **random hands**. It never asks what the
   bettor's line represents.
   - Its continue bar is `0.3 + 0.6 × price` in that measure. Facing a pot-sized river bet that is any hand above the
     median of random holdings.
   - It reaches the flop only with its top 10-15%, so after the flop nearly everything it holds looks strong against
     random hands.
   - **Measured:**

     | Family | Fold to a postflop bet | Showdown, of flops seen |
     |---|---|---|
     | value-punisher | 23.5% | 63.5% |
     | v2 self-play | 49% | 16.5% |

   - It calls or raises check-raises with one-pair hands (tests below).
   - This is the classic implied-odds exploit. A loose preflop player profits when opponents' postflop continuing
     ranges ignore what the betting represents.
   - **A strategic property of the design, not a coding error:** the code does what its comment says (§3). The
     comment's claim that "it never pays off light itself" is false by construction.
4. **The pot-odds-caller** (one per punisher table) is a calling station that never bluffs. It paid 1,039bb of the
   gain.

Self-play (diagnostics §3, seed 36044, correctly paired): the same control loses **−274.7 ± 131.4**.
- Changed deals reached the flop with 33.3% equity and lost 2.5bb per hand *beyond* it.
- v2 folds about half the time to a postflop bet and rarely pays off at showdown.

So which pool rewards loose entry is decided by postflop play, not by preflop pricing.

## 3. Opponent-policy implementation findings

New file `tests/bot/opponent-policies-32c.test.ts`:
- 10 tests on deterministic fixtures;
- seeded action-distribution checks against the hand's exact river percentile among all holdings.

| Policy | Specification | Result |
|---|---|---|
| value-punisher preflop | opens top 12% (×1.3 late) to 2.5bb; isolates limpers top 8% to 2bb; 3-bets top 4% to 1.8x; flats top 10%; never limps | as specified (open frequency 9-15% early, 12.5-19% late over 2,000 random hands) |
| value-punisher river, checked to | bets 75% pot with strong hands, checks the middle, bluffs the bottom heads-up, about 1 bluff per 2 value bets | as specified (strong >95% bet, middle <5%, bottom >80%; bluff share of bets 20-45%) |
| value-punisher facing a bet | folds weak, continues good, raises the best | as specified; **and** calls a pot-sized river bet with >85% of hands at the 60th-80th percentile, and never folds an overpair to a 4x check-raise (the payoff property of §2) |
| nit | tight preflop; does not pay off with weak or medium hands | as specified |
| pot-odds-caller | station: calls whenever raw equity beats the price; never bluffs | as specified |
| maniac | bets about 72% when checked to, regardless of hand | as specified (60-84% in every strength third) |
| trapper | checks monsters, then raises a bet most of the time | as specified (checks top set every time; raises 45-85%) |

**No opponent was implemented incorrectly.** The defect is in what the opponents were believed to test:
- All the independent opponents judge postflop strength against random hands.
- Only the nit's bars are high enough not to pay off.
- None of them can punish loose preflop *entry*: none raises limpers wide or for value-and-isolation, and none
  tightens its continuing range against a line that represents strength.

## 4. Independent controls and the validity check

Suite `c32` (development seeds 38000 + cell index, 1,000 deals; registered before the run). Engines:
- `v2`;
- `v2-ctx`: frozen; for information only;
- `neg-call-any`: 3.2B, unchanged;
- `neg-call-raise`: **new**: calls any raise up to 20bb, never limps;
- `neg-nit`: the tight control (top ~3%).

| Cell | v2 | v2-ctx − v2 | neg-call-any − v2 | neg-call-raise − v2 | neg-nit − v2 | Valid? |
|---|---|---|---|---|---|---|
| b-six-100-std (independent pool) | +119.9 ± 116.6 | +20.7 ± 43.2 | +194.8 ± 203.4 | +152.1 ± 158.3 | **−106.8 ± 106.0** | no: loose calling not punished |
| b-six-punish-100 | +39.1 ± 82.2 | +6.8 ± 16.5 | **+146.7 ± 131.9 (rewarded)** | +47.5 ± 87.1 | −10.2 ± 63.9 | no: neither direction punished |
| b-six-self-100 (v2 self-play) | +28.0 ± 61.1 | −30.4 ± 30.8 | +45.2 ± 178.6 | −7.0 ± 142.6 | −17.1 ± 67.7 | no: not enough power |

**Passed:**
- The tight control is detectably punished on the independent pool.
- No illegal or thrown decision occurred in any run.
- The harness is reproducible (bit-identical hashes; the 3.2B punisher cell reproduced exactly).

**Failed:**
- **Calling raises with any two cards is not detectably punished on any cell.**
- **On the punisher pool neither direction is detectable.** The tight control is not punished there either: it cannot
  tell bad play from good in either direction.
- **Self-play is too noisy at 1,000 deals.**
  - The controls' intervals are ±140-180bb/100.
  - On seed 38044 the call-anything control came out +45 ± 179. On seed 36044 (2,000 deals) it was −275 ± 131.
  - Self-play does punish loose play on average, but the 3.2B "validity" of self-play rested on a single seed.
  - The quarter-by-quarter split of the 36044 run (−317, −166, −139, −534 bb/100) shows no learning trend, only
    variance.

## 5. Recorded play-money data (2026-11-21 and 2026-11-29)

**Sample:** 134 hands that the tracker marked valid and observed to the end (92 + 42), giving 858 opponent seat-hands.
The tool is read-only (`sim/bot/live-tendencies.ts`) and prints aggregates only.

**Caveats:**
- Play money, the bot's own tables and hours, mixed table sizes and stakes.
- Not a population sample.
- Shrunk estimates use a round-number prior of strength 20, not data.

| Measure | Raw (95% interval) |
|---|---|
| VPIP | 52% (48-55%) |
| PFR | 16% (14-19%) |
| First in: open-raise / open-limp | 23% (18-29%) / 30% (24-36%) |
| Facing one raise: fold / call / 3-bet | 50% / 41% / 9% (6-12%) |
| Flop c-bet by the preflop raiser | 43% (30-57%; n = 49) |
| Aggression flop / turn / river | 21% / 26% / 29% |
| Fold to a postflop bet | 42% (37-47%) |
| Showdown, of seat-hands seeing the flop | 50% (45-55%) |

**First-raise sizes:**
- Medians by position: EP 6.6bb, MP/HJ 8.5bb, CO 9bb, BTN 10bb (only 4 opens).
- Of 54 first-in opens, 22 were 5-12bb, made by 9 distinct opponents. 12 more were 12bb or larger, mostly jams.

**Shown hands** (strength known only for hands that reached showdown, so these are not ranges):
- First raisers of 5-12bb who showed down: 15 hands, median at the top 9% of hands; 12 of the 15 were in the top 25%.
  Examples: AQ ×4, AJo ×2, KQ ×2, QQ. There were also 54o, K6o and T9s.
- First raisers under 5bb: 12 hands, median also at the top 9%.
- Jam-sized first raises (12bb or more): 18 hands, median at the top 30%, 6 of them worse than the median hand.

**Reading:**
- The observed opponents are **loose-passive**: they limp and flat a lot, go to showdown half the time and fold to a
  bet less than half the time.
- That is closer to the simulator's pot-odds-caller than to its value-punisher.
- Shown 5-12bb opens were mostly strong: weak evidence (n = 15, showdown-selected) against the "large opens are just
  loose opens" ('huge') world.
- Nothing here supports fitting an opponent model. The sample is too small and too selected.

## 6. Remaining limitations

1. **No cell can judge a preflop calling change.** Promotion of any preflop candidate must not rely on this evaluator.
2. **Self-play power.**
   - To halve the interval needs about 4x the deals, roughly 4,000-8,000 per engine per cell, at about 4.5 minutes
     per 1,000 deals of self-play.
   - The harness already has a `duplicate` mode (the same deck rotated through every seat) that is not used. It should
     cut variance substantially.
3. **The independent opponents' postflop logic uses equity against random hands.** They reward loose entry through
   implied odds. This is a property of the pools, not something to tune until a candidate wins.
4. **Deals are assumed independent,** though the bots adapt within a session.
5. **One development seed per cell; 1,000 deals in the validity check.** A cell that is truly valid could still fail
   at this power.
6. **The recorded data is small and selected:** 134 complete hands, 15 shown large opens.

## 7. Readiness

| Question | Answer |
|---|---|
| Accounting sound? | **Pass** (two harness defects fixed; engine accounting correct) |
| Controls behave as documented? | **Pass** after the fix: `neg-call-raise` added; `neg-call-any` re-described |
| Evaluator punishes loose preflop calling somewhere, reproducibly? | **Fail** |
| Evaluator punishes over-folding? | Pass on the independent pool only |
| **Ready to compare v2 against `contextual`?** | **FAIL** |

## 8. Proposed Phase 3.2D evaluation design (not started)

1. **Power first, on the existing self-play opponents.**
   - Turn on `duplicate` deals in `runCell`. Measure the variance reduction on a development seed range, then choose
     the deal count by a power calculation: `neg-call-raise` must be detectable at, for example, −50bb/100.
   - Admission: a cell is admitted only if it passes the 3.2C validity rule (both controls punished, no illegal
     decision) on **two** fresh development seed ranges.
2. **One new range-aware punishing opponent, written from a specification fixed in advance.**
   - It measures its postflop strength against the range implied by the bettor's line: preflop opener, caller or
     3-bettor, and the number of streets bet. It does not use random hands.
   - It isolates limpers with a value-and-bluff range at 4-5bb.
   - It is admitted only by the same validity rule, never judged against a candidate. Calibrate it to the measured
     population only where §5 has data.
3. **Only then** re-run the frozen `contextual` candidate against v2 on fresh development seeds. Use the reserved
   held-out seeds 37036-37045 only if it passes.

**The smallest prerequisite** is item 1: show, on fresh development seeds, a self-play cell where both `neg-call-raise`
and `neg-nit` are significantly punished. Without that, no comparison of preflop calling strategies here is credible.

## 9. Files

**New:**
- `sim/bot/evaluator-diag.ts`: mechanism decomposition, family profiles and traces.
- `sim/bot/c32-report.ts`: applies the validity rule.
- `sim/bot/live-tendencies.ts`: recorded-session aggregates.
- `tests/bot/sim-accounting-32c.test.ts` (9 tests).
- `tests/bot/opponent-policies-32c.test.ts` (10 tests).
- `reports/PHASE_3_2C_DIAGNOSTICS.md`.

**Changed:** `sim/bot/v4-bench.ts`:
- D1 (seeding by slot: `opponentFor`);
- D2 (rake base: exported `rakedNet`);
- the `neg-call-raise` control;
- the `c32` suite;
- optional `CellHooks`.

**Tests:** targeted, 88 tests, all pass. The files were:
- the two new files above;
- `v4-bench.test.ts`;
- `engine.test.ts`;
- `preflop-contextual-32b.test.ts`.

`tsc --noEmit` and `typecheck:tools` are clean. The full suite was not re-run: no production or shared `src/` code
changed, and the changed harness is imported only by the tests above. Chromium was not run (the extension is
unchanged).

**Seeds:**
- 36042 and 36044 were re-used on purpose, to reproduce 3.2B.
- 38038, 38042 and 38044 were used once for the validity check.
- Held-out seeds were not touched.
