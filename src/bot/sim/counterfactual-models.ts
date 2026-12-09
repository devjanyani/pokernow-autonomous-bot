// ============================================================
// Phase 3.2G: the continuation models the counterfactual evaluator is run under (simulator only).
//
// Hero's continuation is always version 2 (seed 7, 150 samples, as the bench Hero): the estimand is "this action, then version 2".
// The opponent models are the existing simulator policies, unchanged; disagreement between them is model uncertainty:
//   v2                    version 2 self-play opponents (seed 500 + slot, 150 samples, as the 3.2B-3.2F benches)
//   tight                 the independent 'nit' policy (src/bot/sim/independent.ts)
//   loose-passive         the 'loose-passive' archetype (src/bot/sim/policies.ts)
//   adaptive              the Phase 3.2F adaptive opponent, with the profile state stored in the fixture
//                         (modelState.adaptiveProfiles) or, for `adaptiveFlagged`, Hero credibly flagged as an
//                         over-folder in every bucket (so its exploit is active, not dormant)
// Nothing here is imported by the extension.
// ============================================================

import { adaptivePolicy, PlayerProfile } from './adaptive';
import { ContinuationModel, DecisionFixture } from './counterfactual';
import { nitPolicy } from './independent';
import { archetypePolicy, botPolicy } from './policies';
import { Policy } from './table';

export const HERO_CONTINUATION = { engine: 'v2' as const, seed: 7, samples: 150 };
export const OPP_SAMPLES = 150;

const heroV2 = (): Policy => botPolicy({ ...HERO_CONTINUATION, name: 'hero-v2' });
const others = (fx: DecisionFixture) => fx.config.seats.filter((s) => s.seat !== fx.heroSeat);

function model(name: string, make: (slot: number, fx: DecisionFixture, playerId: string) => Policy): ContinuationModel {
  return {
    name,
    build(fx) {
      const opponents = new Map<number, Policy>();
      others(fx).forEach((s, slot) => opponents.set(s.seat, make(slot, fx, s.playerId)));
      return { opponents, hero: heroV2() };
    },
  };
}

export const v2Model = (): ContinuationModel => model('v2', (slot) => botPolicy({ engine: 'v2', seed: 500 + (slot % 8), samples: OPP_SAMPLES, name: 'bot-v2' }));
export const tightModel = (): ContinuationModel => model('tight', () => nitPolicy());
export const loosePassiveModel = (): ContinuationModel => model('loose-passive', () => archetypePolicy('loose-passive'));

/** A profile that the adaptive opponent treats as credibly over-folding in every bucket (97% over 40 chances; 3-bets 28/30). */
export const OVERFOLDER_PROFILE: PlayerProfile = { open: { BB: { n: 40, f: 39 }, other: { n: 40, f: 39 } }, threeBet: { n: 30, f: 28 } };

export function adaptiveModel(flagHero = false): ContinuationModel {
  return model(flagHero ? 'adaptive(hero flagged)' : 'adaptive', (slot, fx) => {
    const p = adaptivePolicy({ seed: 500 + (slot % 8), samples: OPP_SAMPLES });
    const stored = (fx.modelState?.adaptiveProfiles ?? []) as [string, PlayerProfile][];
    for (const [id, pr] of stored) p.profiles.set(id, JSON.parse(JSON.stringify(pr)));
    if (flagHero) {
      const heroId = fx.config.seats.find((s) => s.seat === fx.heroSeat)!.playerId;
      p.profiles.set(heroId, JSON.parse(JSON.stringify(OVERFOLDER_PROFILE)));
    }
    return p;
  });
}

export const MODELS: Record<string, () => ContinuationModel> = {
  v2: v2Model,
  tight: tightModel,
  'loose-passive': loosePassiveModel,
  'adaptive-flagged': () => adaptiveModel(true),
};
