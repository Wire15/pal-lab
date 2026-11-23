//! IV inheritance set-model tests (rule R2 of the mechanics truth-up wave).
//! Pins [`iv_inherit_set_distribution`] and [`prob_inherited_target_ivs`]
//! against the hand-derived table in the shared spec, plus an independent
//! brute-force enumeration of the native 2-step roll.
//!
//! `CODE-VERIFIED (native analysis of Palworld build 1.0.5.102999 —
//! tylercamp/palcalc PALWORLD-BREEDING-MECHANICS.md; re-checked by
//! disassembling the shipped exe, 2026-11-23)`.

use pal_data::GameData;
use pal_solver::probabilities::{
    iv_inherit_set_distribution, prob_inherited_target_ivs, IV_ATTACK, IV_DEFENSE, IV_HP,
};

const TOL: f64 = 1e-12;

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < TOL
}

/// (a) The pack's `[3, 2, 1]` weights produce the exact table from the shared
/// spec: singles 1/6 each, the two non-triple pairs 1/9 each, the triple set
/// 5/18, `{Atk,Def}` and the empty set 0, and the whole distribution sums to 1.
#[test]
fn distribution_matches_hand_derived_table() {
    let dist = iv_inherit_set_distribution(&[3, 2, 1]);

    assert!(close(dist[IV_HP as usize], 1.0 / 6.0), "{{HP}} = {}", dist[IV_HP as usize]);
    assert!(close(dist[IV_ATTACK as usize], 1.0 / 6.0), "{{Atk}} = {}", dist[IV_ATTACK as usize]);
    assert!(close(dist[IV_DEFENSE as usize], 1.0 / 6.0), "{{Def}} = {}", dist[IV_DEFENSE as usize]);
    assert!(close(dist[(IV_HP | IV_ATTACK) as usize], 1.0 / 9.0), "{{HP,Atk}}");
    assert!(close(dist[(IV_HP | IV_DEFENSE) as usize], 1.0 / 9.0), "{{HP,Def}}");
    assert!(close(dist[(IV_HP | IV_ATTACK | IV_DEFENSE) as usize], 5.0 / 18.0), "{{HP,Atk,Def}}");
    assert!(close(dist[(IV_ATTACK | IV_DEFENSE) as usize], 0.0), "{{Atk,Def}} never occurs");
    assert!(close(dist[0], 0.0), "{{}} never occurs");

    let sum: f64 = dist.iter().sum();
    assert!(close(sum, 1.0), "distribution must sum to 1, got {sum}");
}

/// (b) Superset probabilities for every non-empty required mask, against the
/// exact fractions in the shared spec.
#[test]
fn superset_probabilities_match_table() {
    let cases: [(u8, f64); 7] = [
        (IV_HP, 2.0 / 3.0),
        (IV_ATTACK, 5.0 / 9.0),
        (IV_DEFENSE, 5.0 / 9.0),
        (IV_HP | IV_ATTACK, 7.0 / 18.0),
        (IV_HP | IV_DEFENSE, 7.0 / 18.0),
        (IV_ATTACK | IV_DEFENSE, 5.0 / 18.0),
        (IV_HP | IV_ATTACK | IV_DEFENSE, 5.0 / 18.0),
    ];
    for (required, expected) in cases {
        let got = prob_inherited_target_ivs(required, 0, &[3, 2, 1]);
        assert!(close(got, expected), "required={required:#05b}: got {got}, want {expected}");
    }
}

/// (c) Independent brute-force check: literally enumerate the native
/// `WeightedIndex` as 6 equally-likely weight "tickets" (3 single-category + 2
/// pair-category + 1 triple-category, matching `[3,2,1]`), each crossed with 3
/// equally-likely uniform branches (`category` roll pseudocode in R2), for 18
/// equally-weighted outcomes total. Compares the resulting set distribution
/// against [`iv_inherit_set_distribution`]'s closed form.
#[test]
fn brute_force_enumeration_matches_closed_form() {
    // ticket 0..3 = single-stat category (weight 3), 3..5 = pair category
    // (weight 2), 5 = all-three category (weight 1): 6 tickets total.
    let mut counts = [0u32; 8];
    let total_outcomes = 6 * 3; // 18
    for ticket in 0..6u8 {
        for branch in 0..3u8 {
            let mask: u8 = if ticket < 3 {
                // Category 0 (single): branch 0/1/2 -> HP/Atk/Def.
                match branch {
                    0 => IV_HP,
                    1 => IV_ATTACK,
                    _ => IV_DEFENSE,
                }
            } else if ticket < 5 {
                // Category 1 (pair): branch 0/1/2 -> {HP,Atk,Def}/{HP,Def}/{HP,Atk}.
                match branch {
                    0 => IV_HP | IV_ATTACK | IV_DEFENSE,
                    1 => IV_HP | IV_DEFENSE,
                    _ => IV_HP | IV_ATTACK,
                }
            } else {
                // Category 2 (all three): every branch lands on the same set.
                IV_HP | IV_ATTACK | IV_DEFENSE
            };
            counts[mask as usize] += 1;
        }
    }

    let brute: [f64; 8] = std::array::from_fn(|i| counts[i] as f64 / total_outcomes as f64);
    let closed = iv_inherit_set_distribution(&[3, 2, 1]);
    for mask in 0..8 {
        assert!(
            close(brute[mask], closed[mask]),
            "mask {mask:#05b}: brute {} vs closed {}",
            brute[mask],
            closed[mask]
        );
    }
}

/// (d) Each IV present on only one relevant parent independently halves the
/// result (a per-stat coin flip for which parent's value is taken).
#[test]
fn single_relevant_parent_halves_per_stat() {
    let base = prob_inherited_target_ivs(IV_HP, 0, &[3, 2, 1]);
    let one = prob_inherited_target_ivs(IV_HP, 1, &[3, 2, 1]);
    let two = prob_inherited_target_ivs(IV_HP | IV_ATTACK, 2, &[3, 2, 1]);
    let two_base = prob_inherited_target_ivs(IV_HP | IV_ATTACK, 0, &[3, 2, 1]);

    assert!(close(one, base * 0.5), "one single-relevant stat halves once");
    assert!(close(two, two_base * 0.25), "two single-relevant stats halve twice");
}

/// (e) `required == 0` is always `1.0` (nothing to inherit).
#[test]
fn required_zero_is_always_satisfied() {
    assert_eq!(prob_inherited_target_ivs(0, 0, &[3, 2, 1]), 1.0);
    assert_eq!(prob_inherited_target_ivs(0, 5, &[]), 1.0);
}

/// (f) The pack's `combi_talent_inherit_num` is exactly `[3, 2, 1]`.
#[test]
fn pack_weights_are_3_2_1() {
    let gd = GameData::get();
    assert_eq!(gd.game_settings().combi_talent_inherit_num, vec![3, 2, 1]);
}
