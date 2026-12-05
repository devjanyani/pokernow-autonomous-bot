# Phase 3.2E: pre-registered self-play evaluator admission

2026-12-05. Branch `autonomous-bot`, from `40bbe0f`. Version 0.9.3.

**Scope:** a statistical admission test only.
- No production strategy, opponent policy, control, threshold, extension or default changed.
- `contextual` and `priceAware` stay off; `contextual` was **not** run.

## 0. Verdict

*(Written after the runs; see §6.)*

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

*(After the runs.)*
