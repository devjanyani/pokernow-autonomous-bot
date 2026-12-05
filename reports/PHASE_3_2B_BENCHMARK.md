# Phase 3.2B development benchmark (seeds 36000 + cell index, 2,000 deals per cell)

## Results (10 cells)

| cell | deals | neg-call-any bb/100 | neg-loose-call bb/100 | v2 bb/100 | v2-ctx bb/100 | neg-call-any − v2 | neg-loose-call − v2 | v2-ctx − v2 |
|---|---|---|---|---|---|---|---|---|
| b-hu-nit-100 | 2000 | -139.4 ± 70.4 | +4.3 ± 35.4 | +4.3 ± 35.4 | +4.3 ± 35.4 | -143.8 ± 62.0 * | +0.0 ± 0.0 | +0.0 ± 0.0 |
| b-hu-caller-100 | 2000 | +331.5 ± 102.0 | +259.1 ± 89.4 | +259.1 ± 89.4 | +259.1 ± 89.4 | +72.3 ± 50.9 * | +0.0 ± 0.0 | +0.0 ± 0.0 |
| b-six-100-std | 2000 | +246.7 ± 166.4 | +235.5 ± 106.7 | +183.2 ± 89.7 | +132.2 ± 82.0 | +63.6 ± 145.6 | +52.4 ± 69.0 | -50.9 ± 49.6 * |
| b-six-100-huge | 2000 | +140.6 ± 197.8 | +200.0 ± 135.7 | +240.3 ± 118.4 | +184.4 ± 100.1 | -99.7 ± 165.3 | -40.4 ± 75.6 | -55.9 ± 75.6 |
| b-nine-100-std | 2000 | +339.7 ± 194.7 | +233.0 ± 124.6 | +154.8 ± 83.9 | +143.0 ± 79.2 | +184.9 ± 177.0 * | +78.2 ± 93.9 | -11.8 ± 41.8 |
| b-nine-100-huge | 2000 | +181.4 ± 215.2 | +129.7 ± 135.3 | +177.1 ± 108.5 | +123.2 ± 75.4 | +4.3 ± 188.4 | -47.4 ± 100.2 | -53.9 ± 81.8 |
| b-six-punish-100 | 2000 | +284.9 ± 120.0 | +153.7 ± 84.5 | +148.4 ± 78.2 | +126.7 ± 75.1 | +136.6 ± 94.5 * | +5.3 ± 35.9 | -21.6 ± 27.2 |
| b-nine-punish-100-huge | 2000 | +84.4 ± 141.2 | +166.0 ± 95.5 | +113.9 ± 68.5 | +124.2 ± 63.9 | -29.6 ± 127.6 | +52.0 ± 70.2 | +10.3 ± 40.0 |
| b-six-self-100 | 2000 | -321.6 ± 134.4 | -25.9 ± 50.1 | -15.4 ± 46.0 | +4.2 ± 46.5 | -306.2 ± 129.2 * | -10.5 ± 37.6 | +19.6 ± 38.3 |
| b-nine-self-100-huge | 2000 | -244.9 ± 125.4 | +28.4 ± 59.5 | +30.6 ± 42.8 | +31.8 ± 34.3 | -275.5 ± 118.5 * | -2.1 ± 45.6 | +1.2 ± 31.3 |

| pooled over the cells above | bb/100 (no rake) | − v2 (no rake) | bb/100 (5% rake, 3bb cap) | − v2 (rake) |
|---|---|---|---|---|
| neg-call-any | +90.3 ± 48.5 | -39.3 ± 42.2 | +53.3 ± 47.6 | -64.5 ± 41.5 * |
| neg-loose-call | +138.4 ± 30.9 | +8.8 ± 19.8 | +122.9 ± 30.3 | +5.1 ± 19.4 |
| v2 | +129.6 ± 25.5 | — | +117.9 ± 25.0 | — |
| v2-ctx | +113.3 ± 22.6 | -16.3 ± 14.6 * | +102.9 ± 22.1 | -15.0 ± 14.4 * |

`*`: the 95% interval excludes 0.

| engine | preflop decisions | VPIP | price-blind heuristic decisions | changed to call | sources (share of preflop decisions) | legality-gate replacements | illegal actions | preflop latency median / p95 |
|---|---|---|---|---|---|---|---|---|
| neg-call-any | 24619 | 97.8% | 6093 | 17534 | heuristic 43.9%, chart 25.5%, chart-approx 18.1%, hu-chart 10.0%, computed 2.5% | 0 | 0 | 2.0 / 3.6 ms |
| neg-loose-call | 19344 | 36.8% | 2177 | 1827 | chart 32.5%, heuristic 30.7%, chart-approx 23.1%, hu-chart 12.2%, computed 1.5% | 0 | 0 | 2.0 / 3.6 ms |
| v2 | 19080 | 27.1% | 2173 | 0 | chart 32.9%, heuristic 30.0%, chart-approx 23.4%, hu-chart 12.3%, computed 1.4% | 0 | 0 | 2.0 / 3.6 ms |
| v2-ctx | 19034 | 24.4% | 2166 | 0 | chart 33.0%, heuristic 30.0%, chart-approx 23.4%, hu-chart 12.4%, computed 1.1% | 0 | 2 | 2.0 / 4.1 ms |

| situation | engine | decisions | fold | check | call | raise | all-in |
|---|---|---|---|---|---|---|---|
| cold-facing-3bet | v2 | 766 | 98.2% | 0.0% | 0.5% | 0.8% | 0.5% |
| cold-facing-3bet | v2-ctx | 773 | 97.9% | 0.0% | 0.6% | 0.8% | 0.6% |
| cold-facing-4bet-plus | v2 | 27 | 96.3% | 0.0% | 3.7% | 0.0% | 0.0% |
| cold-facing-4bet-plus | v2-ctx | 25 | 96.0% | 0.0% | 4.0% | 0.0% | 0.0% |
| facing-3bet | v2 | 432 | 53.9% | 0.0% | 28.7% | 6.9% | 10.4% |
| facing-3bet | v2-ctx | 434 | 52.1% | 0.0% | 30.4% | 8.1% | 9.4% |
| facing-4bet | v2 | 105 | 95.2% | 0.0% | 4.8% | 0.0% | 0.0% |
| facing-4bet | v2-ctx | 65 | 93.8% | 0.0% | 6.2% | 0.0% | 0.0% |
| facing-5bet-plus | v2 | 7 | 57.1% | 0.0% | 42.9% | 0.0% | 0.0% |
| facing-5bet-plus | v2-ctx | 7 | 57.1% | 0.0% | 42.9% | 0.0% | 0.0% |
| facing-iso | v2 | 4 | 100.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| facing-iso | v2-ctx | 4 | 100.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| facing-limpers | v2 | 1131 | 74.4% | 0.0% | 0.8% | 24.8% | 0.0% |
| facing-limpers | v2-ctx | 1131 | 74.4% | 0.0% | 0.8% | 24.8% | 0.0% |
| facing-open | v2 | 4444 | 77.0% | 0.0% | 9.6% | 13.4% | 0.0% |
| facing-open | v2-ctx | 4441 | 83.8% | 0.0% | 7.2% | 9.0% | 0.0% |
| facing-open-callers | v2 | 1309 | 79.9% | 0.0% | 16.0% | 3.6% | 0.5% |
| facing-open-callers | v2-ctx | 1307 | 94.1% | 0.0% | 1.8% | 3.6% | 0.5% |
| facing-squeeze | v2 | 112 | 59.8% | 0.0% | 28.6% | 2.7% | 8.9% |
| facing-squeeze | v2-ctx | 106 | 81.1% | 0.0% | 5.7% | 12.3% | 0.9% |
| limped-bb-option | v2 | 630 | 0.0% | 73.7% | 0.0% | 26.3% | 0.0% |
| limped-bb-option | v2-ctx | 630 | 0.0% | 73.7% | 0.0% | 26.3% | 0.0% |
| unopened | v2 | 10113 | 69.2% | 0.0% | 0.0% | 30.8% | 0.0% |
| unopened | v2-ctx | 10111 | 69.2% | 0.0% | 0.0% | 30.8% | 0.0% |

| first-in raise by position | BTN | CO | HJ | LJ | MP | SB | UTG | UTG+1 |
|---|---|---|---|---|---|---|---|---|
| v2 | 61.0% | 28.2% | 20.6% | 12.7% | 14.4% | 45.0% | 14.9% | 10.4% |
| v2-ctx | 61.0% | 28.3% | 20.6% | 12.7% | 14.4% | 44.7% | 14.9% | 10.4% |

## Pre-registered decision rule

| punishing cell | neg-call-any − v2 | neg-loose-call − v2 | valid (neg-call-any upper bound < 0) | control significantly positive |
|---|---|---|---|---|
| b-six-punish-100 | +136.6 ± 94.5 | +5.3 ± 35.9 | no | **yes** |
| b-nine-punish-100-huge | -29.6 ± 127.6 | +52.0 ± 70.2 | no | no |
| b-six-self-100 | -306.2 ± 129.2 | -10.5 ± 37.6 | yes | no |
| b-nine-self-100-huge | -275.5 ± 118.5 | -2.1 ± 45.6 | yes | no |

| valid cell | v2-ctx − v2 | v2-ctx − v2 (rake) |
|---|---|---|
| b-six-self-100 | +19.6 ± 38.3 | +19.5 ± 37.7 |
| b-nine-self-100-huge | +1.2 ± 31.3 | +3.7 ± 30.6 |
| **pooled valid cells** | +10.4 ± 24.7 | +11.6 ± 24.3 |

### Verdict

- Gate 1 FAILS: a negative control is significantly REWARDED on a punishing cell.
- Gate 2 FAILS: pooled lower bound at or below -10 bb/100.
- Pooled difference on valid cells does not exclude 0: no improvement is claimed.
- Gate 4 FAILS: 2 illegal actions, 0 legality-gate replacements.
- Reported (not a gate): b-six-100-std v2-ctx − v2 = -50.9 ± 49.6 (significant).

### Post-run note (written after the verdict above; the verdict stands)

- The 2 "illegal" entries were exceptions thrown by `v2-ctx` in `b-nine-100-std` (a null open size after a small raise over four limpers); the harness replaced both with folds. Fixed in `preflop-context.ts` (the open size is never below min(raise, 2bb)) with a regression test. That cell alone was re-run for `v2-ctx` after the fix: 0 illegal actions, per-deal hash `745b0c73e4fa36e1` (identical to the run above). The other cells were not re-run.
- Gates 1 and 2 failed independently of the exception, so the candidate is not promoted and the held-out seeds (37036-37045) were not run.
