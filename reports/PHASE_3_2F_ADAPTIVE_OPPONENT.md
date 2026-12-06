# Phase 3.2F: adaptive preflop opponent and evaluator validation

2026-12-05. Branch `autonomous-bot`, from `580b0e6`, the final Phase 3.2E commit (results). `08ce1b1` was only the
3.2E pre-registration. Version 0.9.3.

**Scope:** evaluator development only.
- No change to v1, v2, v3, `contextual`, `priceAware`, the extension, execution, permissions or defaults.
- The new opponent lives in the simulator (`src/bot/sim/adaptive.ts`); no production code imports it.
- `contextual` was **not** run and played no part in any choice below.

## 0. Verdict

**The opponent works as specified and plays sensibly, but it does not make over-tight play materially easier to
detect. A formal admission test in this environment is not justified on the pilot's evidence.**

- **Exploits observable over-folding:** yes.
  - Every adaptive opponent flagged the `neg-nit` Hero as credibly over-folding after 67 hands (16 folds in 16
    eligible chances).
  - They then made 135 steals credited to it in 3,000 hands.
  - The `neg-call-raise` Hero (0% fold to opens) was never stolen from, and nor was anyone at that table.
  - Against a v2 Hero there were 20 overrides in 3,000 hands (0.13 per 100 hands per opponent).
- **Mechanically valid:** no illegal decisions, chip conservation in every hand, identical deals across engines,
  v2 unchanged. 11 deterministic tests pass.
- **Little effect:** on identical deals, the adaptive table cost `neg-nit` **3.2 ± 1.3bb/100** more than plain
  self-play.
  - Stealing can take only the nit's blinds, and version 2 already opens 43-46% from the button and the small blind.
  - With the tight control's cost against self-play at about 10bb/100 (3.2E), the projected difference is about
    13bb/100. That needs about 60,000-80,000 hands per engine per range: only modestly fewer than plain self-play's
    roughly 100,000.
- **One design weakness found:** the "credible" rule has no minimum effect size. With hundreds of observations it
  also flags players who fold only slightly more than the pool (e.g. 84% against the 81% prior). Its practical effect
  in the pilot was small. It was not changed after seeing the pilot (§8).

## 1. Frozen adaptive opponent specification

`adaptivePolicy` (`src/bot/sim/adaptive.ts`, parameters in `ADAPTIVE_SPEC`) is the **version 2 bot, unchanged**,
with the same seed per table slot as the 3.2E self-play opponents (`500 + slot`) and 150 postflop samples.
- Version 2 decides first, every time.
- **Only two preflop overrides** may replace its action. All other preflop spots and all postflop play are version 2.

| Item | Specification |
|---|---|
| **Initial population priors** | Folding to a single open: big blind **0.57**, any other defender **0.81**. Opener folding to a 3-bet: **0.54**. These are the version 2 pool's own rates, measured by the opponent's own opportunity definition in a v2-only calibration run (seed 43101, 3,000 hands; §3). |
| **Per-seat observable statistics** | For every other player, keyed by the public player id: (1) fold-to-open, eligible only at the player's first voluntary preflop decision facing exactly one raise, with no limper before the raise and no caller after it; split into big blind and other seats; (2) fold-to-3-bet, eligible only at the opener's first decision after a 3-bet. Built in `observe()` from the public action sequence of completed hands. |
| **Sample-size requirements** | Fold-to-open: at least 15 eligible opportunities. Fold-to-3-bet: at least 10. Below that, the player is never treated as an over-folder. |
| **Shrinkage** | Beta prior at the population mean with strength 20 (fold-to-open) or 10 (fold-to-3-bet) pseudo-opportunities. Posterior mean and lower one-sided 95% bound (normal approximation). |
| **"Credibly over-folding"** | Enough opportunities **and** a lower 95% bound above the population prior. |
| **Conservative fold estimate** | A credible over-folder counts at its lower bound. Every other player counts at min(posterior mean, prior), so a player is never credited with folding more than the population without evidence. A sticky player counts at their (low) posterior mean. |
| **Position-dependent stealing** | Only from CO, BTN and SB (6-max chart positions), in an unopened pot with no limpers, at Hero's first decision, when version 2 folds. Never from UTG or MP. |
| **Response to folds facing opens** | Steal if at least one player behind is credibly over-folding and the steal's conservative EV is above 0.1bb (below). The fold probability is the **product over every player still behind**, each with their own estimate. |
| **Response to folds facing 3-bets** | Facing a single open (no limper, no caller), at Hero's first decision, when version 2 folds or calls: 3-bet if the opener is credibly over-folding to 3-bets and the EV test passes. The fold probability is the opener's times every player still behind (their fold-to-open estimate). |
| **EV test** | EV = P·pot − (1 − P)·risk·c, with c = 0.55 + 0.45 × hand percentile (0 = best). A called or re-raised steal costs a weak hand most of its risk and a good hand about half. This is a coarse, documented model, not a solver. |
| **Value and bluff components** | Version 2's own opens and 3-bets (its value and bluff ranges) are untouched. Added actions are ordered by hand strength: if a hand is added, every stronger hand under the cap is too (tested). |
| **Raise sizing** | Opens 2.5bb (CO, BTN) or 3bb (SB). 3-bets 3× the open in position, 4× out of position (blinds). Clamped to the legal range. |
| **Effective-stack constraints** | No adaptive steal below 15bb effective, and no adaptive 3-bet below 40bb. No override that would be an all-in. |
| **Adaptation speed** | Set by the prior strength and minimum counts. A 97% folder becomes credible after 15-16 eligible opportunities; a 90% folder in a non-blind seat after about 44. |
| **Exploration vs exploitation** | No exploration. Observations come from the table's normal play: every open by anyone creates fold-to-open opportunities for the players behind. Exploitation starts only with credible evidence. No random draws are added; version 2 keeps its own seeded randomness. |
| **Maximum deviation** | Only fold → open (steal) and fold/call → 3-bet. Added hands are capped by percentile: steals CO ≤ 45%, BTN ≤ 70%, SB ≤ 85% of hands; added 3-bets ≤ the top 40%. No 4-bet or postflop change. With no credible over-folder at the table, the policy equals version 2 exactly. |

**How the steal range widens with a big blind's record** (everyone else unknown, i.e. at the prior). The figures are
the widest hand percentile the policy will open when version 2 folds:

| Big blind's record facing opens | Posterior mean / lower bound | SB | BTN | CO |
|---|---|---|---|---|
| no history | 0.570 / – | none | none | none |
| 19 folds in 20 | 0.760 / 0.650 | 85% | 7% | none |
| 29 / 30 | 0.808 / 0.717 | 85% | 41% | none |
| 48 / 50 | 0.849 / 0.779 | 85% | 70% | none |
| 97 / 100 | 0.903 / 0.859 | 85% | 70% | 30% |
| 70 / 100 (mild over-folding) | 0.678 / 0.608 | 63% | none | none |
| 171 / 300 (exactly the prior) | 0.570 / 0.525 | none | none | none |

## 2. Data available to the opponent at each decision

- **Version 2's own view:** the public hand state, its own two cards, the legal actions, and its own seeded
  randomness. Version 2's existing opponent model also observes completed hands, unchanged.
- **The adaptive part reads only:**
  - the public hand state at the decision: seats, public ids, positions, stacks, commitments, the action sequence,
    the board dealt so far;
  - its own cards;
  - the legal actions;
  - version 2's chosen action;
  - its profiles.
- **Profiles are updated only after a hand completes,** from the public action sequence. Showdown reveals are passed to
  `observe()` but ignored: a test shows identical profiles with and without them.
- **It cannot see:** other players' hole cards, the deck, future board cards, the program behind a seat or its name.
  The table passes none of these.
  - The measured seat has the same public id (`hero`) whatever engine runs it.
  - Only its actions can distinguish `neg-nit` from v2.

## 3. Parameter choices and justification

Every parameter was fixed before any run with a negative control in the adaptive cell. None was chosen from control
or candidate performance.
- **Priors:** from the v2-only calibration run. Seed 43101, cell `b-six-self-100`, Hero = v2, 3,000 hands, counted with
  `preflopOpportunities`:

  | Statistic | Count | Rate |
  |---|---|---|
  | Fold to open, big blind | 964 / 1,700 | 0.567 |
  | Fold to open, other | 3,669 / 4,509 | 0.814 |
  | Fold to 3-bet | 566 / 1,049 | 0.540 |

  These were rounded to 0.57, 0.81 and 0.54.
  - Using the pool's own rates means that against ordinary (v2) players the policy finds nothing to exploit, apart
    from the 5% false-alarm rate of a one-sided bound.
  - The same run gave v2's first-in raise rates: UTG 15%, MP 19%, CO 28%, BTN 46%, SB 43%.
- **Prior strength 20 / 10, minimum 15 / 10, 95% bound:** these are conventional choices that make three folds in
  three chances worth nothing and need clear evidence. A 97% folder is recognised after 15-16 opportunities, about
  one to two orbits of opens in a six-handed game.
- **Steal positions and caps:** the late positions are where stealing is standard. The caps are wider than v2's own
  first-in rates (28% / 46% / 43%) but below any-two-cards, so ordinary hand strength still matters.
- **Sizes:** 2.5-3bb opens and 3×/4× 3-bets are the conventional sizes for 100bb six-handed play.
- **EV margin 0.1bb, cost model c:** coarse by design. The margin and the lower-bound fold estimate both err towards not
  deviating.

## 4. Deterministic tests

`tests/bot/adaptive-32f.test.ts`: 11 tests, all pass.

| Situation | Test |
|---|---|
| A. No history | No override in any position, for any of the 169 hand classes; the fold estimate equals the prior. |
| B. Three folds in three | Not credible; estimate held at the prior; no steal from SB or BTN. |
| C. Significant over-folding | A big blind folding 38 of 40 widens SB and BTN stealing. Added hands lie within the caps and are monotone in strength. |
| D. Normal folding | 300 opportunities at exactly the prior rates: no steal from CO, BTN or SB. |
| E. Sticky players | 30% / 20% folders are never stolen from; an opener folding 20% to 3-bets is never 3-bet light. |
| F. Several players behind | A sticky small blind cancels a big-blind over-folder for a button steal. A folding small blind widens it. |
| G. Position | Never from UTG or MP. Steal ranges CO ≤ BTN ≤ SB. No override at 12bb effective. 3-bet sizing 4× out of position; added 3-bets within the cap. |
| H. Reproducibility | Two 240-hand sessions with identical seeds give identical action sequences. |
| I. Information integrity | Policy views contain no program label, deck or hole cards. Profiles are identical with or without showdown reveals. The opportunity extraction is checked on a known hand. |
| J. Legal actions | No illegal action in either session, deep or 12bb; no override at 12bb. In a table with three always-folding players, steals happen and are credited only to them. |

## 5. Pilot registration (written before the pilot)

**Stage B pilot, seed 43201, 3,000 ordinary paired hands per engine.** Engines v2, `neg-call-raise`, `neg-nit`.
- Cell `b-six-adapt-100`: five adaptive opponents.
- Also the same seed in `b-six-self-100`, as the non-adaptive reference.
- Development only. **No admission claim is made from the pilot,** and no parameter is changed after it.

**Mechanical validity** (all required):
- no illegal decisions;
- every hand's nets sum to zero;
- identical deal fingerprints across engines within a cell;
- v2 changes no decision.

**Behavioural credibility** (all required, fixed now):
1. **Ordinary players.** With Hero = v2, the adaptive opponents' overrides average **at most 1 per 100 hands per
   opponent**. These are false alarms against v2-like players.
2. **Sticky Hero.** With Hero = `neg-call-raise`, no override is credited to Hero.
3. **Over-folding Hero.** With Hero = `neg-nit`:
   - every adaptive opponent flags Hero as credibly over-folding within the first 1,000 hands;
   - overrides credited to Hero exceed those credited to the other players.

If any condition fails, the opponent is not justified. The blocker is reported and Stage C is not done.

**Stage C (only if Stage B passes):** a sample-size estimate for a formal two-range admission test. It uses the pilot's
paired-difference variance and effect estimates, with their uncertainty. **No admission seed is run in this phase.**

## 6. Adaptation behaviour and pilot results

Seed 43201, 3,000 ordinary paired hands per engine, run through a four-slot queue
(`npx tsx sim/bot/f32-pilot.ts run ...`, then `report`). Compact aggregates:
[PHASE_3_2F_PILOT_AGGREGATES.json](PHASE_3_2F_PILOT_AGGREGATES.json). The per-deal series stayed in scratch.

**Mechanical validity (all pass):**
- illegal decisions 0 in all six runs;
- accounting errors 0;
- one deal-fingerprint hash (`2d3d1a3f2761e232`) for all six runs, so both cells and all engines saw identical deals;
- v2 changed no decision.

**Adaptation by Hero type** (adaptive cell):

| Hero | Hero's observed fold-to-open | Opponents flag Hero (hand, opportunities, folds) | Steals / steal spots (all opponents) | Added 3-bets | Overrides credited to Hero | to other players |
|---|---|---|---|---|---|---|
| v2 (normal) | 79% (n = 1,042) | all five at hand 272 (62 / 70) | 20 / 6,123 | 0 | 4 | 16 |
| `neg-call-raise` (sticky) | 0% (n = 1,039) | never | 0 / 6,123 | 0 | 0 | 0 |
| `neg-nit` (over-folder) | 96% (n = 1,093) | all five at hand 67 (16 / 16) | 155 / 6,421 | 0 | 135 | 129 |

**Pre-registered behavioural criteria (§5):**
1. **Ordinary players:** 20 overrides over 5 × 3,000 opponent-hands = 0.13 per 100 hands per opponent, under the
   limit of 1. **Pass.**
2. **Sticky Hero:** 0 overrides credited to `neg-call-raise`. **Pass.**
3. **Over-folding Hero:** all opponents flagged it within 67 hands, and 135 overrides were credited to Hero against 129
   to others. **Pass, narrowly** (see below).

**Why other players were credited too:**
- An override can be credited to several players: every credible over-folder behind is credited.
- Some v2 opponents were flagged as well, because the rule has no minimum effect size.
  - The v2 opponents fold more often to opens at a table with a nit (they face its very strong opens), and their
    fold-to-open is pooled over openers.
  - Example from the v2-Hero run: Hero folded 626 of 744 non-blind opens (84%) against the prior of 81%. With
    n = 744 the lower bound (0.818) clears the prior.
- At these sizes the EV test keeps the consequences small (20 overrides against v2 in 3,000 hands). It is still a
  weakness: the opponent reacts to statistically real but trivial over-folding.

**No added 3-bets occurred in any run.** No opener was credibly over-folding to 3-bets:
- the nit never folds a raised hand;
- v2 folds about 54% to 3-bets, which is the prior.

**Representative traces** (seed 43201, Hero = `neg-nit`, first 400 hands; public actions plus the opener's cards,
printed after the hand):

| Hand | Preflop action | Opener's hand | Hero |
|---|---|---|---|
| d142 | folds to SB, SB raises 3bb, BB (Hero) folds | 85o | −1bb |
| d208 | folds to SB, SB raises 3bb, BB (Hero) folds | K5o | −1bb |
| d246 | folds to SB (Hero on BTN folds), SB raises 3bb, BB (a v2 opponent) calls | K6o | 0 |
| d250 | folds to BTN, BTN raises 2.5bb, SB folds, BB (Hero) folds | K5o | −1bb |
| d310 | folds to BTN, BTN raises 2.5bb, SB folds, BB (Hero) folds | Q3o | −1bb |

These are the intended exploits: weak hands opened into a big blind that folds about 96%. Hand d246 is a steal
credited to a v2 opponent flagged by the weakness above; it was called.

**Results** (bb/100; batch means with 20 batches of 150 hands; iid intervals for the levels):

| Cell | v2 | `neg-call-raise` | `neg-nit` | Δ loose (upper bound) | Δ tight (upper bound) |
|---|---|---|---|---|---|
| adaptive (`b-six-adapt-100`) | +6.4 ± 34.6 | −66.2 ± 80.3 | −4.6 ± 21.4 | −72.6 ± 62.7 (−9.9) | −11.0 ± 44.0 (+33.0) |
| plain self-play (`b-six-self-100`) | +12.2 ± 34.6 | −66.2 ± 80.3 | −1.4 ± 21.3 | −78.4 ± 59.7 (−18.7) | −13.7 ± 42.5 (+28.8) |

**The adaptation effect on identical deals** (adaptive cell minus plain cell, same engine, paired by deal):
- `neg-nit`: **−3.2 ± 1.3bb/100.** Only 82 of 3,000 deals differ: the nit's own play is fixed, so only its
  opponents' changes move its result.
- v2: −5.8 ± 16.0 (53 deals differ). Noise: the few overrides change later hands through the opponents' memories.
- `neg-call-raise`: identical. With no override at its table, both cells produced the same hash.
- Relative to v2, the tight control's extra loss is +2.7 ± 15.7: not distinguishable from 0 at this size.

## 7. Estimated statistical power and required sample size (Stage C)

The pilot's per-hand variances of the paired differences are 466 (loose) and 94 (tight); 3.2E measured 462-466 and
108-116. The adaptive environment does not change them.

The tight control's expected Δ in the adaptive cell is about −10 (3.2E, SE 5) plus −3 (adaptation), so about
**−13bb/100**, plausibly −5 to −20. Hands per engine per range for the pre-registered rule (batch means, t(19)):

| σ² | Δ = 10 | Δ = 13 | Δ = 20 |
|---|---|---|---|
| 94, 80% power | 82,000 | 48,500 | 20,500 |
| 116, 80% power | 101,000 | 59,900 | 25,300 |
| 116, 90% power (for two ranges) | 136,000 | 80,300 | 33,900 |

**Admission** needs both ranges and both controls significant. A design with about 90% per-range tight-control power
at Δ = 13 needs **about 80,000 hands per engine per range**.
- **Pilot speed under four processes:** 128 ms per hand (`neg-call-raise`), 59 (v2), 54 (`neg-nit`).
- **Wall time:** that is about 3 hours per range for the slowest engine; about 4 hours for both ranges under four
  workers.
- **Loose control:** detected with ample power at that size.

## 8. Methodological weaknesses

1. **No minimum effect size in "credible":** a lower bound just above the prior flags trivial over-folding once n is
   large. It was frozen before the pilot and not changed. A future version should require the lower bound to exceed
   the prior by a margin (e.g. 0.05). That needs a new freeze and pilot.
2. **Fold-to-open is pooled over openers and positions** (big blind vs other only). A player who folds a lot to a
   nit's opens looks like a general over-folder.
3. **The EV model is coarse:** a fixed cost fraction by hand percentile, with no postflop realisation or position.
4. **Preflop-only exploitation has a structural ceiling against a nit.** Only its blinds are at stake. The pilot
   measured about 3bb/100. Over-folding postflop is not targeted.
5. **Shared observations:** all adaptive opponents see the same public hands, so they flag the same players at the
   same moment. Their decisions are strongly correlated.
6. **The pilot is small** (3,000 hands, one seed). Its Δ intervals are wide; only the paired adaptation effect on the
   nit (−3.2 ± 1.3) is precise.
7. **Calibration** is on one 3,000-hand v2 run. The prior rates carry about ±0.01-0.015 sampling error, which directly
   moves the false-alarm rate (weakness 1).

## 9. Is a formal admission test justified?

**Not on this evidence.** The opponent is mechanically valid and behaviourally credible (all pilot criteria pass). But
the purpose of 3.2F was to make over-tight play detectable at a practical size, and it does not.
- It adds about 3bb/100 to the tight control's loss.
- The formal test would still need about 80,000 hands per engine per range, about 4 hours, compared with roughly
  100,000 in plain self-play.
- Running it would mostly re-measure a small effect.

## 10. Proposed Phase 3.2G experiment

**Recommended: a decision-level paired evaluator** instead of whole-session results.
- For each preflop decision where a strategy (a control or, later, a candidate) acts differently from v2, take the
  public state at that decision.
- Play out both actions many times with common random numbers: the same remaining deck and the same opponent seeds.
- Estimate the EV difference of that decision.
- **Why it is smaller:**
  - hands where the strategies agree contribute exactly zero;
  - opponent-memory divergence is removed;
  - the variance of each changed decision can be cut by more rollouts.
- **Validation:**
  - deterministic tests, including identical actions giving exactly 0 and a known dominated fold or call;
  - then the same two-control rule on two fresh development ranges (43301, 43401).
  - Each control must show a significantly negative EV per changed decision, with a per-hand rate computed from its
    change frequency.
- A pilot can be sized from a few hundred changed decisions per control.

**Alternative (no new code):**
- A formal admission run of `b-six-adapt-100`, pre-registered now with the §7 numbers: about 80,000 hands per engine
  per range on 43301 and 43401, about 4 hours.
- The decision rule is unchanged from 3.2E.
- Expected per-range power for the tight control is about 90% only if its true loss is about 13bb/100. Below that,
  failure is likely.

If the adaptive opponent is kept, any future revision should first add the minimum-effect margin (weakness 1) under a
new freeze and pilot. Seeds 43301 and 43401 stay unused until a separate instruction authorises a run.
