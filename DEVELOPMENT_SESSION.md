# Development session log

2026-12-08: Phase 3.3B, targeted preflop corrections, from `6350658` (flags OFF; 0.9.3).

## Current state (checkpoint, Phase 3.3B)

- **Report:** `reports/PHASE_3_3B_PREFLOP_IMPLEMENTATION.md`.
- **Code:**
  - `src/bot/strategy/preflop.ts`: flags `multiwayBound`, `sizeGraded`, `mediumStackJam`, `smoothScale`, plus
    `multiwayCategory` / `MULTIWAY_PRICE`.
  - `src/bot/ranges/preflop-model.ts`: `positionalFallback`.
  - `src/bot/agent.ts`: wiring.
  - Tools: `sim/bot/b33-preflop-compare.ts`; the a33 tool gained engines p1-p4 and all.
  - Tests: `tests/bot/preflop-33b.test.ts` (25).
- **Verified:**
  - defaults unchanged;
  - the flags are disjoint (only P1 + P4 interact, at full ring);
  - `contextual` keeps ownership when on;
  - every generated action is legal.
- **Lessons:**
  - A size grading that starts at a tolerance (1.25x) hides a step there. Start at the reference size.
  - Category rules need a "closing the action" condition, or small-blind trash suited calls appear.
  - Retaining hands by raw equity favours offsuit aces over suited broadways. A playability-adjusted order is the
    obvious next refinement.

## To resume

Only on instruction: Phase 3.3C (supervised release candidates P3, P4, P1, P2; report §9).

---

2026-12-08: Phase 3.3A, preflop strategy audit, from `673678d` (audit only; 0.9.3).

## Previous state (checkpoint, Phase 3.3A)

- **Report:** `reports/PHASE_3_3A_PREFLOP_AUDIT.md`; data in `reports/PHASE_3_3A_AUDIT_DATA.json`.
- **Code (measurement only):**
  - `sim/bot/a33-preflop-audit.ts`: `coverage`, `sensitivity`, `frequency`. It exports `state()` and `decide()` for
    tests.
  - `tests/bot/preflop-audit-33a.test.ts` (6): AUDIT-1 to AUDIT-6 pin the current behaviour.
- **Findings:**
  - Confirmed defects D1-D8 (size-blind, multiway band, depth reuse, scaling, post-entry inconsistencies, full-ring
    early openers).
  - Uncertainties U1-U7 (Greenline page 9, unraked widths, multiway widths, live large opens, deep stacks).
- **Lessons:**
  - The self-play decision mix hides the live problems: v2 opponents rarely flat-call, so multiway spots are rare in
    self-play but common live.
  - References are almost all raked, and PokerNow is usually unraked; calling ranges are rake-dependent.
  - A size-aware fix must be graded. `contextual`'s 3.5bb switch turns a size-blind defect into an over-folding one.

## To resume

(Phase 3.3B followed; see above.)

---

2026-12-08: Phase 3.2G, decision-point counterfactual evaluator, from `151a118` (simulator only; 0.9.3).

## Previous state (checkpoint, Phase 3.2G)

- **Report:** `reports/PHASE_3_2G_COUNTERFACTUAL_EVALUATOR.md`.
- **Code:**
  - `src/bot/sim/counterfactual.ts`: fixture, replay, `sampleHolding`, `rollout`, `evaluateDecision`.
  - `counterfactual-models.ts`, `counterfactual-toys.ts`.
  - `sim/bot/g32-counterfactual.ts`: capture, plan, run, toys, report.
  - `negativeAction` is now exported from `sim/bot/v4-bench.ts` (otherwise unchanged).
  - Tests: `tests/bot/counterfactual-32g.test.ts` (16).
- **Verdict:**
  - Correct, exact on the toys, and pairing helps (about 3× on continuing pairs).
  - **Not qualified:** Q6 failed. The rare-outcome interval is unreliable, and the v2 opponents under-call shoves.
- **Lessons:**
  - A "deliberately poor" control must be poor under the opponent model, not just by intuition. The 72o all-in costs
    only 1.9bb against version 2 opponents.
  - Pairing cannot help when one branch is a fold; measure efficiency on pairs where both branches continue.
  - Between-fixture variance, not rollout noise, limits population estimates. Spend on fixtures, not runouts.

## To resume

(Phase 3.3A followed; see above. Phase 3.2H not started.)

---

2026-12-05: Phase 3.2F, adaptive preflop opponent, from `580b0e6` (simulator only; 0.9.3).

## Previous state (checkpoint, Phase 3.2F)

- **Report:** `reports/PHASE_3_2F_ADAPTIVE_OPPONENT.md`.
- **Code:**
  - `src/bot/sim/adaptive.ts`: `adaptivePolicy`, `adaptiveOverride`, `preflopOpportunities`, `ADAPTIVE_SPEC`.
  - `sim/bot/v4-bench.ts`: opponent `bot-v2-adapt`, `cells32f()` (cell `b-six-adapt-100`, appended so no earlier seed
    moves), suite `f32`.
  - `sim/bot/f32-pilot.ts`: calibrate, run, report.
  - Tests: `tests/bot/adaptive-32f.test.ts` (11).
- **Verdict:**
  - The opponent is valid and credible.
  - Its exploit of a 97% folder is worth only about 3bb/100, so it does not make the tight control practical to
    detect.
  - No formal admission was run.
- **Lessons:**
  - Measure the structural ceiling of an exploit before building it: preflop steals can only win the over-folder's
    blinds.
  - A credibility rule needs a minimum effect size as well as a confidence bound.
  - A paired "same deals, different table" comparison (adaptive cell minus plain cell) measured the adaptation
    effect to ±1.3bb/100 in 3,000 hands.

## To resume

(Phase 3.2G followed; see above.)

---

2026-12-05: Phase 3.2E, pre-registered self-play admission, from `40bbe0f` (statistics only; 0.9.3).

## Previous state (checkpoint, Phase 3.2E)

- **Report:** `reports/PHASE_3_2E_SELF_PLAY_ADMISSION.md`.
- **Tool:** `sim/bot/e32-admission.ts`, with `run`, `power` and `report`.
  - `run` adds passive accounting, pairing-fingerprint and contamination checks around the unchanged `runCell`.
  - Tests: `tests/bot/e32-admission.test.ts`.
- **Verdict:** not admitted.
  - The loose control was detected on both ranges.
  - The tight control was detected on 40044 only (39544 upper bound +8.8).
  - All mechanical checks passed.
- **Lessons:**
  - Commit and push the pre-registration before running.
  - A 1,200-hand pilot overstated the tight control's effect (−34 against about −10). Size from pilots with the
    effect's uncertainty, not just σ².
  - Joint power over four required results is well below per-test power.
- (This entry was recorded in Phase 3.2F: in 3.2E only the "To resume" line of the 3.2D entry was changed, because of
  a line-ending mismatch.)

---

2026-12-05: Phase 3.2D, statistical power and evaluator admission, from `b09f791` (statistics only; 0.9.3).

## Current state (checkpoint, Phase 3.2D)

- **Report:** `reports/PHASE_3_2D_STATISTICAL_VALIDATION.md`.
- **Tools:** `runCell(..., { duplicate })` and `v4-bench --duplicate`; suite `d32`; `sim/bot/d32-report.ts` (batch
  means K = 20, required hands, validity rule).
- **Verdict:**
  - Evaluator not admitted. Duplicate is correct but does not reduce paired-difference variance.
  - The Stage A stopping rule triggered. Stages B and C were not run.
- **Lessons:**
  - Duplicate rotation helps absolute results, not paired differences: pairing already removes card luck, and the
    strategy difference is correlated across a deck's rotations.
  - The paired differences are heavy-tailed (1% of hands carry 30-87% of the sum of squares). Size runs with a margin.
  - Run benchmark processes through a 4-slot queue (`xargs -P 4`). Launching one per job overshot the worker limit.

## To resume

(Phase 3.2E followed; see above.)

---

2026-12-05: Phase 3.2C, preflop evaluator validation, from `a9a6b4a` (tooling only; 0.9.3).

## Current state (checkpoint, Phase 3.2C)

- **Report:** `reports/PHASE_3_2C_EVALUATOR_VALIDATION.md`; generated tables in `reports/PHASE_3_2C_DIAGNOSTICS.md`.
- **Tools:**
  - `sim/bot/evaluator-diag.ts` (paired mechanism decomposition, family profiles, traces);
  - `sim/bot/c32-report.ts` (validity rule);
  - `sim/bot/live-tendencies.ts` (recorded-bundle aggregates, no identities).
- **Harness:** `opponentFor` (self-play seeded by slot), exported `rakedNet` (uncalled bet not raked), the
  `neg-call-raise` control, the `c32` suite, and `CellHooks` on `runCell`.
- **Verdict:** the evaluator cannot judge preflop calling changes; no cell passed the pre-registered validity rule.
- **Lessons:**
  - Check what a control actually changes, not what it is called: `neg-call-any` was mostly a limp-any-two control.
  - Opponents that rate hands against random holdings pay off postflop and reward loose entry. A "punisher" needs a
    continuing range that depends on the line.
  - A single seed's validity result is not enough: self-play swung from −275 to +45.
  - Module-level counters in benchmark factories break pairing. Seed by slot.

(Phase 3.2D followed; see above.)

---

2026-12-04/05: Phase 3.2B, raise-size-aware preflop candidate, from `c3f4a8c` (0.9.3; candidate not promoted).

## Current state (checkpoint, Phase 3.2B)

- **Report:** `reports/PHASE_3_2B_PREFLOP_IMPLEMENTATION.md`; benchmark tables `reports/PHASE_3_2B_BENCHMARK.md`.
- **Code:**
  - `PreflopCorrections.contextual` (off by default) in `src/bot/strategy/preflop.ts`;
  - helpers in `src/bot/strategy/preflop-contextual.ts` (`priceGate`, `enteringRange`, `rankInRange`);
  - additive context fields in `preflop-context.ts`;
  - `scaleRangeSmooth` / `narrowRangeTo` in `ranges/preflop-model.ts`, passed through `buildTable` (`rangeOpts`).
  - The reason code is in `decision.preflop.rule`, set only when the candidate decides.
- **Evaluation:** `sim/bot/v4-bench.ts --suite b32`, then `sim/bot/b32-report.ts`, which applies the pre-registered
  rule mechanically.
  - Development seeds 36036-36045 are used.
  - Held-out seeds 37036-37045 are unused (development gates failed).
- **Outcome:**
  - Gate 1 failed: `neg-call-any` was rewarded on the value-punisher pool.
  - Gate 2 failed: on the self-play cells the candidate was +10.4 ± 24.7, a lower bound below −10.
  - Gate 4 failed: 2 thrown decisions, now fixed.
  - The candidate is not promoted.
- **Lessons:**
  - The value-punisher pools still reward loose calling. Version 2 self-play is the only pool here that punishes it.
    Judge any preflop calling change there, or on a pool that first passes the negative-control gate.
  - A fold-leaning change loses against passive pools, by design. Whether real large-open tables are like them is
    the open question (what 5-10bb opens contain).
  - Derived sizes need a floor. "Open minus 1bb per limper" reached 0 after a small raise over four limpers.
  - A heredoc containing many backticks breaks the Bash tool here. Write patch scripts to the scratchpad with the
    file tool instead.

(Phase 3.2C followed; see above.)

---

2026-12-04: Phase 3.2A, preflop range architecture, coverage and raise-size audit, from `f3fca23` (audit only; 0.9.3).

## Checkpoint (Phase 3.2A)

- **Report:** `reports/PHASE_3_2A_PREFLOP_RANGE_AUDIT.md`. No production code changed.
- **Input:** `debug_bundles/poker-bot-debug-2026-11-29T06-22-38-767Z.json` (git-ignored). Hands 10, 22, 26 and 32 are
  anonymised in `tests/bot/fixtures/live-2026-11-29-preflop.json`; 44 identifiers were checked, none present.
- **Tools:**
  - `sim/bot/preflop-size-sweep.ts`: the shipped engine's answer while one variable changes (open size, seat,
    depth, callers, table size);
  - `sim/bot/opponent-profile-diag.ts`: what a benchmark pool does (squeezes, leads, showdowns, what a Hero call
    earns);
  - `sim/bot/preflop-consistency.ts` reused with `--fixture`.
- **Tests:** `tests/bot/preflop-audit-32a.test.ts` (19). The `DEFECT A`-`F` tests pin today's behaviour; Phase 3.2B
  should flip them deliberately, one flag at a time.
- **Seeds:** 35100 (valuations) and 35200 (pool diagnostic) used. 36000+ (3.2B dev) and 37000+ (3.2B held-out) are
  reserved and not run.
- **Lessons:**
  - To reproduce a live preflop decision, replay the session's earlier hands into one agent (`observeHand`). Opponent
    reads change band widths, and the stored decisions hold no profiles.
  - The decision basis in a bundle contains real player names; quote it only through the anonymised fixture.
  - Live opens are large (median 5-8bb); the charts and the opponent model assume 2.5-3bb.

(Phase 3.2B followed; see above.)

---

2026-11-27: Phase 3.1c, preflop decision consistency, from `19c2ed0` (strategy unchanged; 0.9.3).

## Current state (checkpoint, Phase 3.1c)

- **Report:** `reports/PHASE_3_1C_PREFLOP_DECISION_CONSISTENCY.md`.
- **Tools:**
  - `sim/bot/preflop-consistency.ts` prints the reconstructed context, the engine's decision and ranges, and
    continuation values per candidate (opponents' cards drawn from the engine's ranges or the strongest half,
    opponent families, Hero continues with v2). `--hero` swaps in control hands;
  - `sim/bot/reference.ts` gains `allowPreflop` and `rake` (both off by default);
  - `sim/bot/v4-bench.ts` gains suite `c31`, engines `v2-price` and `neg-loose-call`, cells `cells31c()` (punisher
    and self-play pools, appended so pre-registered indices are unchanged), and counts of price-blind decisions and
    changed decisions.
- **Candidate:** `PreflopCorrections.priceAware` in `src/bot/strategy/preflop.ts`, off by default and not adopted.
- **Opponent:** `valuePunisherPolicy` in `PUNISHER_FACTORIES` (`src/bot/sim/independent.ts`), revision 3. Three
  revisions, and none punishes loose calling.
- **Seeds:** dev 33000 + cell index; valuations 33500 / 33600; held-out 34000 + cell index, run once (spent).
- **Tests:** `tests/bot/preflop-consistency-31c.test.ts` (19).
- **Verified:** full suite **1,301 / 1,301** (97 files, `npx vitest run --maxWorkers=4 --minWorkers=1`), including the 19 new tests; type-check (`tsc --noEmit`, `npm run typecheck:tools`), lint (0 errors), production build: pass; Chromium, built extension, stand-in table, one at a time: `bot:e2e` 24/24, `bot:e2e:recommend` 32/32, `bot:e2e:exec` 28/28, `bot:e2e:dashboard` 40/40, `e2e-v3` 27/27 (same counts as 0.9.3). Not run on live PokerNow.
- **Lesson:** the rule-based simulator opponents give up too easily after the flop. Loose calling beats them, and
  calling a small 3-bet "profits" even with 72o. Do not read rollout values against them as evidence about hand
  selection; check a control hand and a stronger-range variant every time.

## To resume

Only on instruction: Phase 3.2 (sourced continuing ranges for the two price-blind branches; a punishing opponent that
actually punishes loose calls, roadmap §1.2 item 1).

---

2026-11-26: Phase 3.1b, live execution and tracking reliability (0.9.3), from `74bcad0`.

## Current state (checkpoint, v0.9.3)

- **Report:** `reports/PHASE_3_1B_RELIABILITY.md`.
- **D1, background throttling:**
  - `scheduler.ts` `waitFor` / `verdict` (expiry on the monotonic clock: `LATE_TOLERANCE_MS`, `UNRELIABLE_START_MS`,
    `CLOCK_JUMP_MS`);
  - the controller's loop-gap measurement (`LOOP_GAP_MS`), the executor `guard`, `onTime` before a bet submit, and
    `deps.loadSettings` after delayed timers;
  - `LiveState.timing` and the warning.
- **D2:** engine `extraPosts` (`post-live`, `post-dead`), tracker `reentryPosts`, and `rebuild.ts`. Fixture
  `tests/bot/fixtures/live-2026-11-21-h45.json`, anonymised; made with a throwaway script from the private bundle.
- **D3/D4/D5:** the controller's `acted` set, attempt ids in the scheduler, and `DecisionRecord.lifecycle` (schema 2).
  Manual clicks come from `PokerNowDom.userActionOf` (real clicks only).
- **Tests:** `tests/bot/reliability-31b.test.ts` (28).
- **Replay check across the 7 private bundles:** a throwaway script fed every recorded frame to `HandTracker` and
  counted valid / invalid / not-observed hands and hands with entry posts. Before → after: valid 483 → 484, invalid
  unchanged. Use the same method to check any future tracker rule.
- **Verified:**
  - full suite **1,282 / 1,282** (96 files, `npx vitest run --maxWorkers=4 --minWorkers=1`), including the 28 new tests;
  - type-check (`tsc --noEmit`, `npm run typecheck:tools`), lint (0 errors), production build: pass;
  - Chromium, built extension, stand-in table, one at a time: `bot:e2e` 24/24, `bot:e2e:recommend` 32/32,
    `e2e-v3` 27/27, `bot:e2e:exec` 28/28, `bot:e2e:dashboard` 40/40 (same counts as 0.9.2). Not run on live PokerNow.

## To resume

Only on instruction: roadmap §1.3 item 1 (a pot-odds floor judged in the harness), or Phase 3.2. Before a live test,
keep the table tab visible; the dashboard says when it is not.

---

2026-11-21, third part: live session forensic audit (documents only), from `1905518`.

## Current state (checkpoint, forensic audit)

- **Report:** `reports/LIVE_SESSION_FORENSIC_AUDIT_2026_11_21.md`. The bundle
  `debug_bundles/poker-bot-debug-2026-11-21T20-16-26-506Z.json` stays git-ignored.
- **Tools:** the existing `sim/bot/audit-bundle.ts` and `audit-hand.ts`, plus scratch scripts (not committed). The
  scratch scripts:
  - re-run the current engine at every recorded Hero point (123 of 125 live recommendations reproduced);
  - compute equity against the engine's own villain ranges (`buildTable` + `multiwayEquity`);
  - detect 1-second-grid frame cadence (background throttling).
- **How to tell bot actions from outside actions:** an executed action always has a decision record with
  `execution`. A Hero action without one was not sent by the executor.
- **Not changed:** strategy, timing, permissions and engines.

## To resume

Only on instruction: 3.1b reliability fixes D1, D2, D4, D5, then the pot-odds floor in the harness (roadmap §1.3).

---

2026-11-21, second part: Phase 3.1 and timing modes (0.9.2), from `c256433`.

## Current state (checkpoint, v0.9.2)

- **Preflop classification:** `src/bot/strategy/preflop-context.ts`. Every preflop `Decision` has
  `preflop: {situation, source, context}`.
- **Offline options:** `AgentOptions.preflopCorrections` (`precedence: 'documented'`, `consistentOpener`,
  `chartSizes`). Not used by the extension; not adopted (benchmark not better).
- **Library:** `defaultLibrary(precedence)`; Greenline spots carry `conditional` and RFI `sizing`; the size faced is
  stated as a departure.
- **Harness:** `npx tsx sim/bot/v4-bench.ts --suite main|ablation|negative|smoke`. Seeds 32000+ are development; final
  41000–41999 are reserved and unrun. Results are in `reports/phase31-bench-*.{md,jsonl}`.
- **Coverage:** `npx tsx sim/bot/v4-baseline.ts coverage [--corrected]` → `reports/phase31-coverage-{before,after}.md`.
- **Timing:** `Settings.timingMode` ('random' default | 'instant'), migration in `records.ts` `timingFields`,
  `ActionScheduler.replan`.
- **Verified:** suite 1,254 / 1,254; Chromium 24 / 32 / 27 / 40 / 28; type-check, lint, build. Vitest now needs
  `--maxWorkers=4 --minWorkers=1`.

## To resume

Phase 3.2 only on instruction: roadmap §1.2 (strengthen the opponent pool first; licensed or computed preflop data).

---

2026-11-21: Phase 3.0, v4 audit, research and architecture, from commit `bf8bf21` (v0.9.1). Documents only plus one
measurement script; no strategy or extension code changed. The 0.9.1 log is in git history at `bf8bf21`.

## Current state (checkpoint, Phase 3.0)

- **Deliverables:** `docs/bot/V4_PREFLOP_ARCHITECTURE_AUDIT.md`, `docs/bot/V4_HERO_IMAGE_AND_EXPLOITATION.md`,
  `docs/bot/V4_IMPLEMENTATION_ROADMAP.md`, `reports/V4_BASELINE_AND_GAPS.md`; raw measurements in
  `reports/v4-*-2026-11-21.md`.
- **Measurement tool:** `sim/bot/v4-baseline.ts` (`coverage` 8 s, `widths` 35 s, `hero --hands 3000` 3 min,
  `hero --v3 --hu-only --hands 3000` 2.5 min; one process at a time, no memory problems). Audit seeds 31000-31002.
- **Main findings:** see the checkpoint in PROJECT_PROGRESS.md and the ranked list in reports/V4_BASELINE_AND_GAPS.md §5.
- **Checks run:** `npm run typecheck:tools` passes; `npx eslint sim/bot/v4-baseline.ts` 0 errors (29 `no-console`
  warnings, as in the other tools); `npx vitest run tests/bot/engine.test.ts tests/bot/library.test.ts --maxWorkers=4
  --minWorkers=1` 56 / 56 (positions and library; a two-file run needs `--minWorkers=1`, otherwise vitest rejects the
  thread options). The full suite was not rerun: no file under `src/` changed since the verified 1,211 / 1,211 run of
  0.9.1.

## To resume

Phase 3.1 (coverage + evaluation harness) only on instruction: docs/bot/V4_IMPLEMENTATION_ROADMAP.md §1.

## Rules kept

No strategy algorithm, model, default or setting changed; v2 default; v3 experimental; no retraining or large
benchmark; nothing uploaded; no claim that v4 will be stronger.

---

2026-11-19, second part: authorised execution for experimental version 3 and action scheduling (0.9.1), from commit
`00c7157` (v0.9.0). The v0.9.0 log is in git history at `00c7157`.

## Current state (checkpoint, v0.9.1)

- **Gate:** `executionStatus()` / `mayAct()` in `src/bot/ext/records.ts`: autonomous mode, no emergency stop, organiser
  confirmation, table authorised, and with v3 selected the separate `v3ExecutionOptIn` (default false, cleared without
  the confirmation). Checked on every read, again just before the click, and by the executor's re-validation.
- **Scheduler:** `src/bot/ext/scheduler.ts`; settings `randomDelay`, `minDelayMs` (4 s), `maxDelayMs` (20 s),
  `deadlineMarginMs` (3 s), `assumedClockMs` (20 s). Replaces `minThinkMs` / `maxThinkMs`.
- **Tests:** `tests/bot/scheduler.test.ts` (18, all 15 requested cases); e2e `npm run bot:e2e:exec` (23/23, stand-in
  table, real time). The stand-in table takes `clock=<s>`.
- **Verified** (reports/RELEASE_0.9.1.md): full suite 1,211 / 1,211 with `--maxWorkers=4`; Chromium 24/24, 32/32,
  27/27, 23/23; type-check, lint, build. Run the suite with `--maxWorkers=4` on this machine (the default worker
  count ran it out of memory once). Not done: a live PokerNow session.

## To resume

1. `npx vitest run --maxWorkers=4` (about 12 minutes; one process); `npm run build`; then one at a time `npm run bot:e2e`,
   `npm run bot:e2e:recommend`, `npx tsx sim/bot/e2e-v3.ts`, `npm run bot:e2e:exec`.
2. Live test on an organiser-authorised play-money table: see docs/bot/AUTHORISED_EXECUTION.md.

## Rules kept

No strategy algorithm changed; v2 default; v3 experimental and recommendation-only unless separately permitted;
table authorisation, emergency stop, legality and reconciliation checks intact; nothing uploaded.
