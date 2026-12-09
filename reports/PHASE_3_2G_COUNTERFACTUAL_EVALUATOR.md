# Phase 3.2G: decision-point counterfactual evaluator

Status: **complete (2026-12-08).**
- The pre-registration (§0) was committed and pushed as `3b5d5ac` before any registered run, and is unchanged since.
- **Verdict:** the evaluator is mechanically correct and reproduces exact values.
- **But it is NOT qualified for local preflop comparisons** under the frozen rule: criterion Q6 failed (§9).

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

**A. Local decision value (what this evaluator estimates).** At a decision with public state s (betting history,
board so far, positions, stacks, pot, legal actions) and Hero's cards h:

  Δ(s, h; A, B | π, M) = E[ V_A − V_B | s, h ],  with  V_X = (Hero's final stack − Hero's stack behind at the decision) − Hero's rake share

- Hero takes X, and every later decision follows the stated continuation: π (version 2, seed 7, 150 samples) for Hero and
  model M for each opponent.
- The expectation is over three things:
  - the opponents' hidden cards, from the posterior P(cards | public history, M);
  - the unseen board;
  - the policies' private randomness.
- Money already in the pot is sunk: a fold scores exactly 0.
- Δ depends on M. Under a different opponent model the posterior and the continuation both change, so Δ is a different
  number.

**B. Full-policy performance (what it does NOT estimate).** The bb/100 of deploying a whole strategy. That includes:
- which states the strategy reaches and how often;
- its own later decisions, rather than version 2's;
- the opponents' adaptation across hands;
- pot sizes and action frequencies over a session.

Summing local values over the decisions where two strategies differ approximates B only to first order:
- it ignores interactions between decisions and every state the alternative would reach but version 2 would not;
- it continues with version 2 after the deviation, not with the alternative strategy.

**No local value in this report is a statement of whole-strategy profitability.**

## 2. Replay architecture

**`DecisionFixture`** (`src/bot/sim/counterfactual.ts`):
- table config (seats, player ids, starting stacks, button, blinds, ante);
- every voluntary action before the decision (the engine re-posts blinds and antes);
- the board so far, Hero's seat and cards, the opponent-model state, a seed, and the source engine's recommendation.
- It deliberately has **no deck, no other hole cards and no future board**.
- `checkFixture` rejects any other field, invalid or duplicate known cards, and a history that does not reach Hero's
  turn with exactly that board.

**`replayFixture`** rebuilds the state through the unchanged rules engine.

**`sampleHolding`**, an exact rejection sampler:
1. Deal every unseen hand uniformly from the cards Hero cannot see.
2. Replay the history. At each opponent action, ask model M what that opponent does with those cards, using fresh
   randomness and a fresh hand id (version 2's private randomness hashes the hand id).
3. Accept only if every action kind matches the record; reject at the first mismatch.

An accepted holding is an exact draw from the joint posterior under M, card removal included. The likelihood is
coarsened to the action *kind*: recorded bet sizes are replayed, not re-predicted. A history M cannot produce within
200,000 proposals raises `HistoryImpossibleError` and is reported as model information.

**`rollout`** plays one branch to the end through the engine:
- Each policy sees only the public `HandState`, its own two cards, the legal actions and its own randomness.
- The board is dealt card by card when the engine asks.
- Chips are conserved (asserted in every rollout). Illegal policy outputs are counted and replaced by check or fold;
  there were none.
- Rake is optional and follows the bench rule: no flop no drop, uncalled bets unraked, charged to winners in
  proportion to their winnings.

**`evaluateDecision`** draws N holdings and R runouts and policy seeds per holding:
- **Paired mode:** both branches share the holding, the runout and the policy seed (common random numbers).
- **Independent mode:** branch B draws all three from separate streams.
- Opponents re-decide in each branch from the changed state; no future action is copied across branches.
- The **holding is the unit of inference**: its R rollouts are averaged first.
- Output: a Student-t 95% interval over holdings, the single-rollout variance, the implied effective sample size
  (single-rollout variance / se²), the mean rejection attempts and the CPU time.

**Continuation models** (`counterfactual-models.ts`):
- `v2`: version 2 opponents, seeds 500-504, 150 samples.
- `tight`: the independent `nit`.
- `loose-passive`: the archetype.
- `adaptive-flagged`: the 3.2F adaptive opponent with Hero flagged as a 97% folder.
- All are existing policies, unchanged. Hero's continuation is always version 2.

**Fixtures for the experiments** (`sim/bot/g32-counterfactual.ts`):
- Captured from version 2 six-max self-play, seed 44101, 1,000 hands, 1,046 preflop decisions (986 first decisions).
- No profile learning, so the model state is the same in every hand and is fully captured.
- Constructed fixtures cover the poor actions.

## 3. Test fixtures

`tests/bot/counterfactual-32g.test.ts`, 16 tests:

| Requirement | Test |
|---|---|
| Fold EV = 0 from the decision; investments sunk | Hero faces a 3-bet with 250 invested: fold scores 0 (whole-hand net −250), version 2 continuation |
| Incremental call counted once | Heads-up, call 200 more facing a raise to 300: win +400, loss −200, tie +100, exactly |
| Pot conservation | nets sum to 0 in every accounting test and in version 2 multiway rollouts |
| Side pots, all-ins | Three-handed: a 500 short stack wins the main pot (+1,000), Hero the side pot (+1,000 from the decision) |
| Rake | 5% / 3bb cap: river showdown 200 → 190; fold still 0; preflop-only pot unraked |
| Legal raises | under-minimum, wrong kind (bet vs raise), over-stack rejected; minimum and all-in raises accepted |
| Multiway continuation | six-max version 2 rollouts: 0 illegal actions, chips conserved |
| Conditional range sampling | river toy: every draw in the range, never a known card; class frequencies match live combos (4σ) |
| Stochastic likelihood | AA always / KK half the time opened ⇒ KK share 1/3 of draws (4σ) |
| Impossible history | reported, not accepted |
| Hidden-information integrity | fixture field whitelist; policies receive only {h, seat, hole, la, rng}, their own cards, and the board up to the current street; no hole / deck / runout field in the state shown |
| Reproducibility | same fixture, model and seed ⇒ identical clusters and estimate |
| Identical actions | every paired holding difference exactly 0 |
| CRN does not change EV | paired and independent both within 4 se of the exact toy values |
| Analytical toys | exact values: more raw equity ≠ better action; a 0%-equity bluff beats checking; flop shove; preflop shove over all 1,712,304 boards |

**Toys with exact values** (`counterfactual-toys.ts`). The exact values come from direct enumeration, written
independently of the engine's pot settlement.

| Toy | Hero | Exact values (chips from the decision) |
|---|---|---|
| river-value | K5 on K-8-4-2-9: **65.2% showdown equity** vs 46 combos; a bet is called only by AK/KQ | check 130.4, bet 150 **78.3**: checking is better by 52.2 although Hero is a 65% favourite |
| river-bluff | 76s, **0% equity** vs 54 combos | check 0, bet 150 **+44.4** |
| flop-shove | A9 on 9-5-2 (48.9% equity vs the range), 19bb behind | check +97.7, shove −456.4 |
| preflop-shove | 98s, villain calls AA/KK only | fold 0, shove +138.0 |

## 4. Correctness results

| Criterion | Result |
|---|---|
| Q1: 16 deterministic tests, plus existing targeted suites (95 tests in 8 files) | **pass** |
| Q2: toy bias < 3 standard errors | **pass** (8 of 8 criterion cells; largest bias / standard error = 1.26) |
| Q3: toy coverage 0.90-0.99 | **pass** (0.905-0.98; the lowest is preflop-shove paired, 0.905) |
| Q4: identical actions exactly 0 | **pass** (16 of 16 jobs, every holding) |
| Q5: paired vs independent | **pass** (28 comparisons: max abs(z) 2.23; 1 above 1.96) |
| Q6: poor actions P1-P3 detected under v2 | **FAIL**: P3 not detected (below) |
| Q7: 0 illegal actions; no impossible history under v2; chips conserved | **pass** (89,840 rollouts) |

Poor actions under the v2 model (A = version 2's action, B = the poor one; A − B in bb, paired, 200 × 2):

| Fixture | A | A − B | 95% CI | Required? |
|---|---|---|---|---|
| P1 AA UTG fold | open 2.5bb | **+7.05** | +4.69, +9.42 | detected |
| P2 KK BB vs button open, fold | 3-bet to 10bb | **+6.26** | +3.11, +9.41 | detected |
| P3 72o UTG all-in | fold | **+1.55** | **−0.87, +3.97** | **not detected → Q6 fails** |
| P4 72o UTG open 2.5bb | fold | +0.73 | +0.15, +1.31 | reported only (detected) |

**Why P3 failed.** This diagnostic was added after the result. It does not change the verdict.
- 600 extra rollouts of the shove branch were run on separate seeds (990001-990003, outside every registered range).
- The v2 opponents call a 100bb UTG all-in only **3.7%** of the time, and only with AA or KK.
- Hero loses about 91bb when called and wins 1.5bb otherwise, so the shove costs only about **1.9bb** against folding.
- That is the same rare-large-outcome regime as the preflop-shove toy, whose intervals covered only **0.66 / 0.61**
  at 100 holdings (§5).
- With 200 holdings, about 7 calls are expected. That is too few for the Student-t interval to be trusted, and too
  few to detect a 1.9bb effect.
- **Two weaknesses at once:**
  1. The evaluator's uncertainty statement is unreliable when the value rests on a handful of rare, large outcomes.
  2. The v2 opponent model under-calls shoves, which makes an obviously bad play look nearly free. This is the known
     opponent-model weakness in a new form.

## 5. Bias and variance

**Toys** (200 replications each; the estimate is A − B in bb):

| Toy | Holdings × runouts | Mode | Bias (standard error) | Coverage | sd of the estimate | ms / replication |
|---|---|---|---|---|---|---|
| river-value | 50 × 2 | paired | −0.005 (0.007) | 0.965 | 0.100 | 4.2 |
| | | independent | +0.026 (0.021) | 0.925 | 0.292 | 6.0 |
| river-bluff | 50 × 2 | paired | +0.006 (0.016) | 0.960 | 0.230 | 3.6 |
| | | independent | −0.002 (0.017) | 0.980 | 0.243 | 7.0 |
| flop-shove | 50 × 2 | paired | +0.042 (0.100) | 0.960 | 1.417 | 4.7 |
| | | independent | +0.127 (0.101) | 0.960 | 1.428 | 8.0 |
| preflop-shove | 1,000 × 1 | paired | +0.005 (0.005) | 0.905 | 0.068 | 11.1 |
| | | independent | −0.001 (0.004) | 0.950 | 0.058 | 12.6 |
| preflop-shove (diagnostic) | 100 × 1 | paired | +0.015 (0.015) | **0.660** | 0.214 | 1.1 |
| | | independent | −0.027 (0.014) | **0.605** | 0.193 | 1.3 |

- No detectable bias anywhere.
- The reported standard errors match the replication spread (mean se 0.101 against sd 0.100 for river-value paired).
- Pairing cut the river-value variance 8.5-fold. It changed little where one branch dominates the variance.
- **Coverage collapses when the value rests on rare large outcomes** and the expected number of them is small
  (about 1 villain call per 100 holdings here).

**Reference fixtures** (12, v2 model, 200 × 2 per branch). The ratios compare independent with paired:

| Pair type | Variance ratio (geometric mean) | Efficiency ratio (variance × compute) | Pairs with ratio > 1 |
|---|---|---|---|
| **Continuing pairs** (both branches play on) | **3.05×** | **3.24×** | **10 of 12** |
| Main pairs (one branch is a fold) | 1.09× | 1.19× | 8 of 12 |

- **The efficiency claim's frozen condition is met** (geometric mean > 1 and at least 9 of 12). Pairing reduces
  variance per unit of compute, about **3×** overall.
- The gain varies enormously:
  - **17-59×** for two open sizes with the same hand (2.5bb vs 4bb);
  - **1-2×** for call vs 3-bet;
  - about **1×** whenever one branch is a fold, as expected: a fold has no variance to cancel.
- In fold-containing pairs where the fold is branch B, paired and independent draw branch A identically, so the two
  estimates coincide (z = 0).
- **Effective sample size:** 230-450 single rollouts per 400 paired rollouts. The holding clusters are only mildly
  correlated.
- **Typical paired standard errors:**
  - 0.06-0.6bb for opens and folds;
  - 0.5-1.4bb for continuing preflop pairs facing an open;
  - 1.2-1.6bb for the premium-hand and all-in fixtures.

**Hand-level comparison (the `neg-nit` control).**
- **Decision level:**
  - 231 of 1,000 hands had a first decision that differed from version 2.
  - 60 fixtures, each 50 × 1 paired, v2 continuation.
  - The local values have sd 2.26bb across fixtures.
  - Result: **+0.1 ± 13.6bb/100** (standard error 6.8).
  - CPU: 387 s of rollouts plus 56 s of capture = **443 s**.
- **Hand level** (3.2E):
  - per-deal variance of the paired difference about 109bb², at about 191 ms per hand pair (v2 plus `neg-nit`);
  - at the same 443 s that gives a standard error of about **21.7bb/100**.
- **Precision per compute is about 10× better at the decision level** (variance ratio (21.7/6.8)²).
- **The estimands differ:**
  - The decision level gives the first-order local value of `neg-nit`'s preflop deviations, with version 2 playing on
    afterwards.
  - The hand level gives `neg-nit`'s whole-strategy result: −5.1 ± 14.0 and −17.3 ± 16.8bb/100 on the two 3.2E
    ranges, about −10 ± 10 pooled.
  - The two agree within noise (z ≈ 1.2).
- At this size neither tells us much: the decision-level interval is still ±13.6bb/100.
- **Between-fixture variance dominates:** sd 2.26bb across fixtures, against a mean within-fixture standard error of
  1.55bb. More rollouts per fixture would help less than more fixtures.

## 6. Opponent-model sensitivity

Main pair, paired, 200 × 2 per model (A − B in bb; * = 95% interval excludes 0):

| Fixture | A vs B | v2 | tight | loose-passive | adaptive-flagged | Class |
|---|---|---|---|---|---|---|
| UTG 72s | fold vs open | +0.63* | −0.62 | −2.83 | +1.05* | unresolved |
| SB 72s | fold vs open 3bb | +0.46 | −1.22* | +1.31 | +0.07 | unresolved |
| CO 93o | fold vs open | +1.16* | −0.30 | −0.99 | +1.33* | unresolved |
| HJ AQo | open vs fold | +0.41 | +1.92* | +9.10* | −0.22 | unresolved |
| UTG TT | open vs fold | +0.94 | +1.22 | +9.18* | +2.22 | unresolved |
| CO 86s | open vs fold | **−1.10*** | +0.30 | **+4.07*** | −1.44* | **model-dependent** |
| BTN J4o vs open | fold vs call | +0.31 | +0.56 | +0.46 | +0.50 | unresolved |
| CO K8o vs open | fold vs call | **+1.37*** | +0.31 | **−5.72*** | +0.13 | **model-dependent** |
| BB 95o vs open | fold vs call | −0.45 | −1.60* | −1.47 | +0.29 | unresolved |
| BTN 77 vs open | 3-bet vs fold | −0.75 | +0.74 | −0.09 | −1.28 | unresolved |
| BB A9s vs open | call vs fold | +1.74 | +1.23 | +1.86 | +1.03 | unresolved |
| BB A8s vs open | call vs fold | +2.11* | +1.41 | +4.98* | +1.76* | unresolved |
| P1 AA UTG | open vs fold | +7.05* | +10.00* | +39.40* | +9.49* | **robust** |
| P2 KK BB | 3-bet vs fold | +6.26* | −0.16 | +15.54* | +3.39* | unresolved |
| P3 72o UTG | fold vs all-in | +1.55 | +22.85* | +39.92* | +0.03 | unresolved |
| P4 72o UTG | fold vs open | +0.73* | −0.90 | +0.63 | +1.08* | unresolved |

**1 robust, 2 model-dependent, 13 unresolved.**
- **Loose-passive is the outlier.** Its stickiness makes every strong hand and every open worth several big blinds
  more: +39bb for AA, and +4bb for an 86s open that v2 and the adaptive model price at about −1bb.
- **The size of the disagreement is the size of the model uncertainty.** Across models, the same local decision
  routinely moves by 2-10bb. That is larger than most of the v2-model estimates themselves.
- **Several v2-model point results are artefacts of known weaknesses:**
  - the 72o shove is nearly free because v2 under-calls shoves (§4);
  - the loose-passive gains are the known pay-off-too-often behaviour.
- **Rejection cost per accepted holding:**
  - 1-10 proposals under v2 and adaptive;
  - 12-20 under tight;
  - **25-361 under loose-passive**, whose 3-betting and open ranges fit v2's recorded histories poorly.
- No history was impossible under any model.

## 7. Computational efficiency

| Job type | ms per rollout (4 workers in parallel) |
|---|---|
| v2 model, fold-containing pairs | 95-104 |
| v2 model, continuing pairs | 122-128 |
| adaptive-flagged | 75 |
| loose-passive | 45 |
| tight | 26 |
| `neg-nit` fixtures | 64 |
| analytical toys | under 0.1 |

- **Whole campaign:** 89,840 rollouts, 115 CPU-minutes, **33 minutes of wall time** on 4 workers (within the
  90-minute budget). Capture took 56 s.
- **Rejection sampling is negligible under v2:** a version 2 preflop decision costs about 1.7 ms, and acceptance needs
  about 4.6 proposals on average.
- **The cost is the continuation:** postflop version 2 decisions with 150 samples.
- **Rough precision per unit of compute:**
  - **paired mode beats independent** by about 3× on continuing pairs and about 1.2× on fold pairs;
  - **decision-level beats hand-level** by about 10× for the `neg-nit` deviations (different estimand, §5).

## 8. Remaining limitations

1. **Rare large outcomes.** Student-t intervals undercover when the value rests on a few big outcomes: coverage 0.60-0.66
   in the toy at 100 holdings, and P3. Any decision involving all-ins or deep 3-bet / 4-bet pots needs either many
   more holdings or a tail-aware interval.
2. **Opponent models.**
   - All four models are simulator policies with known weaknesses: v2 under-calls shoves, loose-passive pays off too
     much, and tight is crude.
   - Local values move by several big blinds between models. The evaluator reports this; it cannot resolve it.
3. **The posterior is only as good as the model.** It is exact under M, coarsened to the action kind; it is not the
   real population's range.
4. **Version 2 continuation.** The estimate is "this action, then version 2". A candidate's own postflop play is not
   evaluated.
5. **Local, not global.**
   - No state-distribution change, no opponent adaptation across hands, no interaction between decisions (§1 B).
   - The `neg-nit` comparison shows the first-order sum can sit 10bb/100 from the hand-level estimate without
     detectable inconsistency, at current precision.
6. **Fixture scope.**
   - Preflop decisions from fixed-model self-play at 100bb six-max with no profile learning.
   - Profile-dependent histories (version 2's reads) are not captured.
   - Postflop decision points work mechanically but were not validated here.
7. **Unverified in this phase:** the `adaptive-flagged` state is a declared profile, not one learned in play.

## 9. Is the evaluator qualified for local preflop comparisons?

**No, not under the frozen rule.** Q1-Q5 and Q7 pass, but Q6 fails: the 72o all-in was not separated from folding.

**What is established:**
- The accounting is correct.
- The conditional sampling is exact under the model.
- The estimator is unbiased against exact values in four toys, including a case where more raw equity is the worse
  action.
- Pairing never changed a mean, and identical actions give exactly 0.
- Hero's information is respected.
- Pairing reduces variance per unit of compute (about 3× on continuing pairs).
- Decisions with large, frequent consequences (AA, KK) are detected under every reasonable model.

**What is not established:**
- Valid intervals when the value rests on rare large outcomes.
- Any opponent-model-independent conclusion: 13 of 16 fixtures are unresolved across models, and 2 flip sign.

## 10. Proposed Phase 3.2H candidate-comparison design (not started)

To be frozen and pushed **before** any candidate run. `contextual` is compared with version 2 only after steps 1-2
pass.

1. **Repair the qualification gap first, without the candidate:**
   - **Tail rule:** a decision is reported only when the expected number of rare large outcomes is at least 10. The
     rare outcome is an all-in or a pot above 40bb, its rate estimated in a pilot. Holdings are raised until the rule
     holds, set by rule before results.
   - **Second interval:** add a holding-level bootstrap-t or a Bernstein-type interval for those decisions.
   - **Re-run Q6** on fresh seeds with P3 replaced by a poor action that is poor under every model, e.g. fold AA facing
     a single limp. The P3-type all-in is kept as a stated stress test with the tail rule applied.
   - Fresh seeds, registered first.
2. **Pre-register the opponent-model panel and the decision rule:**
   - Panel: `v2`, `tight`, `loose-passive`, `adaptive`.
   - A local difference counts as **supported** only if it is model-robust: same sign under all four, every interval
     excluding 0.
   - No conclusion from a single model with known weaknesses.
3. **Candidate population:**
   - Capture version 2 self-play fixtures on a fresh seed.
   - Keep every first preflop decision where `contextual` and version 2 disagree, in kind or size, identified
     mechanically by running both engines on the same state.
   - Draw m fixtures uniformly with a fixed seed. m is set from the between-fixture sd measured here (about 2.3bb):
     roughly m ≥ 150 for ±0.4bb on the mean local value.
   - **No fixture is selected or dropped by its result.**
4. **Report three things, separately:**
   - **(i)** the mean local value of `contextual`'s action vs version 2's, per model, with the frequency of
     disagreement;
   - **(ii)** the first-order bb/100 implied, labelled as local, not whole-strategy;
   - **(iii)** the sensitivity class distribution.
5. **No promotion from 3.2H alone.**
   - A model-robust positive local value would justify only a targeted whole-strategy test (estimand B).
   - That test would use the decision-level population to choose its sample size, on held-out seeds, under separate
     authorisation.

---

Raw rollout outputs, fixtures and job files stay in the session scratchpad and are not committed. The compact aggregates
are in `reports/PHASE_3_2G_AGGREGATES.json`.
