# Phase 3.2A: preflop range architecture, coverage and raise-size audit

Date: 2026-12-04. Branch `autonomous-bot`, from `f3fca23` (0.9.3). **Audit only: no production strategy code changed**,
`priceAware` stays off, no held-out seed was used, no Chromium run (production code is unchanged).

Engine audited: the shipped version 2 preflop path (`src/bot/strategy/preflop.ts` `decidePreflop`, the opponent preflop
ranges in `src/bot/ranges/preflop-model.ts`, the strategy library in `src/bot/strategy/library/*`), with the defaults the
extension uses: registration precedence, no `PreflopCorrections`, opponent tendencies learned during the session.

New evidence and tools (all deterministic, small):

| Item | What it is |
|---|---|
| `tests/bot/fixtures/live-2026-11-29-preflop.json` | Anonymised records of hands 10, 22, 26 and 32 of the 2026-11-29 session (44 player and table identifiers checked, none present). |
| `tests/bot/preflop-audit-32a.test.ts` | 19 tests: exact reconstruction of the four spots, the recorded decisions, and one pinned test per confirmed defect (they describe today's behaviour so Phase 3.2B can flip them deliberately). |
| `sim/bot/preflop-size-sweep.ts` | Builds synthetic spots and asks the shipped engine for its decision while one variable changes (open size, Hero's seat, stack depth, callers, table size). |
| `sim/bot/live-preflop-facts.ts` | From a bundle: the open-size distribution, and a replay that restores the opponent reads the live agent had at a decision. |
| `sim/bot/opponent-profile-diag.ts` | Measures what the benchmark opponent pools actually do (preflop pressure, postflop leads, showdown frequency, what a Hero preflop call earns). |
| `sim/bot/preflop-consistency.ts` (3.1c tool) | Continuation values from the recorded spots, run with the new fixture (dev seed 35100, 300 deals × 2 runouts). |

The live open-size distribution below is computed from every debug bundle in `debug_bundles/` (aggregates only).

---

## 1. The November 29 hands, reconstructed

Session: one table, 46 hand summaries, 41 verified, extension 0.9.3, autonomous mode. Every Hero action in these four
hands was the stored recommendation, executed as recommended. Blinds 1/2 (chips), no ante. "Needs" is the call
divided by the pot after the call (showdown equity break-even, before any realisation discount).

| | Hand 22 | Hand 26 | Hand 10 | Hand 32 |
|---|---|---|---|---|
| Hero | Q♠8♣, BB | Q♥4♦, BB | 6♠5♠, BTN | 3♣3♠, SB |
| Players dealt in | 4 | 4 | 5 | 5 |
| Action before Hero | SB 1, BB 2, **CO raise to 20 (10bb)**, BTN fold, SB call 20 | SB 1, BB 2, **CO raise to 18 (9bb)**, BTN fold, SB call 18 | SB 1, BB 2, HJ fold, **CO raise to 10 (5bb)** | SB 1, BB 2, **HJ raise to 6 (3bb)**, CO call 6, BTN fold |
| Opponents in the pot / still to act | 2 / 0 | 2 / 0 | 1 / 2 (SB, BB) | 2 / 1 (BB) |
| Hero stack, effective stack | 131 (65.5bb), 65.5bb | 170 (85bb), 85bb | 182 (91bb), 91bb | 203 (101.5bb), 101.5bb |
| To call (increment), pot before the call | 18 (9bb), 42 | 16 (8bb), 38 | 10 (5bb), 13 | 5 (2.5bb, Hero's 1 is sunk), 15 |
| Needs | 30.0% | 29.6% | 43.5% (to call) | 25.0% |
| Stack-to-pot after a call | 1.85 | 2.81 | 7.48 | 9.85 |
| Situation (classifier) | facing-open-callers, blind defence | facing-open-callers, blind defence | facing-open | facing-open-callers, blind defence |
| Rule that decided | heuristic squeeze/overcall band, `preflop.ts:321-330` (no chart has this spot) | same | Greenline 6-max `BTN-vs-open-CO` (`preflop.ts:315-320` via `library.find`) | same as 22 |
| Rule's text (live) | "vs CO open (est. 22% range) + 1 caller(s): 3-bet top 5.5%, continue top 44%" | "vs CO open (est. 33% range) + 1 caller(s): 3-bet top 8.4%, continue top 59%" | "made for a 2.5bb open, the raise faced is to 5.0bb"; opponent-conditional page; 6-handed data at 5 | "vs HJ open (est. 19% range) + 1 caller(s): 3-bet top 4.8%, continue top 10%" |
| Designed for the actual open size? | **No.** The band has no size or price input | **No** | **No.** Chart assumes 2.5bb; the departure is only labelled | **No** (size-blind), but the size here (3bb) is ordinary |
| Opponent-model adjustment | Opener's read (5 hands) narrowed the range slightly: band 44% (47% in the replay) | Opener's read (7 hands, aggression 1.06) **widened the modelled open range from 25.7% to 32.8%**: band 59% | None of consequence (2 hands) | None of consequence |
| Recommendation = executed | call = call | call = call | raise to 30 (15bb) = raise to 30 | fold = fold |
| Hand class percentile (equity ordering) | 40.4 | 58.8 | 56.7 | 17.0 |

Reproduction:
- `sim/bot/preflop-consistency.ts --fixture tests/bot/fixtures/live-2026-11-29-preflop.json --spots h22:5,h26:5,h32:5,h10:4`
  (neutral profiles);
- `sim/bot/live-preflop-facts.ts replay` feeds the session's earlier hands to one agent through `observeHand`
  (in memory only; it prints seat numbers, never names) and reproduces the live opener reads: hand 26 gives "est. 33% range, continue top 59%", call, exactly as
  recorded; hand 22 gives "est. 24%, continue top 47%", call (live: 22% / 44%, call).

### 1.1 Hand 22: Q8o calls 9bb more. **Confirmed implementation defect.**

- **Equity against the engine's own ranges is below the price, under every range assumption tested:**

  | Ranges for CO (open) and SB (call) | Q8o equity | × OOP 3-way realisation 0.83 | Needs |
  |---|---|---|---|
  | engine's model, neutral (25.3% / 15.0%) | 24.1% | 20.0% | 30.0% |
  | opener widened as by the live read (33.0% / 15.0%) | 25.2% | 20.9% | 30.0% |
  | strongest 75% of both | 23.8% | 19.8% | 30.0% |
  | strongest 50% of both | 23.1% | 19.2% | 30.0% |

  Stack-to-pot after the call is 1.85: there is almost no room for implied odds, and an offsuit queen with a weak
  kicker is dominated by much of both ranges.
- **Continuation values (call − fold, bb, ± 95%):** −4.80 ± 2.24 against the engine's own model, −1.56 ± 2.07
  against the nit pool and −2.00 ± 3.14 against the value-punisher. These come from 300 deals × 2 runouts, seed 35100. This rollout method is known to *favour* calling (§7.1), so a negative value is strong evidence.
  The same rollouts value a squeeze or jam at +12 to +18bb. That only says these simulated opponents fold too much;
  it is not a recommendation.
- **Why the bot called:** the BB band is `callW = clamp(1.1 × openerF + 0.10 + 0.05 × callers, 0.10, 0.70)`
  (`preflop.ts:323`). It reads the opener's modelled width and the number of callers, never the price or the size. The
  opener's width comes from the opponent model, which ignores the size too (§4, DEFECT E). Q8o sits at the 40th
  percentile, inside "continue top 44-49%" at any open size from 2bb to 10bb.
- **Defect:** a calling decision with no price input, that contradicts the engine's own equity model. Pinned by
  `DEFECT A` and `DEFECT B` in the test file.

### 1.2 Hand 26: Q4o calls 8bb more. **Confirmed implementation defect** (same band, plus an opponent-model defect).

- Equity against the engine's model is 21.6% (22.2% with the live read; 20.3% with the strongest half), against 29.6%
  needed. The OOP realisation-adjusted figure is 17.9%.
- Continuation values (call − fold): −4.33 ± 1.93bb against the engine's own model, −1.82 ± 1.90 against the nit
  pool and +1.14 ± 3.19 against the value-punisher (not significant).
- With neutral profiles the engine **folds** Q4o: the band is "continue top 50%", and Q4o sits at 58.8%.
- The live call needs the opener read. After 7 hands, the CO's measured preflop aggression was 1.06, which should
  widen its range by about 6%. `scaleRange` widened it by **28%** (25.7% → 32.8%), which pushed the band to 59% and
  put Q4o inside it.
- That is a separate bug in `scaleRange` (`src/bot/ranges/preflop-model.ts:139-163`): to widen, it takes the union of
  the chart range with `topRange(frac × s)` of the equity ordering. Chart ranges are not a prefix of that ordering, so
  the union is much wider than `frac × s`. It also switches on in one step at |s − 1| = 0.05. For the CO chart:

  | s | 0.95 | 1.00 | 1.04 | **1.05** | 1.10 | 1.20 | 1.50 |
  |---|---|---|---|---|---|---|---|
  | range | 26.4% | 27.8% | 27.8% | **34.9%** | 35.6% | 37.1% | 43.7% |

  Same pattern for the BTN (44.8% → 50.7%), UTG (15.5% → 18.9%) and SB (43.0% → 50.2%) charts. Narrowing is
  proportional; only widening jumps. Pinned by `DEFECT C`.

### 1.3 Hand 10: 65s 3-bets to 15bb over a 5bb open. **Questionable strategy choice, caused by unverified chart data
applied outside its size assumption. Not a code defect.**

- The lookup worked as designed: `BTN-vs-open-CO` from the Greenline pack (registered first, so it wins every spot
  both packs have, §3).
- **That chart is suspect.** Its "3-bet" set has 64 hand classes; 60 of them are in the CO opening chart, which has
  65. It 3-bets 26.2% of hands, against Pekarstas's 14.3% for the same spot. The source comment calls the page "3bet
  IP vs RFI 26% (CO range)". All three Greenline BTN-vs-open charts behave this way (UTG 11.3% of a 15.5% range,
  MP 17.0% of 19.4%). This suggests the transcription coloured the opener's range rather than the 3-bet subset. It
  cannot be confirmed without the source PDF, so it stays "suspected".
- **The size is outside the chart's assumption:** made for a 2.5bb open, applied to a 5bb one. A larger open gives a
  3-bet bluff a worse price and comes from a range of unknown strength. The engine still 3-bets 65s at every open size
  up to 10bb, to 3× the open (to 30bb over a 10bb open).
- With `precedence: 'documented'` (Greenline's page is opponent-conditional), the Pekarstas spot is used and 65s
  **folds**. The two packs disagree on this exact decision.
- Calling is not attractive either: equity against the modelled 26.6% range is 38.1% (×0.92 = 35.0%), against 43.5%
  needed, with two players behind.
- Continuation values against fold (bb):

  | Family | 3-bet to 15bb | Call |
  |---|---|---|
  | engine's own model | **−2.76 ± 1.81** | −0.52 ± 1.79 |
  | nit pool | +3.78 ± 1.07 | +0.69 ± 1.75 |
  | value-punisher | +0.13 ± 1.61 | −2.00 ± 2.27 |

  The answer depends on who the opponents are: no evidence that the 3-bet beats a fold.
- Classification: the action is a coin-flip between two unverified sources, applied at twice the size either assumes.
  It is a provenance and size-coverage problem, fixed by data precedence and size buckets rather than by a code
  change to this branch.

### 1.4 Hand 32: 33 folds in the SB. **Defensible decision, through an inconsistent path.**

- Equity against the modelled ranges (HJ 18.9%, CO 12.5%) is 27.6% raw, against 25.0% needed. Discounted for 3-way
  play out of position (0.83) it is 22.9%. With stronger ranges it is 26.0% raw and 21.5% discounted.
- A small pair's value here comes from implied odds (set mining; stack-to-pot 9.85), which no part of the engine
  models. Flatting small pairs from the SB is also commonly avoided in a 3-bet-or-fold SB strategy.
- Continuation values (call − fold) are **positive**: +2.43 ± 1.45bb against the engine's own model, +4.50 ± 1.59
  against the nit pool and +7.01 ± 2.35 against the value-punisher.
- These rollouts favour calling, though. Their opponents pay off sets too readily (§7.1), and the same method made
  72o look profitable in 3.1c. So they suggest, but do not establish, that a set-mining call is better.
- Verdict: **defensible fold, possibly too tight.** Whether to call stays an open question (§6.2 item 2), not a
  confirmed defect.
- **Inconsistency:** without the CO caller, the SB-vs-open-MP chart 3-bets 33 (Greenline, opponent-conditional:
  "3bet vs weak opponents who fold to 3bet"). With one caller, the heuristic band folds it. A single caller changes
  both the source and the action class. Pinned in the tests.

### 1.5 Summary of the four hands

| Hand | Verdict | Root cause | Location |
|---|---|---|---|
| 22 Q8o call | **Confirmed defect** | price- and size-blind overcall band; continue range contradicts own equity model | `preflop.ts:321-330` (band), `:323` (BB width) |
| 26 Q4o call | **Confirmed defect** | same band + `scaleRange` widening jump on a 7-hand read | `preflop.ts:323`, `preflop-model.ts:139-163` |
| 10 65s 3-bet | Questionable choice | suspect Greenline page-9 transcription, registration precedence, size departure only labelled | `greenline-gto.ts:601-620`, `library.ts:98-126`, `builtin.ts:98-101` |
| 32 33 fold | Defensible (possibly too tight; rollouts favour a call but are biased) | (inconsistent caller/no-caller path) | `preflop.ts:315-330` |

Results of the hands played no part in these verdicts.

---

## 2. The production preflop decision tree

The branches of `decidePreflop` run in order; the first match decides. "Behind" means players left to act after a seat
in an unopened pot (BB = 0, SB = 1, BTN = 2, CO = 3, ..., 6-max UTG = 5). Chart lookups go through `library.find`
(§3), keyed by Hero's and the raiser's "behind" counts, never by labels.

| # | Branch (situation) | Trigger | Source of the range / rule | Seats supported by data | Assumed stack | Assumed raise size | Actual size sensitivity | Opponent adaptation | Rake | Fallback |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Facing all-in or a commitment call | raises ≥ 1, the last raiser is all-in, or the call is ≥ 40% of Hero's stack (`:215`) | **computed** chip EV against committed ranges, margin 1.5% + 2% per player behind | all | actual | actual | **yes** (price exact) | committed ranges scaled by reads | none | – |
| 2a | Short unopened (≤ 12bb) | no raise, Hero can raise (`:234`) | HU push/fold Nash with one player behind and no limpers; otherwise `jamFraction × JAM_BEHIND_MULT` (heuristic) | all | ≤ 12bb | jam | n/a | none | none | – |
| 2b | Short facing a raise (≤ 16bb) | raises ≥ 1 (`:250`) | heuristic re-jam top `0.5 × openerF` (4-30%) or 3.5% versus a 3-bet; the BB calls when price < 30% and the hand is in the top 45% | all | ≤ 16bb | any | **partial** (BB price < 30% only) | opener width via reads | none | – |
| 3 | Heads-up table | 2 dealt in (`:261`) | `preflop-charts.ts`, hand-encoded HU ranges (~25-100bb) | BTN, BB | ~100bb | open 2.5bb, 3-bet 3.5×, 4-bet 2.4× | **none** | none | none | BB over a limp: top 30% (heuristic) |
| 4a | Limped, BB option | `limped-bb-option` (`:277`) | Greenline `BB-ISO` raising hands | BB | 60-150bb | iso 4bb + 1 per limper | none | none | none | top 14% (no library) |
| 4b | Unopened (RFI) | `unopened` (`:283`) | pack `rfi` chart by Hero's "behind" | behind ≤ 5 (6-max UTG..SB) | 60-150bb (applied 13bb+) | Hero opens 2.5bb (SB 3bb); Greenline states 3bb for UTG/MP/SB | n/a | none | none | **7-10 handed early seats (behind 6-8): `OPEN_BY_BEHIND` heuristic** |
| 4c | Facing limpers | `facing-limpers` (`:294`) | Greenline `*-ISO` raising hands + heuristic over-limp (late, pairs/suited, top 45%) | MP, CO, BTN, SB | 60-150bb | iso 3bb + limpers (SB 4bb + limpers) | n/a | none | none | top `0.6 × openFraction` (UTG and earlier: no ISO chart) |
| 5a | Facing one open | `facing-open` (`:315`) | pack `vs-open` chart (Hero, opener) | Greenline: SB and BB vs all, BTN vs UTG/MP/CO; Pekarstas adds MP and CO vs UTG | 60-150bb | 2.5bb (departure labelled when off by > 25%) | **none** (label only) | light 3-bets vs a demonstrated 3-bet over-folder | none | heuristic band (see 5b) when no chart; opener earlier than 6-max UTG: **nearest-seat UTG chart** |
| 5b | Facing open + callers (squeeze / overcall) | `facing-open-callers` (`:321`) | **heuristic band**: 3-bet top `clamp(0.3·openerF)·0.85`, continue top `v + callW`, BB `callW = 1.1·openerF + 0.1 + 0.05·callers` | **no data for any seat** (`vs-open-call` exists in neither pack) | none | none | **none (price-blind, size-blind)** | via `openerF` | none | – |
| 5c | Hero limped and faces a raise | `facing-iso` | 5a/5b with the note "Hero limped first" | as 5a / 5b | as 5a | as 5a | as 5a / 5b | as 5a | none | as 5a / 5b |
| 6a | Hero opened, 3-bet, no caller | `facing-3bet` (`:347`) | pack `vs-3bet` chart (all 6-max opener/3-bettor pairs) | all 6-max pairs (Greenline, opponent-conditional "vs tight 3-bettor") | 60-150bb | 3-bet size not checked | none | none | none | heuristic: 4-bet top 2.6%, call a band of `0.5·openFraction` when ≥ 40bb and price < 36% (**price-blind band**, 3.1c) |
| 6b | Hero opened, squeezed (callers before or after) | `facing-squeeze` (`:346`) | `vs-squeeze` lookup: **no pack has it** | none | – | – | as 6a fallback | none | none | 6a heuristic |
| 6c | Hero flatted the open and faces a 3-bet | `facing-squeeze` (Hero called) (`:345`) | `cold-4bet` lookup: **none** | none | – | – | **none** | none | none | **4-bet top 2%, fold everything else** (`:360-362`) |
| 6d | Cold facing a raise and a 3-bet | `cold-facing-3bet` | `cold-4bet`: **none** | none | – | – | none | none | none | 4-bet top 2%, fold the rest |
| 7 | Facing a 4-bet or more | `facing-4bet`, `facing-5bet-plus`, cold 4-bet+ (`:366`) | pack `vs-4bet` when Hero made the 3-bet; otherwise heuristic | Greenline BB vs all; Pekarstas BB, SB vs all, BTN vs CO/UTG, CO/MP vs UTG | 60-150bb | none | none | none | none | all-in top 1.3%, fold the rest |
| – | All raises | after the branch (`:403-406`) | **commitment rule**: a raise to ≥ 45% of Hero's stack becomes all-in | – | – | Hero sizes scale with the bet faced (3× / 4× / 2.3× / 2.7×) | – | – | – | – |

### 2.1 Coverage by table size, position and depth

The full measured matrix is `reports/phase31-coverage-after.md` (`npx tsx sim/bot/v4-baseline.ts coverage`). What
matters for full-ring play:

- **Table size.** Both packs are 6-handed; the library maps seats by the number of players behind. At 8-10 handed:
  - the first two to four seats (behind 6-8) have no RFI, ISO or vs-open data for Hero: a heuristic decides;
  - an opener in those seats is answered with the nearest seat's chart (6-max UTG, a 15.5% opening range), while
    the opponent model gives that opener a narrower heuristic range (10-11% in the sweep, `OPEN_BY_BEHIND`). This
    is the 3.1 `consistentOpener` issue; that flag is still off in production.
- **Spots with no data at any table size:** squeeze / overcall (5b), versus a squeeze (6b), Hero flat then 3-bet
  (6c), cold 4-bet (6d), limp-reraise, and versus a 4-bet for most non-blind pairs.
  - Spot 5b alone decided both November 29 calls.
- **Stack depth.**
  - Charts are labelled 60-150bb but are used from 13bb (unopened) or 17bb (facing a raise) to any depth. Only a
    departure note marks this.
  - Between 17 and ~40bb, a 100bb chart's 3-bet goes through the commitment rule. In the sweep, 65s on the BTN
    jams over a 5bb open at 20bb and 30bb (DEFECT F). Nothing designed that jam range.
  - Above 150bb there is no adjustment.
- **Open size.** No branch reads it except branch 1 (all-in) and the BB price test in 2b. §4 has the details.
- **Rake.** No preflop branch, pack or opponent range reads rake.

### 2.2 Inconsistencies between the range Hero enters with and the range Hero continues with

1. **Squeeze band vs heads-up chart (5b vs 5a).** Hero's BB defence with one caller ("continue top 49%" at neutral
   reads) is wider than the engine's own heads-up chart for the easier spot: Greenline BB-vs-open-CO continues 32.7%,
   Pekarstas 34.5%. A single caller flips Q8o from fold (chart, every size) to call (band, every size): DEFECT D.
2. **Versus 3-bet without a chart (6a fallback).** The continue band is a slice of the top of the equity ordering.
   Hero's actual open came from a chart or an isolation chart that includes hands outside that slice (3.1c, 56s).
3. **Hero flats, then is squeezed (6c).** Hero's flat-call range (up to 49% in the BB band) faces a re-raise with a
   "top 2% or fold" rule. That folds about 98% of a range just entered, at any price.
4. **Cross-pack chaining.** Registration precedence takes each spot from whichever pack has it.
   - For example, the BTN 3-bets 26.2% vs a CO open (Greenline), then faces a 4-bet with Pekarstas `BTN-vs-4bet-CO`.
   - That chart continues 11.7% of hands, built for Pekarstas's own 14.3% 3-bet range.
   - So the BTN continues with about 45% of the range it actually 3-bets, against about 82% in the chart's own design.
5. **Opponent ranges from the same suspect chart.** The opponent model builds a BTN 3-bettor's range from the same
   `BTN-vs-open-CO` cells, so it models a BTN 3-bet as 26% wide. That feeds Hero's all-in calls (branch 1) and
   postflop ranges.
6. **Hero's sizes vs the source's sizes.** Hero opens 2.5bb from every seat (3bb SB). Greenline states 3bb for UTG,
   MP and SB. `chartSizes` (3.1) is still off.

---

## 3. Range selection and chart provenance

### 3.1 Precedence (what actually decides when two charts exist)

- `buildDefaultLibrary` registers `USER_PACKS` (currently empty), then Greenline, then Pekarstas
  (`library/builtin.ts:98-117`).
- `find` scores every candidate spot (`library.ts:98-126`):
  - +1000 for an exact match;
  - −10 per departure;
  - −50 for an opponent-conditional spot, but **only** with `precedence: 'documented'`;
  - +5 for solver data, +3 for verified data;
  - −0.001 × registration order as the final tie-break.
- The extension uses **`registration`** (`agent.ts:142`). Both packs are unverified, kind `chart`, with identical
  departures at any table, so **Greenline wins every spot both packs have** (36 spots), including the 31 Greenline
  spots its own source marks as opponent-conditional. Pekarstas decides only where Greenline has nothing:
  - MP and CO vs UTG opens;
  - SB vs any 4-bet;
  - BTN, CO and MP vs some 4-bets.
- Departures (table size, stack, open size, antes) never reject a chart; they only add a label and lower the score
  between candidates.

### 3.2 Source / provenance matrix

| Data | Where | Used for | Kind (as found) | Origin stated | Licence | Verified | Assessment |
|---|---|---|---|---|---|---|---|
| Greenline 6-max (42 spots) | `src/core/ranges/greenline-gto.ts`, pack `greenline-6max-100bb` | Hero's RFI / ISO / vs-open / vs-3bet / vs-4bet; opponents' ranges for the same lines | **published reference data, transcribed** | "GreenCharts2024_01.pdf (Greenline Poker)" | **unknown** ("inherited ... not verified") | no | Pages 6, 8, 9, 10, 11 opponent-conditional (merged into single actions); **page 9 (3-bet IP) suspected mis-transcribed** (3-bet set ≈ opener's range); ISO headlines (11/14/20/12/14%) disagree with transcribed widths (18.9/24.6/30.6/25.2/22.2%); BTN and SB vs-open give no flat calls (3-bet or fold). Not solver output as far as can be shown. |
| Pekarstas 6-max (46 spots) | `src/core/ranges/pekarstas-gto.ts`, pack `pekarstas-6max-100bb` | where Greenline has no spot | **unsupported provenance** | "Pekarstas 6-max chart pack (transcription)" | **missing** | no | Plausible widths (BTN 3-bet vs CO 14.3%); origin unknown. |
| HU charts | `src/core/ranges/preflop-charts.ts` | heads-up tables | **handcrafted** ("established HU GTO ranges as explicit strings ... not a fresh solve") | none specific | n/a | no | Approximation by the file's own statement. |
| HU push/fold | `src/core/ranges/pushfold-nash.ts` | ≤ 12bb, one player behind | **published reference (well-known Nash push/fold)** | Sklansky-Chubukov, HoldemResources / SnapShove charts | not stated | no | Heads-up Nash used at ring tables with one player behind; small exposure. |
| HU CFR solve | `src/core/ranges/headsup-solved.ts` | **not used by the bot** (replaced; ~33% unconverged cells) | solver (project-run) | `src/solver/preflop` | own | – | Only overlay history. |
| Opening widths `OPEN_BY_BEHIND`, jam curve `JAM_POINTS`, `JAM_BEHIND_MULT` | `src/bot/ranges/preflop-model.ts:19-41` | 7-10 handed RFI, short-stack jams, opponent ranges | **handcrafted** ("commonly published opening frequencies") | none specific | n/a | no | Heuristic. |
| Opponent line bands (`bandsForLine`) | `preflop-model.ts:100-120` | lines no pack covers (limp, check, jams), and fallbacks | **handcrafted** | – | n/a | – | Heuristic. |
| Tendency scaling (`scaleRange`) | `preflop-model.ts:139-163` | every chart-derived opponent range | **heuristically adjusted** | – | n/a | – | **Defective widening (DEFECT C).** |
| Decision bands in `preflop.ts` (5b, 6a fallback, 6c/6d, 7 fallback, 2a/2b) | `src/bot/strategy/preflop.ts` | uncovered spots | **handcrafted** | – | n/a | – | Price-blind and size-blind except 2b's BB rule. |
| `USER_PACKS` | `src/bot/strategy/packs/index.ts` | – | – | – | – | – | Empty: the import path exists, no licensed data has been supplied. |

**Nothing in the production preflop path is verified solver output.** No range should be described as GTO. The
library's own labels ("precomputed-chart ... source not verified") are accurate. The strategy docs should keep saying
"chart" and "approximation".

**External data.** No external ranges were fetched or copied in this audit. The open-licence question from
roadmap §2 is unchanged: proprietary chart products (Greenline, GTO Wizard, PioSOLVER exports, commercial packs) can
only be bundled with the rights holder's permission. A project-run solve of two-player preflop subgames
(`src/solver/preflop`) is the licence-free route, labelled "computed approximation".

---

## 4. Raise-size sensitivity

All numbers are from `npx tsx sim/bot/preflop-size-sweep.ts`: the shipped engine with neutral reads, seed 7, and
synthetic hands with everything fixed except the variable.

### 4.1 The four recorded spots, open size 2 / 2.5 / 3 / 5 / 9 / 10bb

| Spot | Needs at 2bb → 10bb | Opener's modelled range | Decision at every size | Source |
|---|---|---|---|---|
| Q8o BB vs CO + SB call, 4-handed, 65.5bb | 16.7% → 30.0% | 25.3% at every size | **call 100%** | heuristic band "continue top 49%", identical text |
| Q4o BB vs CO + SB call, 85bb | 16.7% → 30.0% | 25.7% at every size | fold 100% (neutral read) | heuristic band "continue top 50%" |
| 65s BTN vs CO, 5-handed, 91bb | 36.4% → 46.5% | 26.6% at every size | **3-bet 100%**, to 3× the open (6 → 30bb) | Greenline BTN-vs-open-CO, size label from 5bb |
| 33 SB vs HJ + CO call, 5-handed, 101.5bb | 21.4% → 30.6% | 18.9% at every size | fold 100% | heuristic band "continue top 10%" |

The size changes the price by 13 percentage points; nothing else moves. No discontinuity in size exists because no
size input exists (fixed-band failure). The chart branch is the same: Q8o and Q4o fold to a CO open with no caller at
every size, and 33 3-bets an HJ open with no caller at every size.

**Exceptions that are not defects.**
- A larger open does not always mean calling less often. When the opener's range is unchanged, a better pot after
  callers can justify a wider continue.
- Against a smaller stack-to-pot ratio, hands that flop well and stack off can gain. Hero is not committed by the
  call itself in any of these spots.
- So the defect is not that Q8o's continue frequency fails to fall. It is that the price never reaches the decision,
  and the engine's own equity estimate says the call loses at 10bb.

### 4.2 Varying Hero's seat (9-handed, UTG opens to 3bb, 100bb, no caller)

| Hero seat | Q8o | 65s | 33 | Source |
|---|---|---|---|---|
| UTG+1, MP, LJ (behind 6-8) | fold | fold | fold | heuristic "vs UTG open (est. 10-11%): 3-bet top 3%, continue top 5-6%" |
| HJ, CO | fold | fold | fold | Pekarstas MP / CO vs UTG, **nearest-seat** approximation |
| BTN | fold | fold | fold | Greenline BTN-vs-open-UTG |
| SB | fold | **3-bet** | **3-bet** | Greenline SB-vs-open-UTG (3-bet or fold, opponent-conditional) |
| BB | fold | **3-bet** | call | Greenline BB-vs-open-UTG |

The opener sits 8 seats from the BB, but the charts used were made for a 6-max UTG open (15.5%), while the model
gives that opener 10-11%. The SB 3-bets 65s and 33 against a range it models as 10% wide. That is the
`consistentOpener` mismatch from §2.1.

### 4.3 Varying stack depth (recorded spots, recorded sizes)

| Spot | 20bb | 30bb | 40bb | 60bb | 100-200bb |
|---|---|---|---|---|---|
| Q8o BB vs 10bb + caller | fold (**computed** all-in rule: 24.4% vs 30% + margin) | call | call | call | call |
| Q4o BB vs 9bb + caller | fold (computed) | fold | fold | fold | fold |
| 65s BTN vs 5bb | **all-in** | **all-in** | 3-bet to 15bb | 3-bet | 3-bet |
| 33 SB vs 3bb + caller | fold | fold | fold | fold | fold |

- At 20bb the 10bb call is ≥ 40% of the stack, so branch 1 decides with a real price, and it folds Q8o.
- One step deeper, at 30bb, branch 5b ignores the price and calls the same 9bb.
- The discontinuity runs the wrong way: the shallower spot gets the more careful rule.
- 65s jams 20-30bb over a 5bb open only because the commitment rule converts a 100bb chart 3-bet into an all-in
  (DEFECT F).

### 4.4 Varying the number of callers (8-handed, BB vs a 3bb open, 100bb)

| Callers before Hero | Q8o | Q4o | 65s | 33 | Rule |
|---|---|---|---|---|---|
| 0 | fold | fold | 3-bet | call | Greenline BB-vs-open-CO (chart) |
| 1 | **call** | fold | **fold** | call | band "continue top 49-52%" |
| 2 | **call** | fold | **fold** | call | band "continue top 54-57%" |
| 3 (MP open) | **call** | fold | **fold** | call | band "continue top 44-45%" |

- One caller turns Q8o from fold to call.
- It turns 65s from 3-bet to fold: the band 3-bets only the top ~6.5% and continues with the top 49-56%, and 65s at
  the 57th percentile falls outside.
- Suited connectors play well in multiway pots, so folding 65s there while calling Q8o is the opposite of the usual
  ordering. The band ranks hands by heads-up equity ordering only.

### 4.5 Table size

Q8o and Q4o, BB vs a CO 3bb open plus an SB call, give the same answer and the same band at 4, 6, 8, 9 and 10 dealt
in. The CO is always "3 behind", so the table size never enters.

### 4.6 How large are live opens?

First raises in all recorded PokerNow sessions:

| Session | First raises | Median | < 2.75bb | 2.75-3.5 | 3.5-5 | 5-8 | ≥ 8bb | Hero faced a first raise | of which ≥ 5bb |
|---|---|---|---|---|---|---|---|---|---|
| 2026-11-16 | 69 | 4.0bb | 11 | 9 | 26 | 13 | 6 | 22 | 6 |
| 2026-11-18 (a) | 53 | 3.8bb | 18 | 8 | 11 | 8 | 8 | 27 | 12 |
| 2026-11-18 (b) | 91 | 5.0bb | 16 | 14 | 14 | 23 | 24 | 49 | 32 |
| 2026-11-21 | 161 | 5.0bb | 20 | 17 | 29 | 52 | 43 | 40 | 23 |
| 2026-11-29 | 41 | **8.0bb** | 3 | 2 | 3 | 11 | 22 | 23 | 20 |
| all bundles (incl. 2026-11-13) | 433 | – | 69 | 53 | 89 | 111 | 104 | 171 | **96 (56%)** |

- **Half of all live opens (215 of 433) and 56% of the opens Hero faced were 5bb or more.**
- Every chart in the engine assumes 2.5-3bb, and the opponent model assumes the range of a standard open whatever
  the size.
- How those large opens are actually composed is unknown: the bundles have few showdowns of large opens, and no
  population sample exists. That is the main data blocker for a size-aware opponent model (§6.2).

---

## 5. Position and stack-depth coverage (summary)

| Dimension | Covered by data | Covered by a rule that reads the price | Uncovered (heuristic band, price-blind) |
|---|---|---|---|
| Hero 6-max seats (behind ≤ 5), 60-150bb, 2.5-3bb open | RFI, ISO (not UTG), vs-open (SB/BB vs all, BTN vs all, MP/CO vs UTG only), vs-3bet (all), vs-4bet (partial) | all-in calls | CO vs MP open; squeeze / overcall; vs squeeze; flat then 3-bet; cold 4-bet |
| Hero at 7-10 handed early seats (behind 6-8) | none | all-in calls | RFI, ISO, vs-open, everything else |
| Opener earlier than 6-max UTG | nearest-seat UTG chart (wider than the model's own range for that opener) | – | – |
| 13-16bb | RFI, ISO, vs-open (100bb charts) | 2b (BB only, price < 30%) | – |
| 17-59bb | 100bb charts, labelled | all-in calls (≥ 40% of stack) | commitment-rule jams from chart raises |
| > 150bb | 100bb charts, labelled | – | no deep-stack adjustment |
| Opens ≥ 5bb (56% of live faced opens) | none designed | all-in calls only | every other branch |
| Antes, straddles | label only | – | – |
| Rake | none | none | everywhere |

---

## 6. Confirmed defects and unresolved strategic questions

### 6.1 Confirmed defects (each has a reproducible scenario and a test in `tests/bot/preflop-audit-32a.test.ts`)

| Id | Defect | Location | Reproduce | Consequence |
|---|---|---|---|---|
| **A** | The squeeze/overcall branch (5b) decides calls without reading the price; its continue range contradicts the engine's own equity estimate | `src/bot/strategy/preflop.ts:321-330` (BB width `:323`) | h22 fixture point 5: Q8o calls 18 into 42, equity vs own ranges 24% < 30% | Loose calls of large opens with dominated offsuit hands (both 11-29 calls) |
| **B** | The same branch reads no size: identical rule, identical answer from a 2bb to a 10bb open | `preflop.ts:322-324` | sweep `q8o`; test "DEFECT B" | The price moves 13 points, the decision never does |
| **C** | `scaleRange` widening is the union with an equity-ordering prefix, plus a step at 5%: a 1.06 read widens a chart range by ~25-30% | `src/bot/ranges/preflop-model.ts:139-163` | test "DEFECT C"; h26 with the opener widened by 1.06 calls Q4o | Small reads over a few hands make opponents look much looser; bands that read `openerF` widen with them (Q4o call) |
| **D** | One caller switches BB defence from the chart to a band that is wider than the chart's heads-up defence | `preflop.ts:315-316` (no `vs-open-call` data) and `:323` | test "DEFECT D"; sweep `callers` | Inconsistent continue ranges; Q8o call, 65s fold multiway |
| **E** | Opponents' opening ranges ignore the open size (2bb and 10bb opens get the same range) | `src/bot/ranges/preflop-model.ts:173-196` (`opponentPreflopRange`, no size in the query) and `:107` (`open` band) | test "DEFECT E" | Every downstream estimate (bands, all-in calls, postflop ranges) assumes a standard open for 5-10bb opens |
| **F** | 100bb chart raises are turned into all-ins at 17-40bb by the commitment rule; no stack bucket exists between the 16bb short-stack branch and the 60bb chart range | `preflop.ts:250` (16bb limit), `:406` (commitment) | test "DEFECT F": 65s BTN jams 20-30bb over a 5bb open | Undesigned jam ranges at medium depth |

Suspected, not confirmed (needs the source document):

| Id | Issue | Location | Evidence |
|---|---|---|---|
| S1 | Greenline page 9 (BTN-vs-open-UTG/MP/CO) transcribed as the opener's range instead of the 3-bet subset | `src/core/ranges/greenline-gto.ts:563-620` | 3-bet set shares 60 of 64 classes with CO-RFI; 26.2% vs Pekarstas 14.3%; test "SUSPECTED TRANSCRIPTION ERROR" |
| S2 | Greenline ISO pages transcribed wider than their headlines | `greenline-gto.ts:138-254` | headline 11/14/20/12/14% vs transcribed 18.9/24.6/30.6/25.2/22.2% |

### 6.2 Unresolved strategic questions (no evidence yet)

1. **What do 5-10bb opens at these tables represent?** Live opens are large half the time. Whether they are stronger,
   weaker or simply wide ranges with a large size is unknown, and it decides most facing-raise spots. The bundles
   contain too few showdowns of large opens. A population sample is needed before a size-aware opponent model can
   be more than a labelled assumption.
2. **Set-mining and implied odds.** No branch values small pairs and suited connectors by implied odds (h32). Whether
   the SB or BB should flat these hands deep in multiway pots is open.
3. **Hero's own size versus large opens.** Hero 3-bets to 3-4× the open (30-40bb against a 10bb open). Whether a
   smaller multiple or a jam at 60-90bb is better is unmeasured.
4. **Which chart pack, if either, to trust.** The packs disagree on whole spots (BTN vs CO: 26% vs 14% 3-bets; SB vs
   open: 3-bet-or-fold vs a few flats). Without verification or a solve, the choice is a judgement.
5. **Exploits.** Population tendencies at play-money tables (very large opens, wide calling) may favour exploitative
   deviations from any equilibrium chart. That needs the response model of roadmap §5, not this audit.

---

## 7. Evaluation-framework limitations

### 7.1 Why the loose-calling control gained in Phase 3.1c

**Diagnostic** (`npx tsx sim/bot/opponent-profile-diag.ts --hands 400 --seed 35200`): Hero is version 2, six-handed,
100bb. Small samples: descriptive only.

| Pool | Opp VPIP / PFR | Open sizes faced | Hero's open met a 3-bet | Hero's flat call then re-raised | Hero's bet takes the pot at once (flop / turn / river) | Opponent leads when checked to | Opponent reaches showdown after seeing a flop | Hero after calling a raise preflop and seeing a flop |
|---|---|---|---|---|---|---|---|---|
| independent (pot-odds-caller, mdf-defender, trapper, nit, raiser) | 29% / 12% | 2.5bb: 89, 3bb: 116 | 12% (8/65) | **0/13** | 19% / 29% / 29% | **17%** | **71%** | 13 hands, **+14.1 bb/hand** |
| punisher (3 × value-punisher, adaptive-punisher, pot-odds-caller) | 20% / 10% | 2bb: 7, 2.5bb: 125, 3bb: 38 | 9% (6/68) | **0/17** | 13% / 11% / 18% | **28%** | **61%** | 17 hands, **+11.9 bb/hand** |
| self (5 × version 2) | 22% / 19% | 2.5bb: 231, 3bb: 41 | **38%** (24/63) | 0/25 | 54% / 80% / – | **68%** | **7%** | 25 hands, +1.9 bb/hand |

Assessment of each candidate cause:

| Candidate cause | Finding | Evidence |
|---|---|---|
| Opponent preflop ranges | **Contributes.** Fixed percentile thresholds; opens 2.5-3bb only (the `big` size profile in `v4-bench.ts` resizes to 4bb + limpers **without changing the range**); never the 5-10bb opens that are half of live play. | `independent.ts:49-64`; `v4-bench.ts:47-61`; §4.6 |
| Preflop pressure behind a caller | **Main cause, part 1.** Neither independent pool re-raised a single one of Hero's 30 flat calls; Hero's opens met 3-bets 9-12% of the time (self-play 38%). The cost a caller pays for players behind is absent. | table above |
| Postflop aggression | **Main cause, part 2.** Independent opponents lead 17-28% when checked to (self-play 68%); bet sizes are fixed fractions (0.4-0.8 pot), no overbets or jams. A loose caller sees cheap turns and rivers. | table above; `independent.ts` bet sizes |
| Fold frequencies / showdown | **Main cause, part 3.** Hand strength is equity against **random** hands (`rawEquity` uses `fullRange()`), not against the bettor's range, so these opponents go to showdown 61-71% of the time after a flop and pay off Hero's value bets with weak made hands. Hero's speculative calls realise far more than their equity (implied odds inflated). | `independent.ts:36-41`; table above |
| Equity realisation | **Consequence of the three above.** Hero's preflop calls that see a flop earn +12 to +14 bb/hand against these pools against +1.9 in self-play (very small n). | table above |
| Betting sizes | Contributes (no large opens, fixed postflop fractions). | as above |
| Stack accounting | **Not a cause.** Cash mode resets every stack each hand (`table.ts:138-146`); per-deal nets sum to zero. | code |
| Rake | **Not a cause.** 5% capped at 3bb, no flop no drop, applied per hand; the control's gain survives it (+31.5 → still large; self-play −15.4 → −19.2). | 3.1c tables |
| Simulation action availability | Contributes slightly: no limp-reraise, no 4-bet bluffs, sizes not varied by hand; value-punisher squeezes only its top 10%. | `independent.ts` |

**Conclusion.** The independent and punisher pools are passive, sticky calling stations that never squeeze. Against
them, any extra flop Hero sees is profitable, whatever the preflop hand. They cannot measure the cost of loose
preflop calls; only version-2 self-play moved the control in the right direction (−15.4 ± 16.2). **The current
benchmark opponents are not trustworthy for any change to preflop calling or folding.** They remain usable for what
they were built for: whether Hero over-bets or over-bluffs postflop.

### 7.2 A stronger independent evaluation (proposed, not built)

Without redesigning opponents until a candidate wins:

1. **Pool validity gate, registered before any candidate is run.** A pool may judge a preflop-calling change only if,
   on its own development seeds, the negative controls lose significantly against version 2:
   - `neg-loose-call`;
   - a new `neg-call-any-price` (calls every preflop raise up to 20bb);
   - `neg-limp-call`.
   
   The gate tests the pool, not the candidate; a pool that fails is not used. In 3.1c only self-play would pass.
2. **Population-calibrated opponents.** Fit preflop frequencies to the recorded PokerNow bundles: VPIP and PFR by
   position, the open-size distribution (§4.6) and squeeze frequency. Use the size distribution even where the range
   behind a size is a labelled assumption, and test each assumption both ways (tighter and wider large opens).
3. **Self-play and cross-play as the primary punishing pool.** This means version 2 and version 3 as opponents,
   accepting that they are not independent, and reported separately from the independent pools.
4. **Spot-level regression suite.** The recorded spots of 11-21 and 11-29 (fixtures), each valued with continuation
   rollouts:
   - at two range widths;
   - with a control hand (for example 72o or a dominated offsuit hand at the same spot);
   - requiring that the control is valued worse than the candidate's hand. A spot where the control "profits" is
     marked as uninformative (as 3.1c's 72o).
5. **Property tests that need no opponents.**
   - Every non-all-in call must clear a fold-only price gate against the engine's own ranges.
   - The continue range must not widen as the open size grows with the opener's range held fixed.
   - Adding one caller must not widen BB defence beyond the heads-up chart of the same seats.
   - Monotonicity in stack depth inside a bucket.
6. **Exploitability probe** (later, compute permitting). Freeze Hero's preflop strategy in two-player subgames and let
   `src/solver/preflop` best-respond. This measures how much a calling or folding range can be attacked, which needs
   no opponent model.

---

## 8. Ranked, incremental Phase 3.2B implementation plan

Each step sits behind its own `PreflopCorrections` flag (off by default), with a pinned test from §6 that flips, a
coverage and sweep rerun, and the validity-gated evaluation of §7.2. The steps are ordered by evidence strength over
risk. None needs external data except step 6.

| Rank | Change | Fixes | Risk | Acceptance |
|---|---|---|---|---|
| 1 | **Fold-only price gate** for every non-all-in preflop call: fold when equity against the engine's own ranges × the flop realisation factor (position, opponents) < the increment's share of the pot + the all-in rule's margin. It can only remove calls, never add one, which avoids 3.1c's "72o calls" flaw. | A, B (and the price side of D, E) | low: removes calls the engine's own model says lose | h22, h26 fold; the h25 / h5 3.1c spots are unchanged (they pass the price); sweep `q8o` folds at 5bb and above; null or better on gated pools |
| 2 | **Smooth `scaleRange` widening**: add hands after the range's own weakest classes in proportion to `s` (no union with an unrelated prefix, no step at 5%) | C | low | widening by s gives width × s ± 1 class; test "DEFECT C" flips |
| 3 | **Bound the squeeze/overcall band by the heads-up chart** for the same seats (never continue wider than `vs-open` without callers; multiway ordering favours pairs and suited hands over offsuit broadways) | D | low-medium | sweep `callers`: no hand continues with a caller that folds heads-up at the same price; 65s ≥ Q8o multiway |
| 4 | **Chart hygiene**: `documented` precedence by default; quarantine Greenline page 9 (BTN-vs-open) and the ISO pages until checked against the source; chain vs-3bet / vs-4bet from the pack that produced Hero's previous action | S1, S2, §2.2 items 4-5, h10 | medium (changes many 3-bet spots) | coverage rerun; BTN 3-bet vs CO ≈ 14%; no cross-pack chain in tests |
| 5 | **Size buckets for opponent opens** (≤ 3bb, 3-5bb, > 5bb), with an explicit, labelled assumption about the range behind large opens, tested both ways (tighter and as-wide), and fed to the bands, the price gate and the all-in rule | E | medium: the assumption is unmeasured (§6.2 item 1) | sweep `q8o` / `65s` respond to size; both assumptions reported |
| 6 | **Medium-stack bucket (17-40bb)**: explicit 3-bet-jam / call / fold ranges instead of 100bb chart raises converted to all-ins | F | medium | sweep `depth`: 65s no longer jams 20-30bb over 5bb from a 100bb chart |
| 7 | **Spots with no data**: vs-squeeze, flat-then-3-bet (replace "top 2% or fold" by a price-gated continue), cold 4-bet, full-ring early seats (`consistentOpener` on) | §2.2 items 2-3, §2.1 | medium | coverage matrix shows no "top 2% or fold" for Hero's own flat range |

**Proposed Phase 3.2B scope:** steps 1-3, which are low risk and backed by confirmed defects. Add step 4's
precedence switch, and step 4's quarantine only if the source page can be checked. Also build the validity gate and
population-calibrated pool from §7.2 items 1, 2 and 4, before any candidate is benchmarked, with fresh seeds (dev
36000+, held-out 37000+, registered before use).

Steps 5-7 depend on population data about large opens, or on a licensed or project-run data source, and should
follow.

**Not in scope** (unchanged): chart rewrites from unlicensed sources, v3 postflop, bluff frequencies, artificial VPIP
targets, enabling `priceAware`.

---

## Appendix: commands

```
npx tsx sim/bot/audit-bundle.ts debug_bundles/poker-bot-debug-2026-11-29T06-22-38-767Z.json
npx tsx sim/bot/live-preflop-facts.ts replay debug_bundles/poker-bot-debug-2026-11-29T06-22-38-767Z.json 22:5 26:5 32:5 10:4
npx tsx sim/bot/live-preflop-facts.ts sizes debug_bundles/*.json          (section 4.6)
npx tsx sim/bot/preflop-consistency.ts --fixture tests/bot/fixtures/live-2026-11-29-preflop.json \
    --spots h22:5,h26:5,h32:5,h10:4 --families model,nit,value-punisher --widths 1 --deals 300 --runouts 2 --seed 35100
npx tsx sim/bot/preflop-size-sweep.ts [--sweep q8o|q4o|65s|33|pos|depth|callers|table|sizes-all]
npx tsx sim/bot/opponent-profile-diag.ts --pool independent,punisher,self --hands 400 --seed 35200
npx vitest run tests/bot/preflop-audit-32a.test.ts
```
