# Phase 3.2F: adaptive preflop opponent and evaluator validation

2026-12-05. Branch `autonomous-bot`, from `580b0e6`, the final Phase 3.2E commit (results). `08ce1b1` was only the
3.2E pre-registration. Version 0.9.3.

**Scope:** evaluator development only.
- No change to v1, v2, v3, `contextual`, `priceAware`, the extension, execution, permissions or defaults.
- The new opponent lives in the simulator (`src/bot/sim/adaptive.ts`); no production code imports it.
- `contextual` was **not** run and played no part in any choice below.

## 0. Verdict

*(Written after the pilot; see §9.)*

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
