//! Mutated-egg model tests against the real embedded pack (see `R3` in the
//! mechanics wave spec). No pinned species names: the pack data is being
//! regenerated this wave, so tests only check invariants and symmetries that
//! hold for ANY species data, plus the hand-derived settings-only arithmetic
//! in `pal_solver::mutation`'s private unit tests.

use pal_data::GameData;
use pal_solver::mutation::{can_breed, mutation_outcomes, mutation_rate, mutation_sources, PoolEntry};
use pal_solver::solver::config::CakeKind;

#[test]
fn mutation_outcomes_shares_are_valid_distributions() {
    let gd = GameData::get();
    let n = gd.species_count() as u16;
    let step = (n / 40).max(1);
    let mut a = 0u16;
    while a < n {
        let b = (a + step / 2) % n;
        let outcomes = mutation_outcomes(gd, a, b);
        assert!(!outcomes.is_empty(), "no outcomes for pair ({a}, {b})");

        let total: f64 = outcomes.iter().map(|o| o.share).sum();
        assert!(
            (total - 1.0).abs() < 1e-9,
            "shares for ({a}, {b}) sum to {total}, want 1"
        );

        for w in outcomes.windows(2) {
            assert!(
                w[0].share >= w[1].share,
                "outcomes for ({a}, {b}) not sorted desc by share"
            );
        }

        for o in &outcomes {
            let sp = gd.species_at(o.species).expect("outcome species index in range");
            assert!(!sp.ignore_combi, "mutation outcome {} is ignore_combi", o.species);
            assert_eq!(
                o.alpha,
                sp.alpha_species.is_some(),
                "outcome {}: alpha flag {} does not match species_at(species).alpha_species.is_some() ({})",
                o.species,
                o.alpha,
                sp.alpha_species.is_some()
            );
        }

        a += step;
    }
}

#[test]
fn mutation_outcomes_symmetric() {
    let gd = GameData::get();
    let n = gd.species_count() as u16;
    let step = (n / 40).max(1);
    let mut a = 0u16;
    while a < n {
        let b = (a + step / 3 + 1) % n;
        assert_eq!(mutation_outcomes(gd, a, b), mutation_outcomes(gd, b, a));
        a += step;
    }
}

#[test]
fn mutation_sources_round_trip() {
    let gd = GameData::get();
    let n = gd.species_count() as u16;
    let step = (n / 5).max(1);
    let mut a = 0u16;
    let mut checked = 0;
    while a < n && checked < 5 {
        let b = (a + 7) % n;
        if can_breed(gd, a, b) {
            let outcomes = mutation_outcomes(gd, a, b);
            for o in &outcomes {
                let sources = mutation_sources(gd, o.species, None);
                let found = sources
                    .iter()
                    .find(|s| (s.parent_a == a && s.parent_b == b) || (s.parent_a == b && s.parent_b == a));
                let found = found.unwrap_or_else(|| {
                    panic!(
                        "pair ({a}, {b}) outcome {} (share {}) missing from mutation_sources",
                        o.species, o.share
                    )
                });
                assert!(
                    (found.share - o.share).abs() < 1e-9,
                    "round-trip share mismatch for ({a}, {b}) -> {}: {} vs {}",
                    o.species,
                    found.share,
                    o.share
                );
            }
            checked += 1;
        }
        a += step;
    }
    assert!(checked > 0, "no feasible pair found to round-trip");
}

#[test]
fn mutation_sources_pool_self_pair_needs_both_genders() {
    let gd = GameData::get();
    // Pick a species with a mixed gender ratio so it is normally self-breedable.
    let species = gd
        .species()
        .enumerate()
        .find_map(|(i, sp)| {
            if sp.male_probability > 0.0 && sp.male_probability < 1.0 {
                Some(i as u16)
            } else {
                None
            }
        })
        .expect("at least one mixed-gender species in the pack");

    let pool = [PoolEntry {
        species,
        male: true,
        female: false,
    }];
    let sources = mutation_sources(gd, species, Some(&pool));
    assert!(
        !sources.iter().any(|s| s.parent_a == species && s.parent_b == species),
        "male-only pool entry produced a self-pair"
    );
}

#[test]
fn mutation_rate_matches_cakes() {
    let gd = GameData::get();
    assert!((mutation_rate(gd, CakeKind::Normal) - 0.01).abs() < 1e-6);
    assert!((mutation_rate(gd, CakeKind::DeluxeVegetable) - 0.03).abs() < 1e-6);
}
