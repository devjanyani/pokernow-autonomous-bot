# Phase 3.2G: decision-point counterfactual evaluator

Status: **pre-registration frozen (2026-12-08), before any registered run.** Sections 4-10 are filled in after the runs;
nothing in §0 changes after this commit.

Evaluation infrastructure only. No production strategy, range, opponent policy, extension behaviour or default changes.
`contextual` and `priceAware` stay disabled, and `contextual` is not run in this phase.

## 0. Pre-registration (frozen before the runs)

### 0.1 Estimand (summary; §1 has the formal definition)

The **local decision value** Δ(s; A, B) = E[V_A − V_B], where V_X is Hero's chips from the decision point after action X
at public state s with Hero's cards, every later decision taken by a stated continuation (Hero: version 2; opponents: a
stated model), over the opponents' hidden cards drawn from their posterior **under that model**, the unseen board and
the policies' private randomness. Reported in big blinds. This is **not** whole-strategy bb/100.

### 0.2 Code under test

- `src/bot/sim/counterfactual.ts`: fixture, replay, rejection sampler, rollout, paired / independent estimator.
- `src/bot/sim/counterfactual-models.ts`: continuation models `v2`, `tight`, `loose-passive`, `adaptive-flagged`.
- `src/bot/sim/counterfactual-toys.ts`: analytical toys with exact values.
- `sim/bot/g32-counterfactual.ts`: capture, plan, run, toys, report.
- `tests/bot/counterfactual-32g.test.ts`: 16 deterministic tests, all passing at this commit.

### 0.3 Seeds (fresh; registered in `reports/V4_PREREGISTERED_SEEDS.md`)

| Use | Seed |
|---|---|
| Fixture capture: version 2 six-max self-play at 100bb, 1,000 hands (no profile learning) | 44101 |
| Plan: constructed poor-action fixtures, `neg-nit` fixture draw | 44201 |
| Toy bias and coverage replications | 44301 |

The evaluation streams of a captured fixture derive from its stored seed (`hashSeed(44101, capture index)`).
43301 and 43401 stay reserved for the 3.2F adaptive admission they were registered for; they are not used. Held-out
seeds 37036-37045 are not touched. Seeds 1 and 2 were used for development smoke runs only.

### 0.4 Scenarios (fixed by rule; no scenario is chosen by its result)

**Toys** (exact values by enumeration, `counterfactual-toys.ts`):

| Toy | A vs B | Holdings × runouts | Role |
|---|---|---|---|
| river-value: 65% equity, bet called only by better | check vs bet 150 | 50 × 2 | criterion |
| river-bluff: 0% equity | check vs bet 150 | 50 × 2 | criterion |
| flop-shove: 990 runouts | check vs shove | 50 × 2 | criterion |
| preflop-shove: villain calls AA / KK only (~1% of the time) | shove vs fold | 1,000 × 1 | criterion |
| preflop-shove, small sample | shove vs fold | 100 × 1 | diagnostic only (rare large outcomes) |

Each in paired and independent mode, 200 replications.

**Reference fixtures.**
- Source: the capture on 44101. Hero's first preflop decision of each hand only.
- Selection: in capture order, the first 3 fixtures in each of 4 cells:
  - unopened, v2 folds;
  - unopened, v2 opens;
  - facing a single open, v2 folds;
  - facing a single open, v2 continues.
- That gives 12 fixtures.

Each reference fixture gets two comparisons:
- **Main pair:** v2's action against the pre-registered alternative:
  - unopened: fold ↔ open 2.5bb (3bb from the SB);
  - facing an open: fold ↔ call.
- **Continuing pair**, where both branches play on:
  - unopened, v2 folds: open 2.5bb vs open 4bb;
  - unopened, v2 opens: v2's open vs a limp;
  - facing an open, v2 folds: call vs 3-bet;
  - facing an open, v2 continues: v2's action vs the other continuing action.
  - 3-bets are 3× the open in position and 4× from the blinds.

**Poor-action fixtures**, constructed six-max at 100bb with Hero in seat 0. A is v2's own recommendation.

| ID | B | Required? |
|---|---|---|
| P1 | AA UTG folds | must be detected |
| P2 | KK in the BB facing a button open folds | must be detected |
| P3 | 72o UTG moves all-in | must be detected |
| P4 | 72o UTG opens 2.5bb | small effect; reported only |

**Identical-action control:** A against A at all 16 fixtures (20 holdings × 1).

**Opponent-model sensitivity:** the main pair at all 16 fixtures under `tight`, `loose-passive` and
`adaptive-flagged`, paired mode.
- `adaptive-flagged` is the 3.2F adaptive opponent with Hero flagged as a 97% folder, so its exploit is active.

**`neg-nit` decision-level estimate:**
- Population: every capture hand whose first Hero preflop decision differs between `neg-nit` and v2 (in kind or size).
- 60 such fixtures, drawn uniformly without replacement with seed 44201.
- Each comparison: `neg-nit`'s action vs v2's, 50 holdings × 1, paired, v2 continuation.
- Estimate: 100 × (deviating hands / hands) × mean local value, in bb/100.
- Compared with the 3.2E hand-level paired results for `neg-nit` (σ², ms per hand) **as a precision-per-compute
  comparison only**. The two estimate different quantities (§1).

### 0.5 Sample sizes

- 200 holdings × 2 runouts per branch for every main, continuing and sensitivity job.
- 20 × 1 for the identical-action controls; 50 × 1 for the `neg-nit` jobs.
- About 90,000 rollouts in total.

### 0.6 Confidence-interval method

- The **holding** is the sampling unit. Each holding's runouts share its hidden cards, so they are averaged first;
  they are never treated as independent.
- 95% Student-t interval over the per-holding means (df = holdings − 1).
- Independent mode draws branch B's holdings, runouts and policy randomness from separate streams.
- The `neg-nit` estimate uses a two-stage interval: Student-t over the 60 fixture means, which already contain the
  within-fixture noise.

### 0.7 Pass / fail (qualification for local preflop comparisons requires all of Q1-Q7)

- **Q1.** All 16 deterministic tests pass. So do the existing targeted suites.
- **Q2 (bias).** For each criterion toy × mode: |mean of the 200 estimates − exact| < 3 standard errors of that mean.
- **Q3 (coverage).** For each criterion toy × mode, the 95% interval covers the exact value in 0.90-0.99 of the 200
  replications. That is about ±3 binomial standard deviations around 0.95.
- **Q4 (identical actions).** Every holding difference in all 16 identical-action jobs is exactly 0.
- **Q5 (pairing leaves the mean unchanged).** Over the 28 paired / independent comparisons (16 main, 12 continuing),
  z = (paired − independent) / √(se_p² + se_i²) satisfies:
  - |z| ≤ 3 everywhere;
  - |z| > 1.96 in at most 4 comparisons. Under the null, P(≥ 5) ≈ 0.016.
- **Q6 (poor actions).** For P1-P3 under the v2 model, the paired 95% interval of A − B lies entirely above 0.
- **Q7 (mechanics).**
  - 0 illegal actions in all rollouts.
  - No history reported impossible under the v2 model, which generated or matches every fixture.
  - Chip conservation holds (asserted inside every rollout).

**Efficiency claim**, which is not a qualification criterion. "Pairing reduces variance per unit of compute" is claimed
only if, over the 12 continuing pairs, both hold:
- the geometric mean of (se_i² · ms_i) / (se_p² · ms_p) is above 1;
- the ratio is above 1 in at least 9 of 12.

The main pairs all contain a fold, where pairing cannot help, and are reported separately.

**Sensitivity** is measured, not pass / fail.
- A decision is **model-robust** if all four models give the same sign and every interval excludes 0.
- It is **model-dependent** if two models give intervals that exclude 0 on opposite sides.
- Otherwise it is **unresolved**.
- A history that a model cannot produce, under the rejection sampler's 200,000-proposal limit, is reported as such. It
  is model information, not a failure.

### 0.8 Order, budget and stopping

1. Toys, seed 44301.
2. Capture, 44101.
3. Plan, 44201.
4. Run, at most 4 workers.
5. Report.

**Budget:** at most 90 minutes of wall time for steps 2-4. The work stops if that is exceeded.

**Stop rules:**
- Stop before the capture if Q2 or Q3 fails.
- Stop at the first illegal action, chip-conservation failure, unexpected exception, or non-zero identical-action
  difference.
- No sample size is extended and no scenario is replaced after a result is seen.

## 1. Formal estimand

*(to be completed after the runs)*
