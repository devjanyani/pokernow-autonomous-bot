# Phase 3.2D: statistical power and evaluator admission

2026-12-05. Branch `autonomous-bot`, from `b09f791`. Version 0.9.3.

**Scope:** statistics and harness only.
- No production strategy, opponent policy, extension or default changed.
- `contextual` and `priceAware` stay off.
- `contextual` was **not** run.

## 0. Verdict

**Evaluator validity: FAIL (not admitted). The pre-registered Stage A stopping rule triggered, so Stages B and C were
not run.**

- **Duplicate dealing is correct and unbiased,** but it does **not** reduce the variance of *paired* differences.
  - For the loose control it **increased** the variance per hand-equivalent: ratio 1.61, bootstrap 95% interval
    1.04-2.38.
  - For the tight control the change is inconclusive: 0.65 (0.27-1.49).
- At Stage A size (1,200 hands per engine), neither negative control lost significantly.
- The sizes needed are not impractical in ordinary mode, which is the main finding for the next step (§5).
- **Failing to reject is not evidence that v2 and the controls are equivalent.** The evaluator is unqualified because
  it has not yet shown it can detect them.

## 1. Duplicate-deal correctness

**The existing implementation:** `src/bot/sim/table.ts` `playSession({ duplicate: true })`, cash mode.
- Each deck is played n times.
- Rotation r seats player (i + r) mod n in physical seat i.
- The button is fixed within a deal and advances by one per deal.
- The policies' private randomness is keyed by (deal seed, physical seat, event count).
- `totals.perDeal` holds the mean over rotations.

It was correct but unused by the benchmark: `runCell` never passed `duplicate` and built its own per-hand series.
**Change:** `runCell(..., { duplicate: true })` and `v4-bench --duplicate`.
- `deals` counts decks.
- Each `perDeal` entry is Hero's per-hand mean over the deal's n hands, so bb/100 keeps its meaning and the deal is
  the sampling unit.
- Ordinary runs are byte-identical to before; the existing reproducibility tests pass.

`tests/bot/duplicate-32d.test.ts` (6 tests, all pass):

| Property | Result |
|---|---|
| Identical starting decks | every rotation of a deal gives the same cards to each physical seat and the same board |
| Controlled seat rotation, equal blind and position exposure | each player holds every seat, and plays every position, exactly once per deal |
| Identical opponent seeds and pairing between strategies | two engines get identical cards seat by seat, hand by hand; repeated runs give identical hashes |
| Proper paired differences | `perDeal` equals the mean of the deal's six hand results |
| No future-card or hole-card leakage | the policy view has only its own cards, and the board shows only the cards dealt so far; the hand state carries no hole cards |
| No bias | six identical random policies give the measured player **exactly 0 on every deal**; ordinary mode gives non-zero deals |
| Ordinary runs unchanged | one hand per deal; no duplicate flag |

**Coupling (not a defect; the same as in ordinary mode):**
- Hero and the self-play bots keep profile statistics across hands, and so across the rotations of a deal.
- These are frequencies and shown-hand statistics, not card memory. Nothing in a later rotation is told the deck.

**Harness fix:** `report()` in `v4-bench.ts` threw when a process ran one engine without v2. It ran after the JSON had
been written, so no data was lost. It now returns a note instead.

## 2. Paired-seed verification

- Self-play opponents are seeded by slot (the 3.2C fix).
- Deck and opponent randomness are independent of Hero's engine. The duplicate test checks this hand by hand.
- Reproducibility is checked by repeated-run hash equality, in both modes.

## 3. Variance reduction (Stage A, seed 39044, `b-six-self-100`, equal hands)

1,200 hands per engine in each mode: ordinary 1,200 deals; duplicate 200 decks × 6.

| Mode | Control | v2 bb/100 | Δ per-deal 95% interval | Δ batch-means 95% interval | Per-hand variance (bb²) | Hands for 50bb/100 | ms per hand (control / v2) |
|---|---|---|---|---|---|---|---|
| ordinary | neg-call-raise | +40.8 ± 42.9 | −43.7 ± 110.2 | −43.7 ± 106.3 | 379 | 11,915 | 153 / 77 |
| duplicate | neg-call-raise | +4.1 ± 40.8 | −46.7 ± 139.7 | −46.7 ± 146.9 | 609 | 19,128 | 152 / 76 |
| ordinary | neg-nit | +40.8 ± 42.9 | −34.0 ± 52.0 | −34.0 ± 61.0 | 85 | 2,656 | 62 / 77 |
| duplicate | neg-nit | +4.1 ± 40.8 | −26.8 ± 42.1 | −26.8 ± 42.1 | 55 | 1,736 | 62 / 76 |

| Control | Variance ratio duplicate / ordinary | Bootstrap 95% (2,000 resamples of deals) |
|---|---|---|
| neg-call-raise | **1.61** | 1.04-2.38 |
| neg-nit | 0.65 | 0.27-1.49 |

- **Cost:** identical per hand in both modes (152 vs 153 ms, 62 vs 62 ms, under four concurrent processes).
- **Reproducibility:** hashes were stable in the tests.
- **Bias:** none detected.
  - The deterministic zero-result test passes.
  - The two modes' estimates agree within noise: v2 +4.1 vs +40.8 bb/100 (difference about 1.2 standard errors);
    control differences −46.7 vs −43.7 and −26.8 vs −34.0.

**Why duplicate does not help here:**
- Its classic benefit is cancelling card luck, and the paired design already cancels it: both engines get the same
  cards in the same seat.
- What is left is the *difference* the strategies make on a deck, and that is positively correlated across a deck's
  six rotations. The same cooler board, or the same trash hand being called in a different seat, recurs.
- Averaging six correlated hands shrinks variance by less than six independent hands would. For the loose control the
  implied within-deal correlation is about 0.12 (1 + 5ρ ≈ 1.61).
- **The tails:** in ordinary mode 1% of hands carry 30% (loose control) and 87% (tight control) of the sum of squared
  differences, so every variance figure here is itself uncertain.

**Pre-registered rule:**
- Duplicate is used only if its variance ratio is ≤ 0.8 for both controls; otherwise the reduction is "negligible" and
  work stops after Stage A.
- **Result: rule triggered (1.61 for the loose control).** Stages B (seed 40044) and C (seed 39544) were not run.
  Both seeds remain unused.

## 4. Negative controls (Stage A only; 1,200 hands; batch means, K = 20)

- **Loose (`neg-call-raise`):** −43.7 ± 106.3 (ordinary) and −46.7 ± 146.9 (duplicate). The point estimates are
  negative but not significant.
- **Tight (`neg-nit`):** −34.0 ± 61.0 and −26.8 ± 42.1. Negative, not significant.
- **v2 illegal or thrown decisions:** 0. Controls: 0.

Stage A was never sized to pass. It measures variance. No independent range was run.

## 5. Statistical power

Hands needed per engine to detect a difference (two-sided 5%, power 80%):
`n = σ² · ((1.960 + 0.842) / Δ)²`, with σ² the per-hand variance of the paired difference.

| Control | σ² (ordinary, bb²) | Δ = 50bb/100 | Δ = the Stage A point estimate |
|---|---|---|---|
| neg-call-raise | 379 | **11,915** | 14,690 (at 45bb/100) |
| neg-nit | 85 | **2,656** | 7,413 (at 30bb/100) |

- **Budget:** ordinary mode at about 12,000-15,000 hands per engine fits under the pre-registered cap of 18,000.
- **Wall time:** the slowest engine (the loose control, about 150 ms per hand) takes about 30-40 minutes per range with
  three processes. So about 1-1.5 hours for two independent ranges: **practical**.
- **Caveat:** heavy tails make σ² uncertain by tens of percent. A pre-registered size should use the upper bootstrap
  value, about 1.5×.
- A future `contextual − v2` comparison needs the same order of size for a 50bb/100 effect, more for smaller effects.
  The candidate changes far fewer decisions than the controls, so its σ² is likely smaller; this must be measured,
  not assumed.

## 6. Evaluator validity

**FAIL: not admitted.** Admission needs both controls significantly punished on two independent development ranges.
- Neither was punished at Stage A size.
- Under the pre-registered rule, the larger runs were not executed in this phase.

## 7. Methodological limitations

1. **Variance estimates rest on 1,200 hands per engine** with heavy-tailed differences. The ratio for the tight
   control is inconclusive.
2. **Batch means with 20 batches** handle slow within-session drift, not dependence longer than a batch (60 hands
   here).
3. **Self-play opponents are v2.** A candidate that shares v2's postflop play is judged by opponents with the same
   blind spots. Admission would certify detection of gross preflop errors, not fine ones.
4. **Untried variance reduction:** control variates, such as an all-in or "luck-adjusted" net that removes showdown
   variance after an all-in. It is standard but needs its own correctness tests.
5. **Single cell** (six-handed, 100bb). Nine-handed and other stack depths are untested.

## 8. Next step: candidate evaluation or opponent development?

**Neither yet.** The smallest next step needs no new opponent and no new code: an **ordinary-mode admission run of the
existing self-play cell**.
- Use the same rule (batch means, both controls).
- Pre-register about 18,000 hands per engine on two fresh development ranges. That covers the estimated sizes with a
  margin for the variance uncertainty.
- Expected cost: about 1-1.5 hours of compute.

**Then:**
- **If it passes on both ranges:** self-play is admitted for *gross* preflop errors. A `contextual − v2` comparison can
  be pre-registered on fresh development seeds, sized from its own measured σ² (estimate it on one range first).
  Only after that, the held-out seeds 37036-37045.
- **If it fails** (the controls really cost less than about 30-45 bb/100 against self-play): Phase 3.2E needs an
  opponent that punishes loose entry.

The smallest independently testable opponent task is **a range-aware postflop continue rule for one opponent family**:
- Facing a bet, continue only if equity against the bettor's line-implied range clears the price. The range comes
  from preflop role plus the number of streets bet, and uses no hidden cards.
- Test it by deterministic fixtures: an overpair folds to a three-street line; a station-like caller does not.
- Admit it only by the same two-control validity rule.
- No fitting to the play-money sample.

## 9. Remaining engineering tasks

- The ordinary-mode admission run (above), pre-registered before it runs.
- Optional: a luck-adjusted (all-in equity) control variate for the paired difference, with deterministic tests,
  measured against the same Stage A data before any use.
- Optional: per-engine σ² estimation for `contextual` on one development range, to size its comparison.

## 10. Files and tests

**Changed:** `sim/bot/v4-bench.ts`:
- `runCell` gains a `CellOptions { duplicate }` parameter;
- the `--duplicate` flag;
- a `ms` wall-time field;
- the `d32` suite;
- `report()` no longer throws when a run has no v2.

**New:**
- `sim/bot/d32-report.ts`: batch means, required sample size, the validity rule.
- `tests/bot/duplicate-32d.test.ts` (6 tests).

**Tests:** targeted, all pass.
- `duplicate-32d` (6);
- `v4-bench` (4) and `sim-accounting-32c` (9): these show ordinary runs and the 3.2C fixes unchanged;
- `opponent-policies-32c` (10).

`tsc --noEmit` and `typecheck:tools` are clean. The full suite was not run: no `src/` or production code changed. Chromium
was not run.

**Seeds:**
- 39044 used (Stage A, both modes).
- 40044 and 39544 registered but **not run** (the stopping rule).
- Held-out seeds 37036-37045 untouched.
