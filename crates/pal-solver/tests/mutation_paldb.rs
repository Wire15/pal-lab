//! Independent cross-check of the mutation species model against paldb.cc.
//!
//! `mutation.rs` is derived from the game's native code. paldb.cc publishes
//! mutation odds per parent pair that it describes as "derived from the results
//! of many tests". The two were produced independently, so agreement on every
//! sampled pair is strong evidence that the formula, the rounding, the
//! `IgnoreCombi` candidate pool and the priority tie-break are all right.
//!
//! The fixture (`fixtures/paldb_mutation_odds.json`, fetched 2026-11-23) holds
//! 25 pairs spanning the rank range, including self-pairs and legendary parents.

use std::collections::HashMap;

use pal_data::GameData;
use pal_solver::mutation::mutation_outcomes;
use serde::Deserialize;

#[derive(Deserialize)]
struct Fixture {
    pairs: Vec<Pair>,
}

#[derive(Deserialize)]
struct Pair {
    a: String,
    b: String,
    /// `(species id, percent of mutated eggs rounded to 1 decimal)`.
    outcomes: Vec<(String, f64)>,
}

/// paldb rounds to one decimal, so a true share can sit up to 0.05pp away.
const ROUNDING_SLACK_PP: f64 = 0.0501;

#[test]
fn mutation_odds_match_paldb_for_every_sampled_pair() {
    let gd = GameData::get();
    let fixture: Fixture = serde_json::from_str(include_str!("fixtures/paldb_mutation_odds.json"))
        .expect("fixture parses");
    assert_eq!(fixture.pairs.len(), 25, "fixture pair count");

    for pair in &fixture.pairs {
        let a = gd
            .species_index(&pair.a)
            .unwrap_or_else(|| panic!("unknown species {}", pair.a));
        let b = gd
            .species_index(&pair.b)
            .unwrap_or_else(|| panic!("unknown species {}", pair.b));

        let ours: HashMap<u16, f64> = mutation_outcomes(gd, a, b)
            .into_iter()
            .map(|o| (o.species, o.share * 100.0))
            .collect();
        let theirs: HashMap<u16, f64> = pair
            .outcomes
            .iter()
            .map(|(id, pct)| {
                (
                    gd.species_index(id)
                        .unwrap_or_else(|| panic!("unknown outcome species {id}")),
                    *pct,
                )
            })
            .collect();

        assert_eq!(
            ours.len(),
            theirs.len(),
            "{} x {}: outcome count differs (ours {ours:?}, paldb {theirs:?})",
            pair.a,
            pair.b
        );
        for (species, pct) in &theirs {
            let got = ours.get(species).unwrap_or_else(|| {
                panic!(
                    "{} x {}: paldb lists species #{species} but the model does not",
                    pair.a, pair.b
                )
            });
            assert!(
                (got - pct).abs() <= ROUNDING_SLACK_PP,
                "{} x {}: species #{species} share {got:.3}% vs paldb {pct}%",
                pair.a,
                pair.b
            );
        }
    }
}
