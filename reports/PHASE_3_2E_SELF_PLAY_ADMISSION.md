# Phase 3.2E: pre-registered self-play evaluator admission

2026-12-05. Branch `autonomous-bot`, from `40bbe0f`. Version 0.9.3.

**Scope:** a statistical admission test only.
- No production strategy, opponent policy, control, threshold, extension or default changed.
- `contextual` and `priceAware` stay off; `contextual` was **not** run.

## 0. Verdict

**Admission: FAIL. Self-play is not admitted.** Range 40044 passed; range 39544 failed on the tight control.

- **Loose control (`neg-call-raise`):** decisively worse than v2 on both ranges.
  - 40044: −104.9 ± 27.9 bb/100.
  - 39544: −83.1 ± 43.3.
  - The finding replicated.
- **Tight control (`neg-nit`):** barely detected on one range, not on the other.
  - 40044: −17.3 ± 16.8, upper bound −0.5. Punished, at the margin.
  - 39544: −5.1 ± 14.0, upper bound +8.8. **Not punished.**
  - The finding did not replicate.
- **Every mechanical check passed on both ranges:**
  - no illegal decisions;
  - chip conservation;
  - identical deals across engines;
  - no contamination;
  - complete runs;
  - bit-identical reproduction of the first 1,000 deals.
- **The reason is effect size, not a defect.** Against v2 self-play the tight control's true loss appears to be about
  10bb/100, not the roughly 34bb/100 that Stage A's noisy 1,200 hands suggested. The design targeted 50bb/100.
  - Not finding it on 39544 is **not** evidence that `neg-nit` is as good as v2.
  - It means this environment, at this size, cannot reliably detect over-tight preflop play.

All numbers were written into this report only after the pre-registration (sections 1-2, commit `08ce1b1`) was
committed and pushed.

## 1. Frozen experiment configuration

Sections 1 and 2 were written and committed before any registered seed was run. The pre-registration is in
`reports/V4_PREREGISTERED_SEEDS.md` ("Phase 3.2E").

| Item | Frozen value |
|---|---|
| Code | commit `40bbe0f` (`src/bot` tree `6b5e83af`, `sim/bot/v4-bench.ts` blob `8f1fde0a`) plus the passive runner `sim/bot/e32-admission.ts` |
| Baseline | `v2`, the production engine, 150 postflop samples |
| Loose control | `neg-call-raise`: v2, except a preflop fold facing a raise becomes a call when the call costs at most 20bb |
| Tight control | `neg-nit`: TT+ and AK only (about 3.5% of hands), raised; everything else folded; v2 after the flop |
| Opponents | five `bot-v2` (version 2, 150 samples), seeded by slot (`500 + slot`); identical for every Hero engine |
| Cell | `b-six-self-100`: six-handed, 100bb, standard sizes, cash, no straddle |
| Mode | ordinary paired deals (not duplicate); Hero in the same physical seat; the same deck sequence for every engine |
| Seed ranges | 40044 and 39544 (registered in 3.2D, never run; confirmed unused in the 3.2D report and the registry) |
| Size | 18,000 deals (= hands) per engine per range, fixed |
| Unit | the deal; the paired difference control − v2 per deal |
| Interval | batch means: 20 contiguous batches of 900 deals; mean ± 2.093 · sd(batch means)/√20 |
| Admission | per range: both controls' upper bounds < 0, plus checks 3-8 below; **admitted only if both ranges pass** |
| Not pooled | the two ranges are judged separately |

**Mandatory checks per range** (checks 1 and 2 are the two upper bounds):
3. No illegal or thrown decision by any engine.
4. Accounting: every hand's seat nets sum to zero.
5. Pairing: identical per-hand fingerprints (cards dealt to each seat, button, Hero seat) across the three engines.
6. No contamination: v2 changes no decision; the loose control changes at least one; the tight control's VPIP is at
   most 6%.
7. Completeness: exactly 18,000 deals per run.
8. Reproducibility: re-running the first 1,000 deals of every engine gives bit-identical per-deal results and
   fingerprints.

**Stopping rules:**
- The sample is not extended.
- A failed check is reported as is, without altering the experiment.
- An upper bound ≥ 0 means "admission not established", never equivalence.

## 2. Power calculation

**Source:** the Phase 3.2D Stage A ordinary-mode data (seed 39044, 1,200 paired deals per engine). These seeds are
spent and are not reused for the test.

**Power target:** 80% per control per range for a true loss of 50bb/100. The test is the pre-registered one:
- the batch-means upper bound must be below 0, so it is a one-sided 2.5% test with t(19);
- power = P(noncentral t(19, Δ/SE) > 2.093), with SE = √(σ²_LR / n), by Monte Carlo (20,000 draws).

**Dependence:**
- σ² is estimated three ways:
  - the iid variance;
  - a moving-block bootstrap with 60-deal blocks, giving a 95% range;
  - the long-run batch-means variance, which includes any correlation between nearby hands from opponent and Hero
    profile adaptation.
- The design uses the **largest** of these as a worst case.
- At 18,000 hands each batch has 900 deals, so dependence up to several hundred hands is absorbed by the interval.

`npx tsx sim/bot/e32-admission.ts power <3.2D Stage A ordinary files>`:

| Control | Mean Δ (Stage A) | σ² iid (bb²/hand) | σ² block-bootstrap 95% | σ² long-run | Autocorrelation lag 1 / 2 / 5 | Hands for 50bb/100 (iid, z) | Smallest loss detected with 80% power at 18,000 (iid σ² / worst σ²) | Power at 18,000, 50bb/100 (iid / worst) | Power at 18,000, Stage A Δ (iid / worst) |
|---|---|---|---|---|---|---|---|---|---|
| neg-call-raise | −43.7 | 379 | 318-463 | 310 | −0.009 / 0.000 / −0.016 | 11,915 | 42.9 / 47.4 | 89% / 84% | 81% / 73% |
| neg-nit | −34.0 | 85 | 44-128 | 102 | 0.013 / −0.007 / 0.016 | 2,656 | 20.2 / 24.9 | 100% / 100% | 100% / 97% |

**Reading:**
- Lag correlations are negligible, and the long-run variance is not larger than the iid one for the loose control.
  At Stage A size there is no sign of strong dependence. The batch-means interval protects against it anyway.
- 18,000 hands meets the 80% target for both controls at 50bb/100, including the worst-case variance.
- **Joint power is lower than per-control power.** Admission needs four separate significant results (two controls
  × two ranges). If the true losses equal the Stage A point estimates, the chance of admission is about
  0.81² × 1² ≈ 66% (about 53% at the worst-case variance). At a true 50bb/100 it is about 79% (71%).
- So a failure is quite possible even if the controls really are worse.
- The variance estimate rests on 1,200 hands with heavy tails: 1% of hands carry 30% of the loose control's sum of
  squares. The worst-case column is the guard.

## 3. Results by seed range

18,000 ordinary paired deals per engine per range, cell `b-six-self-100`. Commands:
- `npx tsx sim/bot/e32-admission.ts run --engine E --seed S --deals 18000`, through a four-slot `xargs -P 4` queue;
- then `... report ... --prefix <1,000-deal re-runs>`.

Compact aggregates: [PHASE_3_2E_AGGREGATES.json](PHASE_3_2E_AGGREGATES.json). It holds per-engine results, the 20
batch means, hashes and checks. The per-deal series stayed in scratch.

| Range | Engine | bb/100 (iid 95%) | VPIP | Preflop decisions changed from v2 | Illegal | Accounting errors | Run hash | Deal fingerprint hash | Wall time |
|---|---|---|---|---|---|---|---|---|---|
| 40044 | v2 | +13.5 ± 15.4 | 24.0% | 0 | 0 | 0 | `1473338c4aae2fcd` | `3b452bcfba40f163` | 37 min |
| 40044 | neg-call-raise | −91.4 ± 32.9 | 58.5% | 7,235 | 0 | 0 | `4df022cac6a48ed2` | `3b452bcfba40f163` | 63 min |
| 40044 | neg-nit | −3.8 ± 8.9 | 3.3% | (scripted) | 0 | 0 | `5393de5f998d89dd` | `3b452bcfba40f163` | 20 min |
| 39544 | v2 | +1.3 ± 14.7 | 23.8% | 0 | 0 | 0 | `9c3edc451edd57e8` | `b9d8dc2b1d2a8032` | 37 min |
| 39544 | neg-call-raise | −81.8 ± 33.1 | 58.9% | 7,349 | 0 | 0 | `389d2e358c23f482` | `b9d8dc2b1d2a8032` | 63 min |
| 39544 | neg-nit | −3.9 ± 8.1 | 3.3% | (scripted) | 0 | 0 | `f2dca849892ffc43` | `b9d8dc2b1d2a8032` | 20 min |

- v2 against five copies of itself is close to zero (+13.5 ± 15.4, +1.3 ± 14.7), as a symmetric self-play table
  should be.
- Wall times are under four concurrent processes: about 210 ms per hand for the loose control, 123 for v2 and 68 for
  the tight control.

## 4. Paired differences and uncertainty

Δ = control − v2 per deal; the decision interval is batch means (K = 20, 900 deals per batch).

| Range | Control | Δ bb/100 (batch means 95%) | Upper bound | iid 95% half-width (reference only) | σ² iid / long-run (bb² per hand) | Deals with a different result | 1% of deals' share of Σ Δ² | First half / second half |
|---|---|---|---|---|---|---|---|---|
| 40044 | neg-call-raise | **−104.9 ± 27.9** | −77.0 | ± 31.4 | 462 / 320 | 7,658 | 28% | −106.5 / −103.2 |
| 40044 | neg-nit | **−17.3 ± 16.8** | −0.5 | ± 15.4 | 111 / 116 | 3,937 | 84% | −23.0 / −11.5 |
| 39544 | neg-call-raise | **−83.1 ± 43.3** | −39.8 | ± 31.5 | 466 / 770 | 7,736 | 27% | −56.3 / −109.8 |
| 39544 | neg-nit | **−5.1 ± 14.0** | +8.8 | ± 15.2 | 108 / 80 | 3,917 | 85% | +5.9 / −16.2 |

Batch means (bb/100):
- `neg-nit − v2`, 40044: −31 5 −76 53 −15 −40 −94 −16 −8 −9 1 0 −33 −49 −12 10 −8 −58 −17 50.
- `neg-nit − v2`, 39544: 20 20 −22 −33 37 −17 −23 12 14 51 −10 −17 7 −18 −48 −4 13 −7 −82 3.

**Reading:**
- **Loose control:** the loss is large and stable; every batch but three is negative on both ranges.
  - On 39544 the long-run variance (770) is well above the iid one (466), and the second half lost more than the
    first.
  - That is consistent with slow drift: the opponents' profiles of Hero building up over the session.
  - The batch-means interval widened accordingly (± 43.3 against ± 31.5 iid), as designed. It still excludes zero
    by a wide margin.
- **Tight control:** its difference is dominated by a few big pots. 1% of deals carry 84-85% of the sum of squares:
  premium hands winning or losing stacks against a v2 opponent.
  - The routine cost of folding about 97% of hands is small against this field.
  - The two ranges agree with each other: the estimates differ by 1.2 standard errors.
- **Descriptive only, not used for admission** (pooling is not allowed to decide): the precision-weighted mean of the
  two tight-control estimates is about −10bb/100 (SE ≈ 5).
  - At that size and σ² ≈ 116, detecting it with 80% power under the same rule needs about **100,000 hands per engine
    per range**: 45,000 at 15bb/100, 25,000 at 20.
  - The pre-registered 18,000 hands had about 25-30% power for a 10bb/100 loss.

## 5. Control validity results

| Check | 40044 | 39544 |
|---|---|---|
| 1. `neg-call-raise − v2` upper bound < 0 | yes (−77.0) | yes (−39.8) |
| 2. `neg-nit − v2` upper bound < 0 | yes (−0.5) | **no (+8.8)** |
| 3. No illegal or thrown decisions (all engines) | yes | yes |
| 4. Accounting (every hand's nets sum to 0) | yes (0 errors in 54,000 hands) | yes (0 in 54,000) |
| 5. Paired deals (identical fingerprints across engines) | yes | yes |
| 6. No contamination (v2 changes 0; loose control changes > 0; tight VPIP ≤ 6%) | yes (0; 7,235; 3.3%) | yes (0; 7,349; 3.3%) |
| 7. Complete (18,000 deals each) | yes | yes |
| 8. Reproducible first 1,000 deals | yes | yes |
| **Range verdict** | **PASS** | **FAIL** |

## 6. Admission

**FAIL. Admission was not established.** Both ranges were required to pass separately, and 39544 did not.

- This is not a decisive failure in the sense of the stopping rules:
  - no mechanical check failed;
  - no control was significantly *better* than v2.
- The evidence on over-tightness is inconclusive at the fixed budget.
- The sample was not extended, and no other seed, cell or mode was run.

## 7. Reproducibility

- **Prefix re-runs:** for every engine and range, the first 1,000 deals were re-run as separate processes. Their per-deal
  results and per-hand deal fingerprints were bit-identical to the first 1,000 deals of the full runs (check 8).
- **Pairing:** the three engines on each range share one deal-fingerprint hash. Every hand dealt the same cards to the
  same seats, with the same button and Hero seat.
- **Recorded:** run and fingerprint hashes are in §3 and in the aggregates file. Re-running the commands above at
  commit `08ce1b1` reproduces them.
- **Tests (all pass):**
  - `tests/bot/e32-admission.test.ts` (5): the admission rule and the power arithmetic;
  - the existing `duplicate-32d` (6), `v4-bench` (4), `sim-accounting-32c` (9) and `opponent-policies-32c` (10).

## 8. Remaining limitations

1. **The tight control's true effect is small against this field,** perhaps 5-20bb/100. Any fixed design powered for
   50bb/100 will fail it often. The pre-registered target was set before that was known.
2. **Heavy tails:** the tight control's differences are carried by about 1% of hands. Variance estimates and t-based
   intervals are approximate at these sizes.
3. **Drift within a session:** the loose control on 39544 shows possible profile drift. Batch means absorb it, but
   very long sessions blend early and late opponent behaviour.
4. **Self-play opponents are v2.** They share v2's postflop play and its blind spots. They punish gross looseness
   heavily; they barely exploit over-folding, because they do not adjust their stealing to a player who folds 97%.
5. **One cell** (six-handed, 100bb). Admission on this cell would not generalise to other depths or table sizes.
6. **Four significant results are needed,** so joint power at the design point was about 66-79% even if every effect
   were real.

## 9. Recommendation for Phase 3.2F

**`contextual` cannot be evaluated by this evaluator yet.** Self-play reliably detects gross loose preflop errors,
replicated on two ranges. It has not shown it detects over-tight play. `contextual` narrows its continuing ranges against larger raises, so over-folding is one of the errors it could make. That
direction matters.

The two smallest next steps, for the user to choose (neither started):

1. **No new code: a tight-control confirmation at a realistic size.**
   - Pre-register `neg-nit` against `v2` (and `neg-call-raise`, to keep the rule unchanged) on two fresh ranges.
   - Size about 45,000-100,000 hands per engine per range, set from this phase's σ² and a stated minimum effect,
     with a futility statement.
   - About 3-6 hours of compute per range under four workers.
   - This would establish whether self-play detects over-tightness at all. It cannot make the tight control's effect
     larger.
2. **Opponent work: a v2 variant that adjusts its steal and 3-bet frequency to a player's observed fold rate.**
   - One family, tested by deterministic fixtures: it opens wider when the players behind fold more than X%, and is
     unchanged otherwise.
   - Admitted by the same two-control rule.
   - It targets the actual gap (over-folding goes unpunished), and should also make the tight control's loss large
     enough to detect at 18,000 hands.

**Recommendation:** option 2 if self-play is to become the candidate evaluator. Option 1 only measures how small the
gap is.

Until one of them passes:
- `contextual` stays off and unevaluated;
- held-out seeds 37036-37045 stay untouched.
