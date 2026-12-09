# Phase 3.3A: preflop strategy audit and range reconstruction plan

Status: **complete (2026-12-08). Audit and planning only.** No production strategy, range, default or extension
behaviour changed. `contextual` stays disabled and was only read and measured. No self-play or counterfactual
benchmark was used for any conclusion: the 3.2E / 3.2G evaluators are unqualified.

**Method.** Every number below comes from one of three places:
1. **Deterministic state enumeration** with the agent's own `decideSync` (fixed seed). Range widths are read from the
   decision's action frequencies and weighted over the 1,326 combos.
2. **The code.** Every decision path in `src/bot/strategy/preflop.ts` was read.
3. **Public references** (§2).

The one exception is a short self-play run: 600 Hero hands at 6-handed and 600 at 9-handed, 100bb, seeds 45107 and
45110. It only says how often each decision path occurs. Nothing is scored.

**Tool and tests:**
- `sim/bot/a33-preflop-audit.ts`:
  - `coverage`: 3,354 scripted states in 10 s;
  - `sensitivity`: 169-class widths, 30 s;
  - `frequency`.
- `tests/bot/preflop-audit-33a.test.ts`: 6 tests that pin the current behaviour this audit found, so Phase 3.3B has to
  change each one deliberately.
- Compact results: `reports/PHASE_3_3A_AUDIT_DATA.json`.

Earlier work this builds on: the 3.2A audit (`reports/PHASE_3_2A_PREFLOP_RANGE_AUDIT.md`, defects A-F) and 3.2B
(`contextual`, rejected).

---

## 1. Current architecture and coverage

### 1.1 Decision pathways (`decidePreflop`, first matching branch decides)

| Pathway | Source | Reads the raise size? | Reads stack depth? | Position / player count | Hero's earlier action tracked? | Opponent profiling |
|---|---|---|---|---|---|---|
| Facing an all-in, or a call ≥ 40% of the stack | **computed**: chip EV vs committed ranges | yes (exact price) | yes | yes | yes | ranges scaled by reads |
| Short stack ≤ 12bb, unopened | push/fold Nash (one player behind, SB) or heuristic jam band | n/a | yes | partly (multiplier per player behind) | – | no |
| Short stack ≤ 16bb, facing a raise | heuristic re-jam band; BB calls if price < 30% | BB only | yes | coarse | – | opener width via reads |
| Heads-up table | hand-encoded HU charts (`preflop-charts.ts`) | no | no | yes | yes (raise level) | no |
| Unopened (RFI) | Greenline 6-max chart by "players behind"; heuristic `openFraction` for seats with more than 5 behind | n/a | **no** (13bb-∞) | yes | – | no |
| Limpers before Hero | Greenline ISO chart (raises only) + heuristic over-limp | n/a | no | yes; UTG and full-ring early seats heuristic | – | no |
| BB option after limps | Greenline BB-ISO raises, otherwise check | n/a | no | – | – | no |
| Facing one raise (no callers) | vs-open chart (Greenline / Pekarstas) by Hero's and opener's "behind" | **no** (label only) | **no** | heads-up seats yes; full-ring early openers answered with the **6-max UTG chart** | limp-then-raise: same chart, with a note | light 3-bets vs a proven 3-bet over-folder |
| Facing a raise **with callers** | **heuristic band**, no chart in either pack | **no** | no | coarse (`openerF`) | – | via `openerF` (scaleRange defect C) |
| Hero opened, faces a 3-bet | vs-3bet chart (all 6-max pairs); otherwise band | no | no | yes | yes | no |
| Hero opened, faces a squeeze | vs-squeeze: **no data**, heads-up vs-3bet chart used | no | no | caller ignored | yes | no |
| Hero flatted, then faces a 3-bet | **4-bet top 2%, fold the rest** | no | no | – | **inconsistent** (98% of the flat range folds) | no |
| Cold facing a raise and a 3-bet | 4-bet top 2%, fold the rest | no | no | – | – | no |
| Hero 3-bet, faces a 4-bet | vs-4bet chart (partial; can come from the other pack) | no | no | partial | yes | no |
| After the branch: any raise to ≥ 45% of the stack | **commitment rule**: becomes all-in | – | yes | – | – | – |

Hero's earlier actions are tracked correctly as **state**: `heroRaiseLevel`, limped, flatted (`classifyPreflop`).
The problem is that most branches do not use that state to choose a **consistent** continuation range (§3.8).

Opponent profiling changes Hero's preflop decision in only four ways:
- the computed all-in branch;
- the band widths that read `openerF`;
- the evidence-gated light 3-bet exploit;
- opponent range scaling for everything downstream.

**Chart decisions never react to reads.**

### 1.2 Coverage by deterministic enumeration

The script places Hero in every seat. It builds every opener / caller / 3-bettor / 4-bettor combination for:
- 2-, 6-, 9- and 10-handed tables;
- 15, 25, 40, 60, 100 and 200bb;
- 8 situations.

Each state is played once with JTs (the source does not depend on the hand).

**Share of decision states decided by chart data at 100bb:**

| Situation | 6-max | 9-max | 10-max |
|---|---|---|---|
| Unopened | 5 / 5 | 5 / 8 | 5 / 9 |
| Limpers | 5 / 5 | 5 / 8 | 5 / 9 |
| Facing one open | 14 / 15 | 29 / 36 (15 of them answer an early opener with the **6-max UTG chart**) | 34 / 45 (20 nearest-seat) |
| **Facing an open with callers** | **0 / 10** | **0 / 28** | **0 / 36** |
| Hero opened, faces a 3-bet | 15 / 15 | 15 / 36 | 15 / 45 |
| **Hero flatted, then faces a 3-bet** | **0 / 10** | **0 / 28** | **0 / 36** |
| **Cold facing a raise and a 3-bet** | **0 / 10** | **0 / 28** | **0 / 36** |
| Hero 3-bet, faces a 4-bet | 13 / 15 | 28 / 36 | 33 / 45 |
| **All states** | **52 / 85 (61%)** | **82 / 208 (39%)** | **92 / 261 (35%)** |

**Stack depth:**
- Every chart is labelled 60-150bb, but it is used, with only a departure note, from 13bb (unopened) or 17bb
  (facing a raise) up to any depth.
- At 6-max and 25bb: 38 states use charts outside their depth, 21 use heuristics and 26 are computed all-in calls.
- At 2-handed, everything above 16bb is the hand-encoded HU chart, with no depth or size input.

**Weighted by how often each path occurs** (self-play, 100bb, 600 Hero hands per table):

| Table | Chart, all assumptions met | Chart used at another table size | Heuristic | Computed |
|---|---|---|---|---|
| 6-max | **90.8%** | – | 8.9% (mainly cold 3-bet spots, CO vs an HJ open) | 0.3% |
| 9-max | – | **54.3%** (6-max data mapped by players behind) | **45.7%** (early-seat opens, cold 3-bets, callers) | – |

- **The self-play weighting understates the gaps that matter live.** Version 2 opponents almost never flat-call
  (their charts 3-bet or fold), so multiway pots are rare in self-play.
- Live PokerNow play is the opposite. 3.2A §4.6: about **56% of live opens Hero faced were ≥ 5bb**, and the
  November 29 losses were both multiway calls.

### 1.3 Sensitivity (169 classes, combo-weighted continue %)

**Open size.** Six-max, 100bb, Hero in the big blind facing the button:

| Open size (bb) | 2 | 2.5 | 3 | 4 | 5 | 6 | 8 | 10 |
|---|---|---|---|---|---|---|---|---|
| v2 continue % (call + 3-bet) | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 | 53.2 |
| `contextual` continue % | 53.2 | 53.2 | 53.2 | **31.5** | 22.0 | 19.0 | 11.9 | 10.7 |

- **The same pattern holds in every pairing tested.** BB vs UTG: v2 24.9% at every size; `contextual` falls from
  24.9% at 3bb to 10.3% at 4bb.
- **BTN vs CO:** v2 3-bets 26.2% at every size; `contextual` falls from 26.2% at 3bb to 8.6% at 4bb.

**Callers.** Big blind vs a CO open, continue %:

| CO open | Heads-up | + BTN call | + BTN and SB call |
|---|---|---|---|
| 2.5bb, v2 | 32.7 | **49.6** | **54.8** |
| 4bb, v2 | 32.7 | 49.6 | 54.8 |
| 6bb, v2 | 32.7 | 49.6 | 54.8 |
| 2.5bb, `contextual` | 32.7 | 32.7 | 28.2 |
| 4bb, `contextual` | 19.8 | **10.3** | 8.4 |
| 6bb, `contextual` | 12.1 | 6.8 | 6.8 |

**Stack depth.** BTN vs a 2.5bb CO open, and UTG and BTN opening ranges, are **identical from 20bb to 200bb**:
- BTN 3-bets 26.2% at every depth;
- UTG opens 15.5% and BTN 44.8% at every depth.
- At 20bb, the BB's 13.9% 3-bet range becomes 13.9% all-ins through the commitment rule (3.2A defect F).

**Hero's earlier action:**

| Sequence | v2 | `contextual` |
|---|---|---|
| BTN opens (44.8%), SB calls, BB squeezes to 13bb: continue within the opening range | 41.4%, the same as against a heads-up 3-bet (the caller and the squeeze size are ignored) | **10.1%**, 4-bets only, no calls at all |
| BTN 3-bets a CO open (26.2%, Greenline), CO 4-bets: continue within the 3-bet range | 44.7%, answered by **Pekarstas** `BTN-vs-4bet-CO`, built for a 14.3% 3-bet range | same |
| 9-max, UTG opens 3bb, Hero in the HJ | flats only 0.2% (1 class), so flat-then-squeezed is rare at present | – |

---

## 2. Reference-source inventory

All sources were fetched 2026-12-08. **No exact solver frequency is copied into this repository or this report.**
Headline widths quoted are the figures the page itself prints.

| # | Source | URL | Kind | Format / table | Stack | Rake | Sizes stated | Use here |
|---|---|---|---|---|---|---|---|---|
| R1 | GTO Wizard blog, "How To Respond to Large Preflop Raises in Poker" (A. Brokos, 2025, updated 2026-10) | https://blog.gtowizard.com/how-to-respond-to-large-preflop-raises-in-poker/ | **equilibrium (solver)**, explained qualitatively | cash; CO open vs BTN / SB / BB | 125bb and 300bb | 10% capped at 2bb, no flop no drop; **and unraked** | CO opens 2x-7x, one size per sim | **Primary theory source** for size-aware responses (§3.1) |
| R2 | GTO Wizard, "Status and info about our solutions" | https://blog.gtowizard.com/status-and-info-about-our-solutions/ | equilibrium (solver library; paid app) | 6-max cash | 100bb | NL50 5% / 4bb cap; NL500 5% / 0.6bb cap | UTG / HJ 2x, CO 2.3x, BTN 2.5x, SB 3x; a 2.5x variant | Assumption reference only; the data is proprietary and not used |
| R3 | GTO Wizard blog, "How To Construct a Squeezing Range" | https://blog.gtowizard.com/how-to-construct-a-squeezing-range/ | equilibrium, qualitative | 6-max cash (NL500) | **40bb** | NL500 | CO min-open, BTN cold-call, BB squeeze | Squeezes are mostly value and **linear**; about 9.8% squeeze in the example; sized smaller relative to the pot; suited broadways squeeze 3-way (§3.4) |
| R4 | GTO Wizard blog, "How Stack Sizes Change Your Range" | https://blog.gtowizard.com/how-stack-sizes-change-your-range/ | equilibrium, qualitative | **MTT** | 100bb vs 50bb | MTT | – | Direction only: ranges change with depth. **Not cash** |
| R5 | RangeConverter, 6-max 100bb cash charts | https://rangeconverter.com/articles/poker-charts-6-max-100bb-no-limit-texas-holdem | solver, **simplified** (rounded to 50%) | 6-max online cash | 100bb | PokerStars 500z | RFI, vs RFI, vs 3-bet | Width cross-check: UTG 17.1%, BTN 41.5% RFI |
| R6 | RangeConverter, 9-max 100bb live cash charts | https://rangeconverter.com/articles/poker-charts-9-max-100bb-no-limit-texas-holdem | solver, simplified | **9-max live cash** | 100bb | not stated on the page | open 3bb | Full-ring cross-check: UTG 10.1, UTG1 11.4, MP 13.3, LJ 15.8, HJ 19.8, CO 25.6, SB 46.4% |
| R7 | Upswing Poker, online cash 6-max charts (Preflop Prodigy) | https://upswingpoker.com/charts/ | "solver-backed" **educational** | 6-max online; also 9-handed live and MTT | 100bb | not stated | UTG 2.2bb, BTN 2.5bb | Width cross-check: UTG 18.5%, BTN 43.1% |
| R8 | PokerCoaching (J. Little), preflop charts | https://pokercoaching.com/preflop-charts/ | educational ("GTO starting point") | **MTT** page; 100bb cash charts at pages.pokercoaching.com/100bb-charts | – | – | – | Not used: tournament |
| R9 | Greenline Poker, GreenCharts 2024-01 | https://greenlinepoker.com/greencharts/ | published chart, **solver origin not verifiable**; several pages opponent-conditional | 6-max cash | ~100bb | not stated in the transcription | open 3bb UTG / MP / SB, 2.5bb CO / BTN | **The shipped primary pack** (`greenline-gto.ts`); licence unknown; page 9 suspected mis-transcribed (3.2A S1) |
| R10 | "Pekarstas 6-max chart pack" | none known | unknown provenance | 6-max | ~100bb | – | – | Shipped secondary pack; origin and licence missing |
| R11 | Heads-up push/fold Nash (HoldemResources / SnapShove family) | cited in `pushfold-nash.ts` | equilibrium (published) | HU | ≤ 12bb | none | jam | Used with one player behind; **not re-verified in 3.3A** |

**Excluded or low-trust:** preflopwizard.app, acesolver.com, deepfold.co, pokerskill.com, poker-reflex.com and
similar aggregator pages. They state round "GTO" numbers (for example BB defends 35-40% vs a BTN open) without a
reproducible solver setup.

**Licensing.** GTO Wizard, RangeConverter full sims and Upswing app ranges are proprietary. Only their published
statements and headline widths are cited; nothing is scraped into code. Greenline's licence for the shipped
transcription is unknown (3.2A).

**Rake matters, and PokerNow is the unusual case.** R1 shows that rake mostly removes calling outside the big blind.
In unraked games, calling small raises is a large part of the equilibrium response. Hero's games are PokerNow tables,
usually unraked. Every 6-max reference above (R2, R5) is raked. A chart that 3-bets or folds outside the BB is
therefore a **rake-dependent** choice, not a universal truth.

---

## 3. Comparison findings

### 3.1 Calling large raises with weak offsuit hands: **confirmed defect** (3.2A A, B, D, E)

**What v2 does:**
- Heads-up, v2 continues exactly the same hands against a 2bb and a 10bb open (BB vs BTN: 53.2% at every size).
- It 3-bets 76s and 65s to 32bb against an 8bb open (pinned: AUDIT-1).
- With one caller, the BB switches to a band that calls **Q8o, K5o and A4o** against a 4bb or a 6bb CO open, although
  it folds them heads-up (AUDIT-2).

**What R1 says:** larger raises should be answered with **less calling**, "even if you think your opponent is not
adjusting their opening range", because the price is worse. The calling frequency falls most, and 3-betting falls
much less.

**Verdict:** v2 is size-blind by construction (the size only adds a label). **Confirmed implementation defect.**

### 3.2 Folding playable suited hands at favourable prices: **model-dependent**, and caused mainly by `contextual`

- Version 2 does not have this problem heads-up: it defends 53% in the BB.
- With callers, v2 *also* keeps 65s/76s inconsistent. Against UTG 2bb with three callers it folds 65s and 76s while
  calling Q8o and K5o: the band orders hands by raw all-in equity, not by multiway playability.
- `contextual` overcorrects:
  - Against a 4bb CO open with a button caller, the big blind gets about 3.2:1.
  - Even so, `contextual` folds 22, 76s, K7s, A5s and T9s. Its price gate prices realisation pessimistically and keeps
    the chart's 3-bets only for "value" hands.
- R3 and the multiway-pot heuristics in R1 and R3 point the other way: pairs and suited connectors keep value
  multiway at good prices.

**Verdict:** **strong strategic concern** about the `contextual` gate (Appendix A). The exact boundary is model-dependent, because
implied odds and rake are unmeasured.

### 3.3 Over-folding to raises with callers

- **v2 does not over-fold here; it over-calls** (49.6% → 54.8% as callers increase, wider than its own heads-up
  32.7%).
- **`contextual` over-folds:**
  - 10.3% with one caller against a 4bb open;
  - 3.0% in the 9-max BB vs a UTG 6bb open with one caller.
- **Neither engine has data** for this situation: 0 of 10 / 28 / 36 states in §1.2.

**Verdict:** the v2 band is a **confirmed defect** (wider than its own heads-up range, price-blind). The right width
is **insufficient evidence**: no public multiway cash chart with stated assumptions was found for these exact spots.

### 3.4 Overly conservative squeezes

- The v2 squeeze band is **value-only**: 3-bet top `0.3 × openerF × 0.85`, about 6.3% in the BB vs a CO 2.5bb open
  with a caller, against 10.1% heads-up.
- R3: a 40bb cash squeeze range was about 9.8% in its example, linear but including suited broadways three-way.
- The size of the gap depends on stack depth and rake, and the band is not a chart.

**Verdict:** **model-dependent**. A squeeze that is too narrow is plausible, but this is lower priority than the
calling defects.

### 3.5 Missing 9/10-handed positional coverage: **confirmed coverage gap**

**What is fine:**
- Full-ring opening widths from the heuristic are close to R6: v2 11.0 / 12.5 / 14.5 / 15.5 / 19.4 / 27.8 against
  R6's 10.1 / 11.4 / 13.3 / 15.8 / 19.8 / 25.6. They are within about 2 points per seat.

**What is not:**
- **Early openers.** A 9-handed button answers a UTG, UTG+1, MP and LJ open identically, with the 6-max UTG chart
  (11.3% 3-bets, no calls), while the opponent model gives those openers 11-15% ranges (AUDIT-5).
- **Hero's own early seats** have no vs-open data at all.
- **Heuristic share:** 45.7% of 9-max decisions are heuristic.

**Verdict:**
- The width problem is small.
- **Answering openers of very different strength the same way is a confirmed inconsistency.** The 3.1
  `consistentOpener` flag addresses it and is still off.

### 3.6 Reusing 100bb ranges at other depths: **confirmed defect at 17-40bb; strong concern deeper**

- Every range is identical from 20bb to 200bb (AUDIT-3).
- At 17-40bb, chart 3-bets become commitment all-ins (3.2A defect F).
- R1 (raked and unraked, 125 vs 300bb) shows the blinds 3-betting less and calling more when deep, and opening ranges
  changing with depth.
- R3 shows that 40bb cash ranges differ, with squeezes partly as shoves.

**Verdict:**
- 17-40bb: **confirmed defect** (undesigned jams).
- Over 150bb: **strong strategic concern**, with no data shipped to fix it.

### 3.7 Unusual preflop sizes: **confirmed defect**

Version 2 handles all of these through the same size-blind charts:
- min-raises;
- 4-10bb opens;
- 3-bets of 5× or more;
- squeezes to 13bb.

Hero's own 3-bet is 3-4× the raise faced, so 30-40bb against a 10bb open. R1 says a slightly smaller multiple is
correct against larger opens.

**Verdict:** confirmed for the response; **model-dependent** for Hero's own size.

### 3.8 Inconsistent decisions after Hero has entered: **confirmed defects**

- **Flat-call, then face a 3-bet:** "4-bet top 2%, fold the rest" folds about 98% of a range just entered, at any
  price.
  - At present it is rare, because v2 flats almost only from the big blind, which cannot then be squeezed.
- **Hero opens and is squeezed:** v2 uses the heads-up vs-3bet chart and ignores the caller and the squeeze size. It
  continues 41% of its opening range. `contextual` continues 10%, with no calls.
- **Cross-pack chain:** the BTN 3-bets 26.2% vs a CO open (Greenline, 3-bet or fold) and answers a 4-bet from a
  Pekarstas chart built for a 14.3% 3-bet range (AUDIT-4).
  - Separately, Greenline's 26.2% 3-bet with zero flats is suspected to be a transcription error (3.2A S1). R1 and
    Pekarstas both show a much narrower BTN 3-bet.
  - That suspicion is **insufficient evidence** until the source page is checked.

### 3.9 Things that are fine

- 6-max opening widths agree with R5 and R7: UTG 15.5% against 17.1-18.5%, BTN 44.8% against 41.5-43.1%.
- All-in calls are computed exactly.
- Hero's raise level and entry are classified correctly.
- Every decision states its source and departures.

---

## 4. Confirmed defects (each reproducible; pinned in `tests/bot/preflop-audit-33a.test.ts` or 3.2A)

| Id | Defect | Where | Evidence |
|---|---|---|---|
| **D1** | Facing-raise decisions ignore the open size (heads-up charts and bands) | `preflop.ts` vs-open branch (size only becomes a departure label, `library.ts` `find`) | AUDIT-1; §1.3; R1 |
| **D2** | Open-plus-callers band is price-blind and wider than the heads-up chart; it calls weak offsuit hands and folds suited connectors | `preflop.ts` band (`callW`, `openerF`) | AUDIT-2; 3.2A A / D |
| **D3** | 100bb chart raises become undesigned all-ins at 17-40bb (commitment rule) | commitment rule + 16bb short-stack limit | 3.2A F; §1.3 stack table |
| **D4** | Opponent range widening jumps (`scaleRange`) | `ranges/preflop-model.ts` | 3.2A C |
| **D5** | Flat-then-3-bet and cold-3-bet spots: "4-bet top 2%, fold the rest", whatever Hero's entering range or the price | `preflop.ts` raises = 2 fallback | §3.8 |
| **D6** | Facing a squeeze after opening: the heads-up vs-3bet chart is used, ignoring callers and size | `lookup('vs-squeeze')` returns nothing → vs-3bet chart | §1.3 |
| **D7** | Full-ring early openers answered with the 6-max UTG chart, inconsistent with the opener range the model uses | `library` nearest-seat fallback | AUDIT-5 |
| **D8** | Opponents' opening ranges ignore the open size | `opponentPreflopRange` | 3.2A E |

## 5. Strategic uncertainties

| Id | Question | Class | What would settle it |
|---|---|---|---|
| U1 | Is Greenline's BTN vs-open page (26% 3-bet, no flats) mis-transcribed? | insufficient evidence | Compare with the Greenline PDF page 9; until then treat it as suspect |
| U2 | How much should the BB call versus 4-10bb opens in **unraked** PokerNow games? | model-dependent | R1 gives the direction (fewer calls, 3-bets roughly stable); exact widths need an unraked solve or a licensed chart |
| U3 | Multiway cold-call / overcall widths at good prices (pairs, suited connectors) | model-dependent | Multiway solver data is not publicly available with stated assumptions |
| U4 | What 5-10bb live opens represent (stronger, or same range, bigger size) | insufficient evidence | Population showdown data (3.2A §6.2.1) |
| U5 | Deep-stack (> 150bb) adjustments | strong concern, no data | A deep-stack chart pack with stated assumptions |
| U6 | Squeeze width and size | model-dependent | R3 gives the shape (linear, value-heavy); the width depends on depth and rake |
| U7 | Hero's own sizes vs large opens, and Greenline's 3bb vs 2.5bb opens (`chartSizes`) | model-dependent | – |

## 6. Prioritised correction backlog

The ranking weighs how often the spot occurs live, how strong the evidence is and how big the error is. Each item is
an independent, flag-gated module, so it can be tested on its own. None needs the unqualified evaluators: the target
behaviour is defined by consistency rules and by R1 / R3 directions, and checked by deterministic tests.

**P1. Multiway continue range bounded by the heads-up range (fixes D2).**
- **States:** facing an open with ≥ 1 caller, Hero has not entered, effective stack > 16bb.
- **Rule:**
  - The continue set is a subset of the heads-up chart's continue set for the same Hero / opener seats.
  - Offsuit non-broadway hands outside the heads-up chart's 3-bet set are removed.
  - Pairs and suited hands in the heads-up continue set are kept as calls while the price is no worse than the
    heads-up chart's assumed price. Under P2 they are scaled like P2 beyond that.
  - 3-bets are value-only: the existing band, or the heads-up chart's 3-bets ∩ the top 12%.
  - No Monte Carlo gate.
- **Evidence:**
  - self-consistency;
  - R1 and R3: multiway favours pairs and suited hands, and squeezes are linear.
- **Tests:**
  - Q8o / K5o / A4o fold with callers at 2.5-6bb.
  - 22 / 76s / A5s / T9s call vs a CO 2.5bb open plus a caller.
  - The continue set with callers is never wider than heads-up, for every seat pair.
  - It is monotone in the number of callers, apart from pairs and suited hands.
- **Risk:**
  - Slightly too tight for offsuit broadways multiway.
  - Implied odds are unmeasured.
- **Observable effect:**
  - No more Q8o / K5o-type BB calls.
  - Multiway defence goes from about 50% to about 30%, mostly pairs and suited hands.

**P2. Size-graded response to a single open (fixes D1, replaces `contextual`'s 3.5bb cliff).**
- **States:** facing one open, Hero has not entered, chart found, effective stack > 16bb.
- **Rule:**
  - At sizes up to the chart's assumption (2.5bb, accepting up to 3.25bb), the chart is used unchanged.
  - Above it:
    - Keep the chart's 3-bets for hands in its value region (top 12% of hands). Bluff 3-bets become folds when the open
      is ≥ 2× the assumed size.
    - Keep the chart's **calls** in order of strength within the call set, keeping the fraction p_chart / p_actual.
      p is the equity needed to call, call / (pot + call); p_chart is that price at the assumed size, p_actual at the
      size faced.
  - The result is continuous and monotone in size, with no cliff. Wider in the BB than elsewhere, because the BB's
    discount is in the price.
- **Evidence:** R1 (calling falls with size; 3-bets fall much less; "fold more even if their range is unchanged").
- **Tests:**
  - Continue % is non-increasing in size for every seat pair.
  - At the assumed size it equals the chart exactly.
  - At 4bb, BB vs BTN keeps more than `contextual`'s 31.5% and less than 53.2%.
  - It never 3-bets 76s / 65s vs ≥ 5bb.
- **Risk:** the call-retention formula is a heuristic (stated as such). Opponents' 5-10bb ranges (U4) are not
  modelled.
- **Observable effect:** fewer calls against 4-10bb opens, without folding the playable top of the call range.

**P3. Medium-stack bound for chart raises (fixes D3).**
- **States:** 17-40bb, a chart or band raise that the commitment rule would turn into an all-in.
- **Rule:** extract `contextual`'s medium-stack jam bound:
  - keep the jam only for the opponent model's own re-jam band (or the value band);
  - other chart raises become calls if the hand is in the chart's continue set and P2 keeps it, otherwise folds.
  - No Monte Carlo gate.
- **Evidence:** 3.2A defect F; R3 (40bb cash ranges differ, squeezes partly as shoves).
- **Tests:** at 20-30bb, 65s / 76s never jam over a 5bb open; AA / KK / QQ / AK always jam or call.
- **Risk:** low.
- **Observable effect:** no more suited-connector jams at 20-30bb.

**P4. Smooth opponent-range scaling (fixes D4).**
- **States:** every opponent range scaled by reads.
- **Rule:** extract `scaleRangeSmooth`, already written for `contextual`.
- **Evidence:** 3.2A C.
- **Tests:** width is continuous and monotone in the scale factor; a 1.06 read widens by about 6%, not 25-30%.
- **Risk:** low.
- **Observable effect:** small reads no longer swing Hero's calls.

**P5. Consistent continuation after Hero has entered (fixes D5, D6).**
- **States:** Hero flatted and faces a 3-bet; Hero opened and faces a squeeze; cold 3-bet spots.
- **Rule:**
  - Rank within Hero's entering range (`contextual`'s `enteringRange` / `rankInRange`).
  - Value 4-bets top 2-3%.
  - Calls for the top (1 − p_actual) of the entering range, after P2-style size scaling.
  - With callers, use a tighter fraction (× 0.75 per caller, stated as a heuristic).
  - No Monte Carlo gate.
- **Evidence:** self-consistency.
- **Tests:**
  - Facing a squeeze, Hero continues strictly less of its opening range than heads-up, and more than 4-bets only.
  - Flat-then-3bet never folds the top of the flat range at standard sizes.
- **Risk:** medium; the fractions are heuristic.

**P6. One pack per line (mitigates AUDIT-4 / U1).**
- **States:** vs-4bet after Hero's 3-bet, and vs-3bet after Hero's open.
- **Rule:** take the follow-up spot from the same pack that produced Hero's earlier action when that pack has it;
  otherwise use the other pack and label it "chained".
- **Tests:** the BTN 3-bet from Greenline is answered by Greenline's vs-4bet, or labelled.
- **Prerequisite:** verify Greenline page 9 (U1). If it is mis-transcribed, prefer Pekarstas for BTN vs-open.

**P7. Full-ring early openers (D7).**
- Turn on the existing `consistentOpener` rule: early openers get the explicit percentile fallback built from the
  opener range the model uses.
- **Tests:** different answers to UTG and LJ opens at 9-handed; the BTN's continue set vs a UTG open is a subset of
  that vs an LJ open.
- **Risk:** low.

Deferred, because there is no evidence yet: U2-U7 (rake-specific widths, deep stacks, Hero's own sizes, the meaning of
live 5-10bb opens).

## 7. Proposed Phase 3.3B implementation scope

**Implement P1, P2, P3 and P4** as four independent flags in `PreflopCorrections`:
- `multiwayBound`;
- `sizeGraded`;
- `mediumStackJam` (a renamed extraction from `contextual`);
- `smoothScale` (an extraction from `contextual`).

All four are OFF by default.

**Each flag gets:**
- its deterministic regression tests (§6);
- the 3.3A audit tests flipped deliberately: AUDIT-1 for P2, AUDIT-2 for P1, AUDIT-3 for P3;
- a re-run of `a33-preflop-audit.ts sensitivity`, showing the before/after widths for exactly the states in §1.3;
- a check that every other state's decision is byte-identical (the enumeration has 3,354 states).

**Out of scope for 3.3B:**
- P5-P7 (P5 next, after P2 provides the size scaling);
- any `contextual` promotion; the price gate is not extracted;
- any default change.

**Promotion** of any flag to the shipped engine needs a separate decision. The available evaluators are unqualified,
so the evidence for promotion would be deterministic consistency, the reference directions above, and live-hand
review. That limitation should be stated when the decision is made.

## Appendix A: `contextual` review (decision-rule level; referenced from §3 and §6)

| `contextual` piece | What it changes | Verdict |
|---|---|---|
| `scaleRangeSmooth` | opponent range widening without jumps | **Fixes a confirmed defect (D4). Extract (P4).** |
| Medium-stack jam bound | chart raises that would commit at 17-40bb kept only for the re-jam band | **Fixes a confirmed defect (D3). Extract the bound (P3) without the Monte Carlo price gate.** |
| Overcall bounded by the heads-up chart | multiway continue set ⊆ the heads-up chart's | **Fixes D2's inconsistency.** The bound is extractable (P1). Its price gate then folds 22 / 76s / A5s / T9s at good prices: **do not extract the gate.** |
| Chart as-is up to 3.5bb, value-only 3-bets plus gated calls beyond | size awareness | **Addresses D1 but creates a cliff:** BB vs BTN continue drops from 53% at 3bb to 31.5% at 4bb and 11.9% at 8bb; BTN vs CO from 26% to 8.6%. **Excessive folding risk; replace with P2.** |
| Price gate (equity × realisation vs price + margin; 50/50 "larger means stronger" mixture) | every non-chart continuation | **Assumption-heavy.** The realisation factors and mixture are unvalidated, and it drives the over-folding. **Not extracted.** |
| Entering-range ranking (after a limp, vs a 3-bet, flat then 3-bet) | continuation within Hero's own range | **Sound idea (consistency).** Extract the ranking only, for P5, without the gate. |
| Squeezed after opening: 4-bets only | – | **Over-folds** (10% of the opening range, no calls). Do not extract. |

---

Commands to reproduce:

```
npx tsx sim/bot/a33-preflop-audit.ts coverage --out cov.json
npx tsx sim/bot/a33-preflop-audit.ts sensitivity --out sens.json
npx tsx sim/bot/a33-preflop-audit.ts frequency --hands 600 --out freq.json
npx vitest run tests/bot/preflop-audit-33a.test.ts
```
