//! Mutated-egg breeding model: the species outcome distribution for a mutated
//! egg from a parent pair, the reverse lookup (which parent pairs can mutate
//! into a target species), and the per-egg mutation chance for a cake.
//!
//! CODE-VERIFIED (native analysis of Palworld build 1.0.5.102999 — tylercamp/palcalc
//! PALWORLD-BREEDING-MECHANICS.md; re-checked by disassembling the shipped exe, 2026-11-23).
//!
//! Mutation fires per egg (each egg of a multi-egg cake rolls separately) at
//! [`mutation_rate`]. On a hit, the two parents' CombiRank (`breeding_power`)
//! give a band of target ranks, and each target resolves through the game's
//! nearest-rank search (minimise `|CombiRank - target|`, ties -> highest
//! `breeding_power_priority`, then lowest `table_index`) over every species
//! with `!ignore_combi`. Unlike ordinary breeding, the mutation call site
//! passes `excludeRecipeChildren = false` (`xor r9d, r9d` before
//! `call 0x142e713c0` in the shipped exe), so a unique-recipe child that is
//! not `ignore_combi` (e.g. Mau Cryst) IS a valid mutation outcome. The
//! legendary / raid / self-only species (Lyleen, Jetragon, Grizzbolt, ...)
//! stay out because the DATA flags them `IgnoreCombi`, not because of the
//! recipe filter -- which is why these odds agree with paldb.cc's mutation
//! calculator (pinned by `tests/mutation_paldb.rs`). If the winning species
//! has an Alpha form (`alpha_species`) the egg deterministically hatches as
//! that Alpha form instead.
//!
//! The native RNG draws `index = min(trunc(rand15 * n / 32767), n - 1)` from a
//! 15-bit source; this module models that as uniform over `0..n` (error
//! `< 1/32767`) and sums the resulting target range into exact rational
//! shares instead of sampling.
//!
//! Mutated eggs roll fresh IVs uniformly in `min_talent..=100` for HP/Attack/
//! Defense -- no parental inheritance, no cake IV bonus.

use std::collections::HashMap;

use pal_data::gamedata::{GameData, MutationSettings};

use crate::solver::config::CakeKind;

/// One species a mutated egg from a given parent pair can hatch as, with its
/// share of mutated eggs from that pair (every outcome's share sums to 1).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MutationOutcome {
    pub species: u16,
    pub alpha: bool,
    pub share: f64,
}

/// One unordered parent pair (`parent_a <= parent_b`, species-index order)
/// that can mutate into a given target species, with its share of that
/// pair's mutated eggs landing on the target.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MutationSource {
    pub parent_a: u16,
    pub parent_b: u16,
    pub share: f64,
}

/// One candidate parent for the pooled [`mutation_sources`] lookup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PoolEntry {
    pub species: u16,
    pub male: bool,
    pub female: bool,
}

/// Per-egg mutation chance for `cake`: the base rate plus the cake's bonus.
pub fn mutation_rate(gd: &GameData, cake: CakeKind) -> f64 {
    gd.game_settings().mutation.rate as f64 + cake.mutation_rate_bonus()
}

/// Species-level gender feasibility: some male of one species x some female
/// of the other, either direction (a species paired with itself needs both).
pub fn can_breed(gd: &GameData, a: u16, b: u16) -> bool {
    let (Some(sa), Some(sb)) = (gd.species_at(a), gd.species_at(b)) else {
        return false;
    };
    let a_male = sa.male_probability > 0.0;
    let a_female = sa.male_probability < 1.0;
    let b_male = sb.male_probability > 0.0;
    let b_female = sb.male_probability < 1.0;
    (a_male && b_female) || (a_female && b_male)
}

/// Outcome distribution of a mutated egg from species `a` x `b` (order
/// independent). Sorted by share desc, then species index.
pub fn mutation_outcomes(gd: &GameData, a: u16, b: u16) -> Vec<MutationOutcome> {
    let (Some(sa), Some(sb)) = (gd.species_at(a), gd.species_at(b)) else {
        return Vec::new();
    };
    let settings = &gd.game_settings().mutation;
    let (first, n) = target_range(sa.breeding_power as i32, sb.breeding_power as i32, settings);
    let cands = candidates(gd);
    let table = winner_table(&cands);
    let max_rank = table.len() as i32;
    if max_rank == 0 {
        return Vec::new();
    }

    let mut counts: HashMap<u16, (i64, bool)> = HashMap::new();
    for t in first..first + n {
        let clamped = t.min(max_rank).max(1);
        let winner = table[(clamped - 1) as usize];
        let Some(sp) = gd.species_at(winner) else {
            continue;
        };
        let alpha = sp.alpha_species.is_some();
        let hatched = sp.alpha_species.unwrap_or(winner);
        let entry = counts.entry(hatched).or_insert((0, alpha));
        entry.0 += 1;
    }

    let mut outcomes: Vec<MutationOutcome> = counts
        .into_iter()
        .map(|(species, (hits, alpha))| MutationOutcome {
            species,
            alpha,
            share: hits as f64 / n as f64,
        })
        .collect();
    outcomes.sort_by(|x, y| {
        y.share
            .partial_cmp(&x.share)
            .unwrap()
            .then(x.species.cmp(&y.species))
    });
    outcomes
}

/// Every unordered pair that can mutate into `target` (the hatched species,
/// after Alpha replacement). `pool = None` considers every species (gender
/// feasibility from `male_probability`); `pool = Some(entries)` restricts to
/// pairs drawable from the pool, honouring each entry's male/female flags
/// (duplicate species entries are OR'd together; a species paired with
/// itself needs both flags). Sorted by share desc, then `(parent_a, parent_b)`.
pub fn mutation_sources(
    gd: &GameData,
    target: u16,
    pool: Option<&[PoolEntry]>,
) -> Vec<MutationSource> {
    let cands = candidates(gd);
    let table = winner_table(&cands);
    let max_rank = table.len() as i32;
    if max_rank == 0 {
        return Vec::new();
    }

    // prefix[i] = count of table positions 1..=i whose hatched species == target.
    let mut prefix = vec![0i64; max_rank as usize + 1];
    for i in 1..=max_rank {
        let winner = table[(i - 1) as usize];
        let hatched = gd
            .species_at(winner)
            .map(|sp| sp.alpha_species.unwrap_or(winner))
            .unwrap_or(winner);
        prefix[i as usize] = prefix[(i - 1) as usize] + i64::from(hatched == target);
    }
    let is_target_at_max = prefix[max_rank as usize] - prefix[(max_rank - 1) as usize];

    let settings = &gd.game_settings().mutation;
    let hits = |rank_a: i32, rank_b: i32| -> (i32, i64) {
        let (first, n) = target_range(rank_a, rank_b, settings);
        let lo = first.max(1);
        let hi = first + n - 1;
        let within_hi = hi.min(max_rank - 1);
        let within_hits = if within_hi >= lo {
            prefix[within_hi as usize] - prefix[(lo - 1) as usize]
        } else {
            0
        };
        let over_lo = lo.max(max_rank);
        let over_count = if hi >= over_lo { hi - over_lo + 1 } else { 0 };
        (n, within_hits + i64::from(over_count) * is_target_at_max)
    };

    let mut out = Vec::new();
    match pool {
        None => {
            let n_species = gd.species_count() as u16;
            for a in 0..n_species {
                for b in a..n_species {
                    if !can_breed(gd, a, b) {
                        continue;
                    }
                    let (Some(sa), Some(sb)) = (gd.species_at(a), gd.species_at(b)) else {
                        continue;
                    };
                    let (n, h) = hits(sa.breeding_power as i32, sb.breeding_power as i32);
                    if h > 0 {
                        out.push(MutationSource {
                            parent_a: a,
                            parent_b: b,
                            share: h as f64 / n as f64,
                        });
                    }
                }
            }
        }
        Some(entries) => {
            let mut flags: HashMap<u16, (bool, bool)> = HashMap::new();
            for e in entries {
                let f = flags.entry(e.species).or_insert((false, false));
                f.0 |= e.male;
                f.1 |= e.female;
            }
            let mut species_list: Vec<u16> = flags.keys().copied().collect();
            species_list.sort_unstable();
            for (i, &a) in species_list.iter().enumerate() {
                let (a_male, a_female) = flags[&a];
                let Some(sa) = gd.species_at(a) else { continue };
                for &b in &species_list[i..] {
                    let (b_male, b_female) = flags[&b];
                    let feasible = if a == b {
                        a_male && a_female
                    } else {
                        (a_male && b_female) || (a_female && b_male)
                    };
                    if !feasible {
                        continue;
                    }
                    let Some(sb) = gd.species_at(b) else { continue };
                    let (n, h) = hits(sa.breeding_power as i32, sb.breeding_power as i32);
                    if h > 0 {
                        out.push(MutationSource {
                            parent_a: a,
                            parent_b: b,
                            share: h as f64 / n as f64,
                        });
                    }
                }
            }
        }
    }

    out.sort_by(|x, y| {
        y.share
            .partial_cmp(&x.share)
            .unwrap()
            .then(x.parent_a.cmp(&y.parent_a))
            .then(x.parent_b.cmp(&y.parent_b))
    });
    out
}

// ---- Internal nearest-rank search (no `GameData` dependency, so unit tests
// below can drive it with synthetic inputs). ----

/// One candidate for the nearest-rank search: a species' combi rank, its
/// tie-break priority (`breeding_power_priority`), and its row position
/// (`table_index`, the final tie-break).
#[derive(Debug, Clone, Copy)]
struct Candidate {
    species: u16,
    rank: i32,
    priority: i64,
    table_index: u16,
}

/// `true` if `a` wins the nearest-rank tie over `b`: higher priority, then
/// (on a further tie) lower `table_index`.
fn better(a: &Candidate, b: &Candidate) -> bool {
    if a.priority != b.priority {
        a.priority > b.priority
    } else {
        a.table_index < b.table_index
    }
}

/// Every species eligible as a mutation outcome (`!ignore_combi`).
fn candidates(gd: &GameData) -> Vec<Candidate> {
    (0..gd.species_count() as u16)
        .filter_map(|idx| {
            let sp = gd.species_at(idx)?;
            if sp.ignore_combi {
                return None;
            }
            Some(Candidate {
                species: idx,
                rank: sp.breeding_power as i32,
                priority: sp.breeding_power_priority as i64,
                table_index: sp.table_index,
            })
        })
        .collect()
}

/// The nearest-rank winner for every integer target `1..=max_rank` (index
/// `target - 1`), where `max_rank` is the highest rank among `cands`. Targets
/// above `max_rank` are not representable here; callers clamp to the last
/// entry. Nearest wins; equal distance -> highest priority; still equal ->
/// lowest `table_index`.
fn winner_table(cands: &[Candidate]) -> Vec<u16> {
    if cands.is_empty() {
        return Vec::new();
    }
    let mut sorted: Vec<&Candidate> = cands.iter().collect();
    sorted.sort_by_key(|c| c.rank);
    let max_rank = sorted.last().unwrap().rank;
    if max_rank < 1 {
        return Vec::new();
    }

    let mut table = Vec::with_capacity(max_rank as usize);
    for target in 1..=max_rank {
        let pos = sorted.partition_point(|c| c.rank < target);
        let right_rank = sorted.get(pos).map(|c| c.rank);
        let left_rank = if pos > 0 {
            Some(sorted[pos - 1].rank)
        } else {
            None
        };

        let (use_left, use_right) = match (left_rank, right_rank) {
            (Some(l), Some(r)) => {
                let dl = target - l;
                let dr = r - target;
                (dl <= dr, dr <= dl)
            }
            (Some(_), None) => (true, false),
            (None, Some(_)) => (false, true),
            (None, None) => unreachable!("cands is non-empty"),
        };

        let mut best: Option<&Candidate> = None;
        if use_left {
            let l = left_rank.unwrap();
            let mut i = pos;
            while i > 0 && sorted[i - 1].rank == l {
                i -= 1;
                let c = sorted[i];
                best = Some(match best {
                    None => c,
                    Some(b) => {
                        if better(c, b) {
                            c
                        } else {
                            b
                        }
                    }
                });
            }
        }
        if use_right {
            let r = right_rank.unwrap();
            let mut i = pos;
            while i < sorted.len() && sorted[i].rank == r {
                let c = sorted[i];
                best = Some(match best {
                    None => c,
                    Some(b) => {
                        if better(c, b) {
                            c
                        } else {
                            b
                        }
                    }
                });
                i += 1;
            }
        }
        table.push(best.unwrap().species);
    }
    table
}

/// `Q(x) = (round_to_nearest_even_f32(x + 0.5) as i32) >> 1`, the native
/// mutation formula's quantizer (R3, fn `0x142e72ea0`).
fn q(x: f32) -> i32 {
    ((x + 0.5f32).round_ties_even() as i32) >> 1
}

/// The mutation target range for parent ranks `rank_a`/`rank_b`: `(first
/// target, n)`, with each integer target in `first..first + n` drawn with
/// weight `1/n`. Symmetric in its arguments. `n` is clamped to at least 1.
fn target_range(rank_a: i32, rank_b: i32, settings: &MutationSettings) -> (i32, i32) {
    let m = rank_a.min(rank_b);
    let d = (rank_a - rank_b).abs();
    let n = q((m as f32 + m as f32) * settings.random_coefficient).max(1);
    let rank_term = q((m as f32 + m as f32) * settings.rank_coefficient);
    let diff_term = q((d as f32 + d as f32) * settings.rank_diff_penalty);
    let first = (rank_term + diff_term + 1).max(1);
    (first, n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> MutationSettings {
        MutationSettings {
            rate: 0.01,
            rank_coefficient: 0.5,
            rank_diff_penalty: 0.4,
            random_coefficient: 0.1,
            min_talent: 90,
        }
    }

    #[test]
    fn target_range_worked_examples() {
        let s = settings();
        assert_eq!(target_range(480, 480, &s), (241, 48));
        assert_eq!(target_range(3050, 2760, &s), (1497, 276));
        assert_eq!(target_range(70, 3080, &s), (1240, 7));
    }

    #[test]
    fn target_range_symmetric() {
        let s = settings();
        assert_eq!(target_range(3050, 2760, &s), target_range(2760, 3050, &s));
        assert_eq!(target_range(70, 3080, &s), target_range(3080, 70, &s));
    }

    #[test]
    fn target_range_clamps_n_to_one() {
        let s = settings();
        let (_, n) = target_range(1, 1, &s);
        assert_eq!(n, 1);
    }

    #[test]
    fn winner_table_nearest_wins() {
        let cands = [
            Candidate {
                species: 0,
                rank: 10,
                priority: 0,
                table_index: 0,
            },
            Candidate {
                species: 1,
                rank: 20,
                priority: 0,
                table_index: 1,
            },
        ];
        let table = winner_table(&cands);
        // target 12 is nearer rank 10 than rank 20.
        assert_eq!(table[11], 0);
        // target 18 is nearer rank 20 than rank 10.
        assert_eq!(table[17], 1);
    }

    #[test]
    fn winner_table_tie_breaks_on_priority_then_table_index() {
        let cands = [
            Candidate {
                species: 0,
                rank: 5,
                priority: 0,
                table_index: 0,
            },
            Candidate {
                species: 1,
                rank: 15,
                priority: 1,
                table_index: 0,
            },
            Candidate {
                species: 2,
                rank: 15,
                priority: 1,
                table_index: 5,
            },
            Candidate {
                species: 3,
                rank: 15,
                priority: 0,
                table_index: 1,
            },
        ];
        // target 10 is equidistant (5) from rank 5 and rank 15. The rank-15
        // group's highest priority (1) wins over rank 5's priority 0.
        let table = winner_table(&cands);
        assert_eq!(table[9], 1); // target 10 -> species 1 (priority 1, table_index 0)

        // Among the rank-15 candidates (species 1 & 2) with equal priority,
        // lowest table_index (species 1) wins at an exact-rank target.
        assert_eq!(table[14], 1); // target 15
    }

    #[test]
    fn winner_table_beyond_max_rank_uses_last_entry() {
        let cands = [
            Candidate {
                species: 0,
                rank: 10,
                priority: 0,
                table_index: 0,
            },
            Candidate {
                species: 1,
                rank: 20,
                priority: 0,
                table_index: 1,
            },
        ];
        let table = winner_table(&cands);
        assert_eq!(table.len(), 20);
        // Caller clamps target 999 -> index 19 (the max-rank entry).
        assert_eq!(table[19], 1);
    }
}
