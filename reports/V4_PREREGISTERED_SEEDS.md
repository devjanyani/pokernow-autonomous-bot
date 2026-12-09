# Pre-registered final validation seeds for v4 (written 2026-11-21, Phase 3.1, before any of them was run)

These seeds are reserved for the final, held-out v4 evaluation (roadmap Phase 3.7). **None of them has been run.**
Nothing may be tuned against them. Each is used exactly once, in the pre-registered run, with the commit and the
decision rule recorded in `reports/V4_PREREGISTRATION.md` before that run (to be written in Phase 3.7).

| Use | Seeds | Rule |
|---|---|---|
| Final paired benchmark, `sim/bot/v4-bench.ts` cells | **41000 + cell index** (cell order of `cells()` at the commit that adds this file: 28 cells, seeds 41000–41027) | `--seed-base 41000`, once |
| Final per-decision reference evaluation | **41500–41509** | once |
| Final solver-reference spot sample | **41900** | once |

Seeds already used, and therefore not held out:

| Seeds | Used by |
|---|---|
| 12100, 12300, 12500, 12700, 12750, 12900 | Phases 2.3–2.4 benchmarks and reference evaluations |
| 13100, 13300 (13150 reserved, unused) | Phase 2.5 evaluation set A and final set |
| 31000–31002 | Phase 3.0 audit (Hero image baseline) |
| 3101, 3102 | Phase 3.1 tests (`tests/bot/positions-exhaustive.test.ts`, `tests/bot/preflop-context.test.ts`) |
| 32000–32027 | Phase 3.1 development benchmark (`sim/bot/v4-bench.ts --seed-base 32000`, the default) |

Any later development run must use seeds outside 41000–41999.

## Phase 3.1c (written 2026-11-27, before the held-out run)

| Use | Seeds | Status |
|---|---|---|
| Development benchmark, suite `c31` of `sim/bot/v4-bench.ts` | 33000 + cell index (`[...cells(), ...cells31c()]`) | used for development |
| Continuation valuations of the recorded spots (`sim/bot/preflop-consistency.ts`) | 33500 (recorded hands), 33600 (control hands) | used |
| **Held-out benchmark for the 3.1c candidate** (`--suite c31 --seed-base 34000`) | 34000 + cell index | run **once**, after the candidate was frozen |

Decision rule for adopting the `priceAware` candidate, fixed before the held-out run. All must hold on the held-out
seeds:

1. pooled `v2-price − v2` (no rake and with rake) has a 95% lower bound above 0;
2. no cell has `v2-price − v2` with a 95% upper bound below 0;
3. the punishing-opponent check is valid: `neg-loose-call − v2` is significantly negative on the punisher cells
   (otherwise the benchmark cannot detect the cost of loose calling, and a "no degradation" result means nothing);
4. the recorded-spot valuations show the call positive under the stronger-range assumption as well as the modelled one.

If any fails, the strategy stays unchanged and the candidate stays off (benchmark-only flag).

## Phase 3.2A (written 2026-12-04; audit only, no benchmark campaign)

| Use | Seeds | Status |
|---|---|---|
| Continuation valuations of the 2026-11-29 spots (`sim/bot/preflop-consistency.ts --fixture tests/bot/fixtures/live-2026-11-29-preflop.json`) | 35100 | used (development) |
| Opponent-pool diagnostic (`sim/bot/opponent-profile-diag.ts`) | 35200 | used (development) |
| **Reserved for Phase 3.2B development** | 36000 + cell index | not run |
| **Reserved for Phase 3.2B held-out evaluation** (decision rule to be written before the run) | 37000 + cell index | not run |

No held-out seed was used in Phase 3.2A. The 3.1c held-out seeds (34000+) are spent and were not reused.

## Phase 3.2B (written 2026-12-04, before the development benchmark ran)

Candidate: `PreflopCorrections.contextual` (engine id `v2-ctx` in `sim/bot/v4-bench.ts`), baseline `v2` = the unchanged
production strategy of `c3f4a8c`. Suite `b32`: cells `cells32b()` (indices 36-45 of `[...cells(), ...cells31c(), ...cells32b()]`),
engines `v2`, `v2-ctx`, `neg-loose-call`, `neg-call-any`; 2,000 deals per cell; 150 postflop samples.

| Use | Seeds | Status |
|---|---|---|
| Timing smoke (150 deals, `b-six-100-huge`, `b-six-self-100`, v2 and v2-ctx only) | 36039, 36044 | used (development; overlaps the development run's first 150 deals of those cells) |
| **Development benchmark** (`--suite b32 --seed-base 36000`) | 36000 + cell index (36036-36045) | **used** (run once, 2026-12-04/05; plus one diagnostic re-run of `b-nine-100-std` for `v2-ctx` only, after the exception fix) |
| **Held-out benchmark** (`--suite b32 --seed-base 37000`) | 37000 + cell index (37036-37045) | **not run** (development gates 1, 2 and 4 failed); still unused and held out |

Punishing cells: `b-six-punish-100`, `b-nine-punish-100-huge`, `b-six-self-100`, `b-nine-self-100-huge`.

Decision rule, fixed before any of these runs:

1. **Validity gate.** A punishing cell is *valid* for judging a preflop calling change only if `neg-call-any − v2` has
   its 95% upper bound below 0 on that cell. If no punishing cell is valid, or if either negative control is
   significantly positive (95% lower bound above 0) on a punishing cell, the benchmark is reported as unable to judge
   preflop calling and **the promotion decision stops: the candidate is not promoted**.
2. **No degradation on valid cells.** No valid cell may have `v2-ctx − v2` with a 95% upper bound below 0, and the
   pooled `v2-ctx − v2` over the valid cells must have a 95% lower bound above −10 bb/100 (the "material degradation"
   threshold), with and without rake.
3. Every other cell is reported; a significant degradation there is reported and discussed, but those pools were
   shown in Phase 3.2A not to punish loose calling, so they neither pass nor fail the candidate.
4. Zero illegal actions and zero legality-gate replacements for `v2-ctx`.
5. If 1-4 hold on the development seeds, the held-out seeds are run once with the same rule; the candidate is
   promoted to the production default only if 1-4 also hold there. An improvement is claimed only if the pooled
   difference on valid cells excludes 0 on the held-out seeds.

**Outcome (recorded after the development run):**
- Gate 1 failed: `neg-call-any − v2` = +136.6 ± 94.5 on `b-six-punish-100`.
- Only the two self-play cells were valid.
- Gate 2 failed: the pooled `v2-ctx − v2` on the valid cells was +10.4 ± 24.7, a lower bound below −10.
- Gate 4 failed: 2 thrown decisions, since fixed.

The candidate is not promoted; see `reports/PHASE_3_2B_PREFLOP_IMPLEMENTATION.md` §6.

## Phase 3.2C (written 2026-12-05, before the validity check ran)

Evaluator validation, not a candidate comparison: nothing is promoted on these seeds. Suite `c32` in
`sim/bot/v4-bench.ts`: cells `b-six-100-std`, `b-six-punish-100`, `b-six-self-100` (indices 38, 42, 44); engines `v2`,
`v2-ctx` (frozen), `neg-call-any` (3.2B control, unchanged), `neg-call-raise` (new: calls any raise up to 20bb, never
limps), `neg-nit` (tight control); 1,000 deals per cell; 150 postflop samples. Self-play opponents seeded by slot (3.2C
fix).

| Use | Seeds | Status |
|---|---|---|
| Diagnostic reproduction of the 3.2B result (`sim/bot/evaluator-diag.ts`, v2 and `neg-call-any`, 2,000 deals) | 36042 (`b-six-punish-100`), 36044 (`b-six-self-100`) | used (3.2B development seeds, re-used on purpose to reproduce) |
| **Validity check** (`--suite c32 --seed-base 38000`) | 38038, 38042, 38044 | to be run once |
| Held-out | 37000 + cell index | still unused; not touched in 3.2C |

Validity rule, fixed before the run. A cell is **valid for judging a preflop calling change** only if, on that cell:
1. `neg-call-raise − v2` has its 95% upper bound below 0 (calling any raise with any two cards is detectably punished);
2. `neg-nit − v2` has its 95% upper bound below 0 (over-folding is detectably punished as well: the evaluator must
   tell bad play from good in both directions);
3. `v2` makes no illegal or thrown decision.

`neg-call-any − v2` is reported but is not a gate: it also open-limps any two cards, which some weak pools can
legitimately reward. `v2-ctx − v2` is reported for information only and decides nothing.

**Outcome (recorded after the run, 2026-12-05):**
- Seeds 38038, 38042 and 38044 are used.
- No cell is valid:
  - `neg-call-raise − v2` was not significantly negative on any cell;
  - `neg-nit − v2` was significantly negative only on `b-six-100-std`;
  - v2 made no illegal decisions.
- See `reports/PHASE_3_2C_EVALUATOR_VALIDATION.md` §4.

## Phase 3.2D (written 2026-12-05, before any Phase 3.2D run)

Statistical validation of v2 self-play as an evaluator. No candidate is run: `contextual` is not evaluated on any of
these seeds. Suite `d32` in `sim/bot/v4-bench.ts`: cell `b-six-self-100` (index 44), engines `v2`, `neg-call-raise`,
`neg-nit`; 150 postflop samples; self-play opponents seeded by slot. Development seeds only; none was used before.

| Stage | Use | Seed | Size | Status |
|---|---|---|---|---|
| A | Variance comparison: ordinary vs duplicate at equal hands | 39044 | ordinary 1,200 deals (1,200 hands); duplicate 200 deals (1,200 hands) | to be run once |
| B | Validity check, first range | 40044 | fixed by the rule below from Stage A | run once, only if Stage A does not stop |
| C | Validity check, second independent range | 39544 | same as B | run once, only if Stage B passes |
| Held-out | – | 37036-37045 | – | reserved; not touched |

**Method (a stated departure from 3.2C, decided before any run):**
- **Unit:** the deal. Ordinary mode: one hand. Duplicate mode: one deck played 6 times, with Hero in every seat; the
  value is the per-hand mean.
- **Interval:** batch means. The paired per-deal differences (control − v2), in play order, are cut into K = 20 equal
  contiguous batches. The 95% interval is mean ± t(0.975, 19) · sd(batch means) / √20. This allows for dependence
  between deals (Hero and the bots learn during a session).
- The 3.2C per-deal interval is reported alongside but decides nothing.
- **Validity criteria** are unchanged from 3.2C, with the batch-means interval:
  1. the upper bound of `neg-call-raise − v2` is below 0;
  2. the upper bound of `neg-nit − v2` is below 0;
  3. v2 makes no illegal or thrown decision.
- The evaluator is **admitted** only if Stage B and Stage C both pass.

**Stopping rules (Stage A → B):**
- **Mode choice:** duplicate is used in B and C if its per-hand-equivalent variance of the paired difference is at
  least 20% lower than ordinary for both controls (ratio ≤ 0.8). Otherwise the variance reduction is judged
  negligible and **experimental work stops after Stage A**.
- **Sample size for B and C:** the hands needed to detect 50bb/100 (two-sided 5%, power 80%) at the larger of the two
  controls' Stage A per-hand variances, in the chosen mode, rounded up to a multiple of 120 hands.
- **Budget cap: 18,000 hands per engine per stage.** If the required size exceeds it, Stage B is not run and the
  required size is reported as impractical for this phase.
- **Unrecoverable conditions:** any failed duplicate-correctness test (`tests/bot/duplicate-32d.test.ts`), unpaired
  decks, or illegal decisions stop the work.

**Outcome (recorded after Stage A, 2026-12-05):**
- Seed 39044 is used.
- Duplicate / ordinary per-hand variance ratio: 1.61 for `neg-call-raise`, 0.65 for `neg-nit`. Not ≤ 0.8 for both, so
  the stopping rule triggered.
- **Stage B (40044) and Stage C (39544) were not run; both seeds remain unused** and may be re-registered for a future
  run.
- No validity claim was made. See `reports/PHASE_3_2D_STATISTICAL_VALIDATION.md`.

## Phase 3.2E (written 2026-12-05, before any Phase 3.2E run; committed before the runs)

Pre-registered self-play admission test. Re-registers the two seeds Phase 3.2D left unused (see above: 40044 and 39544
were never run). No candidate is run: `contextual` is not evaluated on these seeds.

| Range | Seed (session seed passed to `runCell`) | Size | Status |
|---|---|---|---|
| 1 | 40044 | 18,000 ordinary deals (= hands) per engine | run once |
| 2 | 39544 | 18,000 ordinary deals (= hands) per engine | run once |
| Reproducibility | 40044 and 39544 | first 1,000 deals per engine, re-run | run once, after the full runs |
| Held-out | 37036-37045 | – | reserved; not touched |

**Frozen configuration:**
- Code at commit `40bbe0f` plus the new, passive tool `sim/bot/e32-admission.ts` (it calls `runCell` unchanged):
  `src/bot` tree `6b5e83af`, `sim/bot/v4-bench.ts` blob `8f1fde0a`.
- Cell `b-six-self-100`: Hero plus five `bot-v2` opponents (version 2, 150 samples, seeded by slot `500 + slot`),
  100bb, standard sizes, cash, no straddle. 150 postflop samples for Hero.
- Engines: `v2` (production baseline), `neg-call-raise` (v2, except a preflop fold facing a raise becomes a call when
  it costs at most 20bb), `neg-nit` (top ~3.5%: TT+, AK; raises them, folds the rest). All unchanged since 3.2C.
- **Mode: ordinary paired** (not duplicate). Unit: the deal (one hand). Difference: control − v2, paired by deal.
- **Interval:** batch means, K = 20 contiguous batches of 900 deals; mean ± t(0.975, 19) = 2.093 · sd(batch means)/√20.

**Admission rule (unchanged from 3.2C/3.2D), applied to each range separately, never pooled:**
1. batch-means 95% upper bound of `neg-call-raise − v2` < 0;
2. batch-means 95% upper bound of `neg-nit − v2` < 0;
3. no illegal or thrown decision by any of the three engines;
4. accounting: every hand's seat nets sum to zero;
5. pairing: the three engines' per-hand fingerprints (cards dealt to each seat, button, Hero seat) are identical;
6. no contamination: v2 changes no decision; `neg-call-raise` changes at least one; `neg-nit` VPIP ≤ 6%;
7. complete: every run has exactly 18,000 deals;
8. reproducible: re-running the first 1,000 deals gives bit-identical per-deal results and fingerprints.

The evaluator is **admitted only if both ranges pass**.

**Stopping rules:**
- No extension of the sample after any result is seen. No other engine, cell, seed or mode.
- If any check 3-8 fails, the failure is recorded as is; the experiment is not altered or re-run silently.
- Both ranges are mandatory, so they run concurrently within four workers (no optional evaluation depends on them).
- An upper bound ≥ 0 at 18,000 is reported as "admission not established", never as equivalence.

**Expected power** (from Stage A of 3.2D, `reports/PHASE_3_2E_SELF_PLAY_ADMISSION.md` §2): about 89% per range for
`neg-call-raise` at a true 50bb/100 loss (84% at the largest plausible variance), about 81% at its Stage A point
estimate of 44bb/100; above 97% for `neg-nit`.

**Outcome (recorded after the runs, 2026-12-05):**
- Seeds 40044 and 39544 are **used** (18,000 deals per engine each, plus the 1,000-deal re-runs).
- 40044 passed. 39544 failed: the `neg-nit − v2` upper bound was +8.8. **Admission was not established.**
- All mechanical checks (3-8) passed on both ranges. No extension; no other seed was run.
- Held-out seeds 37036-37045 untouched. See `reports/PHASE_3_2E_SELF_PLAY_ADMISSION.md`.

## Phase 3.2F (written 2026-12-05, before any Phase 3.2F control run)

Development of the adaptive preflop opponent (`src/bot/sim/adaptive.ts`, cell `b-six-adapt-100`). No candidate is
run: `contextual` is not evaluated on any of these seeds. All are outside the reserved 41000-41999 block and unused
before (checked against this file, the reports and the sim/test sources).

| Use | Seed | Size | Status |
|---|---|---|---|
| Prior calibration: v2-only pool (`b-six-self-100`, Hero = v2), no control | 43101 | 3,000 hands | run once, before this entry was frozen; sets the priors only |
| Stage B pilot: v2, `neg-call-raise`, `neg-nit` in `b-six-adapt-100`, and the same seed in `b-six-self-100` as reference | 43201 | 3,000 hands per engine per cell | run once |
| Reserved for a future formal admission (Phase 3.2G), range 1 | 43301 | to be fixed by the 3.2G pre-registration | **not run in 3.2F** |
| Reserved for a future formal admission (Phase 3.2G), range 2 | 43401 | same | **not run in 3.2F** |
| Held-out | 37036-37045 | – | reserved; not touched |

The 3.2E seeds 40044 and 39544 are spent and are not reused for admission. Pilot criteria:
`reports/PHASE_3_2F_ADAPTIVE_OPPONENT.md` §5.

**Outcome (recorded after the pilot, 2026-12-05):**
- 43101 (calibration) and 43201 (pilot, both cells) are **used**.
- The pilot passed every mechanical and behavioural criterion, but the adaptive table raised the tight control's loss
  by only 3.2 ± 1.3bb/100.
- **43301 and 43401 remain unused**, reserved for a future formal admission run that needs separate authorisation.
- Held-out seeds 37036-37045 untouched. See `reports/PHASE_3_2F_ADAPTIVE_OPPONENT.md`.

## Phase 3.2G (written 2026-12-08, before any Phase 3.2G registered run)

Decision-point counterfactual evaluator (`src/bot/sim/counterfactual.ts`). No candidate is run: `contextual` is not
evaluated on any of these seeds. All are fresh: checked against this file, the reports and the sim/test sources, and
outside the reserved 41000-41999 block.

| Use | Seed | Size | Status |
|---|---|---|---|
| Fixture capture: version 2 six-max self-play at 100bb, Hero v2 seed 7, opponents v2 seeds 500-504, no profile learning | 44101 | 1,000 hands | to run once |
| Plan: constructed poor-action fixtures, draw of the 60 `neg-nit` fixtures | 44201 | – | to run once |
| Toy bias / coverage replications | 44301 | 200 replications per toy and mode | to run once |
| 3.2F formal adaptive admission, ranges 1 and 2 | 43301, 43401 | – | **still reserved, not used by 3.2G** (registered for a different experiment) |
| Held-out | 37036-37045 | – | reserved; not touched |

Development smoke runs used seeds 1 and 2 only. Protocol and criteria: `reports/PHASE_3_2G_COUNTERFACTUAL_EVALUATOR.md` §0.

**Outcome (recorded after the runs, 2026-12-08):**
- 44101 (capture, 1,000 hands), 44201 (plan) and 44301 (toys) are **used**.
- Post-hoc P3 diagnostic seeds 990001-990003 are used once, outside every registered range.
- The evaluator is correct on every mechanical and exactness criterion but **not qualified**: Q6 failed, because the
  72o all-in was not separated from folding.
- 43301 / 43401 are still unused. Held-out seeds 37036-37045 are untouched. See
  `reports/PHASE_3_2G_COUNTERFACTUAL_EVALUATOR.md`.
