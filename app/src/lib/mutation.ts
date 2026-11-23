// Pure helpers for the mutation panel (components/mutation-panel.tsx). No
// React here — just the arithmetic/formatting both MutationOutcomes and
// MutationSources need, plus the roster -> pool adapter bridging the save's
// RosterCounts into the C4 `MutationPoolEntry[]` shape `mutation_sources`
// takes as its `owned` filter.
//
// Rates/shares themselves are never computed here — they come straight off
// the `mutation_outcomes` / `mutation_sources` command results (R3,
// mechanics-wave.md). This file only turns those numbers into per-egg odds
// and display strings.

import type { MutationPoolEntry, RosterCounts } from "./types";

/** Per-egg chance of THIS specific mutated-species outcome: the egg first has
 *  to mutate at all (`rate`), then land on this species within the mutation
 *  roll (`share`). */
export function perEggChance(rate: number, share: number): number {
  return rate * share;
}

/** Expected eggs to hatch (at this rate) before one lands on this outcome —
 *  the mean of a geometric distribution, `1 / p`. `Infinity` when `p` is 0
 *  (rate or share is zero, so it can never happen). */
export function expectedEggs(rate: number, share: number): number {
  const p = rate * share;
  return p > 0 ? 1 / p : Infinity;
}

/** Format a 0-1 share as a percent with one decimal (`"29.2%"`). Positive
 *  shares that round to 0.0% still read as non-zero (`"<0.1%"`); an exact
 *  zero renders as `"0.0%"`. */
export function fmtShare(share: number): string {
  if (share > 0 && share < 0.0005) return "<0.1%";
  return `${(share * 100).toFixed(1)}%`;
}

/** Format an expected-eggs count as `"\u2248 343 eggs"` (thousands-separated,
 *  singular `"egg"` for exactly 1), or an em dash for a non-finite/undefined
 *  (impossible) outcome. */
export function fmtEggs(n: number): string {
  if (!Number.isFinite(n)) return "\u2014";
  const rounded = Math.max(1, Math.round(n));
  return `\u2248 ${rounded.toLocaleString()} ${rounded === 1 ? "egg" : "eggs"}`;
}

/** Adapt the loaded save's roster tallies into the `mutation_sources`
 *  `owned` pool filter: one entry per species the player owns at least one
 *  of (either gender), carrying which genders are actually available.
 *  Species with neither gender (shouldn't occur, but a malformed save could
 *  report it) are dropped rather than sent as a useless entry. */
export function rosterToPool(roster: RosterCounts): MutationPoolEntry[] {
  const out: MutationPoolEntry[] = [];
  for (const [id, count] of Object.entries(roster)) {
    const male = count.male > 0;
    const female = count.female > 0;
    if (!male && !female) continue;
    out.push({ id, male, female });
  }
  return out;
}
