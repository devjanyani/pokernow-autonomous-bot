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
