//! Inheritance probability model. Passive-skill weight distributions come from
//! `pal_data::InheritanceWeights` (extracted game data) — NEVER hardcoded here.
//! IV inheritance uses the code-verified set model below, driven by the pack's
//! `GameSettings.combi_talent_inherit_num` weights.
//!
//! Model:
//! - Passives: two independent rolls over the deduplicated union of both
//!   parents' passives. Roll X = #inherited directly, weights
//!   `passive_inherit` (shipped [4,3,2,1] -> 40/30/20/10% for 1..=4).
//!   Roll Y = #random extras, weights `passive_random_add`; extras only fill
//!   remaining slots (cap 4 total). Parent identity/gender irrelevant.
//! - IVs ("talents"): [`iv_inherit_set_distribution`] gives the distribution
//!   of the INHERITED SET (not a count), per
//!   `CODE-VERIFIED (native analysis of Palworld build 1.0.5.102999 —
//!   tylercamp/palcalc PALWORLD-BREEDING-MECHANICS.md; re-checked by
//!   disassembling the shipped exe, 2026-11-23)`; each IV present in only one
//!   relevant parent halves the chance of inheriting it from the right side.
//!
//! The frozen count-based passives API below is what the solver core consumes;
//! the oracle test-suite (ported from palcalc's numeric fixtures) pins exact
//! expected values for passives. IV set-distribution values are pinned by
//! `tests/iv_patterns.rs`.
//!
//! Ports (MIT, github.com/tylercamp/palcalc@master):
//! `PalCalc.Solver/Probabilities/Passives.cs`, constants from
//! `PalCalc.Model/GameConstants.cs`. All passive probability tables are
//! normalized FROM the raw `InheritanceWeights` arrays at call time, never
//! baked in.

use pal_data::InheritanceWeights;

/// Max passive-skill slots on a pal (palcalc `GameConstants.MaxTotalPassives`).
const MAX_TOTAL_PASSIVES: usize = 4;

/// Bitmask for HP in an inherited-IV-set mask (see [`iv_inherit_set_distribution`]).
pub const IV_HP: u8 = 1;
/// Bitmask for Attack in an inherited-IV-set mask.
pub const IV_ATTACK: u8 = 2;
/// Bitmask for Defense in an inherited-IV-set mask.
pub const IV_DEFENSE: u8 = 4;

/// Normalize a raw weight array into a probability distribution (sums to 1).
/// Returns all-zero if the weights sum to <= 0.
fn normalize(weights: &[f32]) -> Vec<f64> {
    let sum: f64 = weights.iter().map(|&w| w as f64).sum();
    if sum <= 0.0 {
        return vec![0.0; weights.len()];
    }
    weights.iter().map(|&w| w as f64 / sum).collect()
}

/// P(child inherits exactly `n` passives DIRECTLY from the parent pool), the
/// normalized `passive_inherit` distribution. `n == 0` is impossible (a child
/// always inherits at least one), matching palcalc `PassiveProbabilityDirect`
/// (defaults 40/30/20/10% for n = 1/2/3/4).
pub fn passive_inherit_probability(n: usize, weights: &InheritanceWeights) -> f64 {
    if n == 0 {
        return 0.0;
    }
    normalize(&weights.passive_inherit).get(n - 1).copied().unwrap_or(0.0)
}

/// P(child gains exactly `n` RANDOM extra passives), the normalized
/// `passive_random_add` distribution indexed from 0. The roll picks an index in
/// `[0, len-1]`, so with the shipped 4-element array 4 random extras are
/// impossible — matching palcalc `PassiveRandomAddedProbability`
/// (defaults 40/30/20/10% for n = 0/1/2/3, 0% for 4).
pub fn passive_random_added_probability(n: usize, weights: &InheritanceWeights) -> f64 {
    normalize(&weights.passive_random_add).get(n).copied().unwrap_or(0.0)
}


/// P(child ends up with ALL `num_desired` target passives out of a
/// deduplicated parent pool of `pool_size` (which contains the desired ones),
/// with exactly `num_final` total passives on the child).
///
/// # Formula
/// Sums, over each possible direct-inherit roll `x` in
/// `num_desired..=MAX_TOTAL_PASSIVES`, the joint probability of that roll
/// yielding all desired passives AND the complementary random-add roll filling
/// the child to exactly `num_final` slots:
///
/// - **P(direct)** = P(inherit exactly `x`) scaled by the fraction of size-`x`
///   subsets of the pool that contain the whole desired set. When the pool is
///   smaller than the roll, only `min(x, pool_size)` are actually inherited
///   (palcalc `actualNumInheritedFromParent`); the direct roll probability
///   still uses the un-clamped `x`. The subset fraction is
///   `C(pool-desired, irrelevant) / C(pool, actual)`, or `1/C(pool, desired)`
///   when no irrelevant passive is inherited, or just P(inherit `x`) when
///   nothing is desired.
/// - **P(random)** = P(exactly `num_final - actual` random extras), except when
///   `num_final == MAX_TOTAL_PASSIVES` (all 4 slots), where any surplus roll
///   still lands at the cap, so the *cumulative* "at least N random" variant is
///   used instead.
///
/// Mirrors palcalc `Probabilities.Passives.ProbabilityInheritedTargetPassives`.
/// Pinned by `tests/oracle_passives.rs` against palcalc's
/// `PassivesProbabilitiesTests_Final{0..4}` fixtures (70 cases).
pub fn prob_inherited_target_passives(
    pool_size: usize,
    num_desired: usize,
    num_final: usize,
    weights: &InheritanceWeights,
) -> f64 {
    let direct = normalize(&weights.passive_inherit);
    let random = normalize(&weights.passive_random_add);

    // P(inherit exactly n directly); n == 0 impossible.
    let direct_prob = |n: usize| -> f64 {
        if n == 0 {
            0.0
        } else {
            direct.get(n - 1).copied().unwrap_or(0.0)
        }
    };
    // P(exactly n random extras).
    let random_prob = |n: usize| -> f64 { random.get(n).copied().unwrap_or(0.0) };
    // P(at least n random extras).
    let random_at_least =
        |n: usize| -> f64 { (n..=MAX_TOTAL_PASSIVES).map(random_prob).sum() };

    let mut total = 0.0;
    for num_inherited in num_desired..=MAX_TOTAL_PASSIVES {
        // We may roll to inherit more passives than the pool actually has; the
        // extra rolls change nothing (still bounded by the pool size).
        let actual = num_inherited.min(pool_size);
        // Invariant on valid inputs (pool always contains the desired set):
        // actual >= num_desired. Guard defensively against underflow.
        if actual < num_desired {
            continue;
        }
        let num_irrelevant_parent = actual - num_desired;
        let num_irrelevant_random = num_final.saturating_sub(actual);
        if actual + num_irrelevant_random > num_final {
            continue;
        }

        let got_required_from_parent = if num_desired == 0 {
            direct_prob(num_inherited)
        } else if num_irrelevant_parent == 0 {
            direct_prob(num_inherited) / choose(pool_size, num_desired)
        } else {
            let combos_with_irrelevant = choose(pool_size - num_desired, num_irrelevant_parent);
            let combos_any = choose(pool_size, actual);
            (combos_with_irrelevant / combos_any) * direct_prob(num_inherited)
        };

        let got_exact_required_random = if num_final == MAX_TOTAL_PASSIVES {
            random_at_least(num_irrelevant_random)
        } else {
            random_prob(num_irrelevant_random)
        };

        total += got_required_from_parent * got_exact_required_random;
    }

    total
}

/// Special-cake variant of [`prob_inherited_target_passives`]: the direct-inherit
/// roll `X` is FORCED to 4 (`PassiveInheritCountOverride=4` from
/// `DA_BreedingItemEffectData`, palcalc #208), still capped by the pool size, so
/// the actual number inherited is `min(4, pool_size)`. The random-add roll `Y`
/// is unchanged.
///
/// This is [`prob_inherited_target_passives`] evaluated at the single term
/// `num_inherited = 4` with `P(X=4)` replaced by `1.0` (X no longer rolled). All
/// other math — the subset fraction that the inherited set contains the desired
/// passives, and the random-fill distribution — is identical. Purely ADDITIVE:
/// the base function and its oracle fixtures are untouched.
pub fn prob_inherited_target_passives_forced(
    pool_size: usize,
    num_desired: usize,
    num_final: usize,
    weights: &InheritanceWeights,
) -> f64 {
    let random = normalize(&weights.passive_random_add);
    let random_prob = |n: usize| -> f64 { random.get(n).copied().unwrap_or(0.0) };
    let random_at_least =
        |n: usize| -> f64 { (n..=MAX_TOTAL_PASSIVES).map(random_prob).sum() };

    // X is forced to 4; the pool caps how many are actually inherited.
    let actual = MAX_TOTAL_PASSIVES.min(pool_size);
    if actual < num_desired {
        return 0.0;
    }
    let num_irrelevant_parent = actual - num_desired;
    let num_irrelevant_random = num_final.saturating_sub(actual);
    if actual + num_irrelevant_random > num_final {
        return 0.0;
    }

    // P(the forced size-`actual` inherited set contains all desired passives).
    let got_required_from_parent = if num_desired == 0 {
        1.0
    } else if num_irrelevant_parent == 0 {
        1.0 / choose(pool_size, num_desired)
    } else {
        let combos_with_irrelevant = choose(pool_size - num_desired, num_irrelevant_parent);
        let combos_any = choose(pool_size, actual);
        combos_with_irrelevant / combos_any
    };

    let got_exact_required_random = if num_final == MAX_TOTAL_PASSIVES {
        random_at_least(num_irrelevant_random)
    } else {
        random_prob(num_irrelevant_random)
    };

    got_required_from_parent * got_exact_required_random
}

/// P(child inherits all `num_required` relevant IV categories from its
/// parents). `required` is a bitmask of [`IV_HP`]/[`IV_ATTACK`]/[`IV_DEFENSE`];
/// `num_single_relevant_parent` of those categories are carried by only ONE
/// parent (each such category independently halves the odds — the extra
/// "right parent" coin flip).
///
/// # Formula
/// `sum over every inherited-set mask M with M & required == required of
/// iv_inherit_set_distribution(talent_weights)[M]`, times
/// `0.5 ^ num_single_relevant_parent`. Returns `1.0` when `required == 0`.
///
/// `CODE-VERIFIED (native analysis of Palworld build 1.0.5.102999 —
/// tylercamp/palcalc PALWORLD-BREEDING-MECHANICS.md; re-checked by
/// disassembling the shipped exe, 2026-11-23)`. Pinned by `tests/iv_patterns.rs`.
pub fn prob_inherited_target_ivs(required: u8, num_single_relevant_parent: usize, talent_weights: &[u32]) -> f64 {
    if required == 0 {
        return 1.0;
    }
    let dist = iv_inherit_set_distribution(talent_weights);
    let mut sum = 0.0;
    for (mask, p) in dist.iter().enumerate() {
        if (mask as u8) & required == required {
            sum += p;
        }
    }
    sum * 0.5f64.powi(num_single_relevant_parent as i32)
}

/// Distribution of the INHERITED IV SET (indexed by bitmask of
/// [`IV_HP`]/[`IV_ATTACK`]/[`IV_DEFENSE`], so `[f64; 8]`), from the native
/// 2-step roll in `GameSettings.combi_talent_inherit_num` (pack: `[3, 2, 1]`).
///
/// Pattern (native fn `0x142e909b0`): `category = WeightedIndex(weights)`.
/// `weights[0]` (3) is the SINGLE-stat category: branch uniformly over
/// `{HP}`, `{Attack}`, `{Defense}`. `weights[1]` (2) is the PAIR category:
/// branch uniformly over `{HP,Attack,Defense}`, `{HP,Defense}`, `{HP,Attack}`.
/// `weights[2]` (1) is the ALL-THREE category: always `{HP,Attack,Defense}`.
/// Missing weight entries count as 0; `{Attack,Defense}` alone never occurs.
///
/// IMPORTANT: `talent_weights` are NOT "P(exactly 1/2/3 stats inherited)" —
/// the old count model (`IvModel::{Empirical,Cdo}`) conflated the weighted
/// category index with an inherit-count distribution and is wrong; this
/// function replaces it entirely.
///
/// `CODE-VERIFIED (native analysis of Palworld build 1.0.5.102999 —
/// tylercamp/palcalc PALWORLD-BREEDING-MECHANICS.md; re-checked by
/// disassembling the shipped exe, 2026-11-23)`.
pub fn iv_inherit_set_distribution(talent_weights: &[u32]) -> [f64; 8] {
    let get = |i: usize| talent_weights.get(i).copied().unwrap_or(0) as f64;
    let raw = [get(0), get(1), get(2)];
    let sum: f64 = raw.iter().sum();
    let mut out = [0.0f64; 8];
    if sum <= 0.0 {
        return out;
    }
    let (p_single, p_pair, p_triple) = (raw[0] / sum, raw[1] / sum, raw[2] / sum);
    out[IV_HP as usize] += p_single / 3.0;
    out[IV_ATTACK as usize] += p_single / 3.0;
    out[IV_DEFENSE as usize] += p_single / 3.0;
    out[(IV_HP | IV_ATTACK | IV_DEFENSE) as usize] += p_pair / 3.0;
    out[(IV_HP | IV_DEFENSE) as usize] += p_pair / 3.0;
    out[(IV_HP | IV_ATTACK) as usize] += p_pair / 3.0;
    out[(IV_HP | IV_ATTACK | IV_DEFENSE) as usize] += p_triple;
    out
}

/// n choose k as f64, valid for the small n used in breeding math.
pub fn choose(n: usize, k: usize) -> f64 {
    if k > n {
        return 0.0;
    }
    let k = k.min(n - k);
    let mut result = 1.0f64;
    for i in 0..k {
        result = result * (n - i) as f64 / (i + 1) as f64;
    }
    result
}
