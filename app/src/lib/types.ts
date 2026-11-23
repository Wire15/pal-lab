// Mirrors the serde JSON shapes of crates/pal-data/src/types.rs.
// GUIDs are [u8; 16] in Rust, which serde emits as a JSON array of 16 numbers.

export type Gender = "Male" | "Female";

/** GUID as serialized by serde: a 16-element byte array. */
export type Guid = number[];

export interface IvSet {
  hp: number;
  attack: number;
  defense: number;
}

export type ContainerKind =
  | "Party"
  | "Palbox"
  | "Base"
  | "ViewingCage"
  | "GlobalPalStorage"
  | "DimensionalPalStorage"
  | "Unknown";

export interface OwnedPal {
  instance_id: Guid;
  /** Species id with any BOSS_/PREDATOR_/GYM_ prefix stripped. */
  character_id: string;
  /** Field-boss origin (BOSS_/Boss_ prefix in the raw CharacterID). */
  is_boss: boolean;
  /**
   * Lucky/rare instance (save carried IsRarePal=true): a shiny/lucky wild
   * catch or a bred alpha. Distinct from is_boss, but both grant +20% HP and a
   * larger size in-game, so the UI labels either one "Alpha". Defaults false.
   */
  is_lucky: boolean;
  /**
   * Catchable human NPC (merchant/hunter/villager) rather than a pal. Set when
   * the species id is absent from the pack and the save record has no gender.
   */
  is_human: boolean;
  gender: Gender | null;
  level: number;
  /** Condensation rank (0 = base). */
  rank: number;
  passives: string[];
  /** Equipped active skills (waza), internal ids, enum prefix stripped. */
  active_skills: string[];
  ivs: IvSet;
  nickname: string | null;
  owner_player_uid: Guid | null;
  container_id: Guid | null;
  slot_index: number | null;
  container_kind: ContainerKind;
}

/**
 * Whether a pal reads as an "Alpha" in the UI. True for a field-boss origin
 * (`is_boss`) OR a lucky/rare instance (`is_lucky`); both grant +20% HP and a
 * larger size in-game, so they share one badge.
 */
export function isAlpha(pal: Pick<OwnedPal, "is_boss" | "is_lucky">): boolean {
  return pal.is_boss || pal.is_lucky;
}

export interface PlayerRef {
  uid: string;
  name: string;
}

/**
 * A guild-owned base camp mapped to its worker pal-container and the guild's
 * member players. All ids are lowercase 32-char hex strings, matching
 * `PlayerRef.uid` and the hex form of `OwnedPal.container_id` — so
 * `guildBases`/`scopeBasesToPlayer` can compare `base.container_id` against
 * `hexGuid(pal.container_id)` and match a selected player's `PlayerRef.uid`
 * against `base.member_uids` directly.
 */
export interface BaseOwnership {
  container_id: string;
  guild_id: string;
  guild_name: string;
  member_uids: string[];
}

export interface SaveSummary {
  world_name: string;
  players: PlayerRef[];
  pals: OwnedPal[];
  /** Guild-owned base camps mapped to worker containers + member players. */
  bases: BaseOwnership[];
  /** Non-fatal parser warnings (skipped entities, unreadable sub-saves). */
  warnings: string[];
}

// --- Solver (mirrors crates/pal-solver/src/solver/results.rs + the Tauri
// `solve` command's SolveRequest). ---

export interface SolveRequest {
  target_species: string;
  required_passives: string[];
  /** Required active-skill (move) ids on the final pal, stripped waza ids
   * (e.g. "AirCanon", "Unique_SheepBall_Roll"; joins `list_active_skills`).
   * Normalized server-side: unknown id => request error; moves in the target
   * species' own learnset move to `BreedingPlan.levelup_moves` (levelable, no
   * breeding); the rest are breeding-required (≤1 threads through breeding, any
   * remainder needs Skill Fruits). Absent/empty => no move constraint. */
  required_moves?: string[];
  max_steps?: number;
  /** "Include pals I don't own": seed the search with wild-catchable species as
   * CATCH steps so same-species-only legendaries (Jetragon, …) get plans. */
  include_wild?: boolean;
  max_irrelevant?: number;
  /** Catch policy, only meaningful when `include_wild` is true. Defaults to
   * `"breeding_only"` server-side: pure owned breeding, auto-falling back to
   * catch-assisted plans (with `SolveResponse.fallback_used`) only when the
   * target is unreachable owned-only. `"allowed"` lets catches fill ingredient
   * gaps freely. Either way, trivial 0-step "catch the target" plans are
   * dropped whenever a real plan exists. */
  catching?: "allowed" | "breeding_only";
  /** IV floor thresholds (0-100; 0 = don't care). Absent => all don't-care. */
  ivs?: IvThresholds;
  /** Breeding cake token. Absent => "normal" (no cake). */
  cake?: CakeToken;
  /** Breeding-farm setup multipliers. Absent => neutral vanilla setup. */
  setup?: BreedingSetup;
  /** Owned instance ids (same serde shape as `OwnedPal.instance_id`, a 16-byte
   * array) that MUST appear as leaves in every returned plan tree. Absent/empty
   * => no pin constraint. */
  pinned_parents?: Guid[];
  /** Opaque token correlating `solve-progress` events and `cancelSolve` to this
   * request. Absent => no progress events emitted and the solve is not
   * cancellable. For `solve_queue`, the first item's token governs the whole
   * queue run. */
  progress_token?: number;
  /** Restrict the owned pool to a single player (scope the solve to that
   * player's pals). Same serde shape as `OwnedPal.owner_player_uid` — a 16-byte
   * array. Absent => all players (no scope). */
  player_uid?: Guid;
  /** Surgery-table relaxation. When set, the solver may cover up to
   * `max_implants` (1-4) missing REQUIRED passives with surgery-table implants
   * on the final pal, each adding `cost_secs` to the plan's ranking effort.
   * Absent => off. Mirrors `SolverConfig::surgery`. */
  surgery?: SurgeryOption;
  /** Gender-reverser relaxation. When set, a pairing blocked only because both
   * parents share a gender becomes viable by reversing one parent, adding
   * `cost_secs` to that step. Absent => off. Mirrors
   * `SolverConfig::gender_reverser`. */
  gender_reverser?: GenderReverserOption;
  /** Skill-Fruit relaxation. When set, breeding-required moves beyond the one
   * that threads through breeding may be taught via Skill Fruit on the final
   * pal (only moves with `has_skill_fruit`), each adding `cost_secs` to the
   * plan's ranking effort. Absent => off. Mirrors `SolverConfig::skill_fruit`. */
  skill_fruit?: SkillFruitConfig | null;
}

/** Payload of the throttled `solve-progress` Tauri event (snake_case, emitted
 * during a solve carrying a `progress_token`). Phase/step boundaries always
 * emit; intra-step progress is throttled to >=100ms apart. `step` is 1-based
 * for display (0 during seeding/finalizing/catch_fallback); during phase
 * `"step"`, `pairs_done`/`pairs_total` describe the current step's pair batch.
 * `queue_index`/`queue_len` are present only for `kind === "queue"`. */
export interface SolveProgressEvent {
  token: number;
  kind: "single" | "queue";
  /** 0-based index of the queue item being solved (queue only). */
  queue_index?: number;
  /** Total items in the queue (queue only). */
  queue_len?: number;
  phase: "seeding" | "step" | "catch_fallback" | "finalizing";
  step: number;
  max_steps: number;
  pairs_done: number;
  pairs_total: number;
  working_set: number;
  elapsed_ms: number;
}

/** IV floor thresholds for `SolveRequest.ivs`. Each is a 0-100 minimum; `0`
 * means "don't care". Maps to the solver's `TargetSpec.iv_{hp,attack,defense}`. */
export interface IvThresholds {
  hp: number;
  attack: number;
  defense: number;
}

/** Breeding-cake token accepted by `SolveRequest.cake` (parsed server-side,
 * snake_case). Distinct from `CakeKind` (the PascalCase serde value on plan
 * output). */
export type CakeToken =
  | "normal"
  | "mushroom"
  | "vegetable"
  | "deluxe_vegetable"
  | "special";

/** Breeding-farm setup multipliers for `SolveRequest.setup`. Bonuses are
 * fractions (e.g. `0.5` = +50%). `egg_hatch_hours` is the world setting
 * (`PalEggDefaultHatchingTime`, vanilla default 72), typically sourced from
 * `getWorldOptions`. */
export interface BreedingSetup {
  farm_speed_bonus: number;
  incubation_reduction: number;
  extra_egg_chance: number;
  egg_hatch_hours: number;
}

/** Response from the `get_world_options` command. `egg_hatch_hours` is `null`
 * when the save has no `WorldOption.sav` (dedicated servers) or the property is
 * absent; the UI then falls back to the vanilla 72h default. */
export interface WorldOptionsResponse {
  egg_hatch_hours: number | null;
}

/** Where a breeding boost comes from and when it applies (from
 * `list_breeding_boosts`). `partner_base`/`partner_party` are partner-skill
 * boosts active at a base or in the party; `passive` is a passive skill carrying
 * the effect inline. */
export type BreedingBoostSource = "partner_base" | "partner_party" | "passive";

/** The breeding-relevant effect a boost applies. `alpha_egg_chance` raises the
 * chance the hatched Pal is an Alpha (+20% HP, larger size); it does NOT change
 * the number of breeding steps or which passives are inherited, so the solver
 * ignores it and the setup panel shows those boosts as read-only info rows
 * rather than effort toggles. The other three compose into `BreedingSetup`:
 * `farm_speed` -> `farm_speed_bonus`, `incubation_speed` -> `incubation_reduction`,
 * `extra_egg_chance` -> `extra_egg_chance`. */
export type BreedingEffect =
  | "farm_speed"
  | "incubation_speed"
  | "extra_egg_chance"
  | "alpha_egg_chance";

/** One breeding-boost row from `list_breeding_boosts`: the pack's boost plus a
 * resolved `display_name` (species localized name for partner sources, passive
 * name for passive sources). `values_per_rank` holds one fraction per
 * condensation rank for partner skills (index by `OwnedPal.rank`, 0-based) or a
 * single flat value for passives. */
export interface BreedingBoostEntry {
  source: string;
  source_kind: BreedingBoostSource;
  effect: BreedingEffect;
  values_per_rank: number[];
  display_name: string;
}

/** One breeding-relevant lab-research line from `list_lab_research` (the research
 * lab's `DT_LabResearchDataTable`). `category` is the work suitability required to
 * research it (`"EmitFlame"` = Kindling, `"Cool"` = Cooling); `effect` is always
 * `"incubation_speed"` this build. `values_per_rank` is the CUMULATIVE fraction after
 * completing each successive rank (ascending/monotonic), so a researched rank `k`
 * (1-based) contributes `values_per_rank[k - 1]` and rank `0` contributes nothing.
 * Two shipped branches (Cooling/Kindling) carry the identical "Incubation Acceleration"
 * line; the UI dedupes by (name, effect, curve). */
export interface LabResearchEntry {
  id: string;
  name: string;
  category: string;
  effect: BreedingEffect;
  values_per_rank: number[];
}

/** `{id, name}` from `list_species`. */
export interface NamedEntry {
  id: string;
  name: string;
}

/** One structured effect line of a passive (`list_passives`). `type`/`target`
 * are raw game enum tokens (e.g. "ShotAttack", "ToSelf"); `value` is signed. */
export interface PassiveEffect {
  type: string;
  value: number;
  target: string;
}

/** A passive row from `list_passives`. Identity/rank are the pack's; effects,
 * description, and pal_facing are extraction-sourced display metadata. All
 * passives are returned; the UI filters the browse to `pal_facing`. */
export interface PassiveEntry {
  id: string;
  name: string;
  rank: number;
  effects: PassiveEffect[];
  description: string | null;
  pal_facing: boolean;
  /** Special lottery-pool tier: "rainbow" (mutation pool) / "worldtree"
   * (world-tree pool) / null. Absent or null ⇒ rank-based coloring only. */
  tier?: "rainbow" | "worldtree" | null;
}

/** One active-skill (waza) definition from `list_active_skills`, matching the
 * pack `ActiveSkill` struct. `element` uses the same internal element strings as
 * species elements ("Normal"/"Fire"/"Water"/"Leaf"/"Electricity"/"Ice"/"Earth"/
 * "Dark"/"Dragon"), or "None" for name-only entries. `power`/`cool_time` are null
 * for non-damage / no-cooldown skills; `description` is null when the game has none. */
export interface ActiveSkill {
  name: string;
  element: string;
  power: number | null;
  cool_time: number | null;
  description: string | null;
  /** Whether this move can pass down to a child via breeding inheritance. When
   * `true`, the move is a candidate for the ONE equipped-move slot drawn
   * uniformly from both parents' eligible equipped moves (Special Cake passes
   * every eligible equipped move instead of drawing one).
   * CODE-VERIFIED (native analysis of Palworld build 1.0.5.102999 —
   * tylercamp/palcalc PALWORLD-BREEDING-MECHANICS.md; re-checked by
   * disassembling the shipped exe, 2026-11-23). */
  can_inherit: boolean;
  /** Whether a Skill Fruit exists to teach this move directly. */
  has_skill_fruit: boolean;
}

/** Active-skill definitions keyed by save-side waza id
 * (e.g. "Unique_SheepBall_Roll", "AirCanon"), from `list_active_skills`. */
export type ActiveSkills = Record<string, ActiveSkill>;

/**
 * How a plan node is obtained. serde emits an externally-tagged enum:
 * `{ Owned: { location, instance_id } }` | `{ Wild: { captures, min_wild_level } }` | `"Bred"`.
 *
 * `instance_id` identifies the representative owned instance (same serde shape
 * as `OwnedPal.instance_id`). OPTIONAL: legacy plans persisted in localStorage
 * predate the field, so every consumer must fall back to species-only behavior
 * when it is absent. Queue synthetic seeds carry a `QUEUED`-prefixed id that
 * won't resolve to a real save pal (species-only fallback, by design).
 */
export type PlanSource =
  | { Owned: { location: string; instance_id?: Guid } }
  | { Wild: { captures: number; min_wild_level: number } }
  | "Bred";

/** Per-egg acceptance-factor breakdown for a bred plan step (`PlanNode.odds`),
 * mirroring the Rust `StepOdds`. Each is a 0-1 per-egg probability. `passives`
 * and `ivs` are always present on a bred node; `move_pass` (move inherit) and
 * `gender` are omitted server-side when that factor does not apply to the
 * step. The node's per-egg acceptance is the product of the present factors. */
export interface StepOdds {
  passives: number;
  ivs: number;
  /** Odds the threaded move is the one inherited: 1 / (inheritable moves
   * equipped across both parents), 1 with Special Cake. Omitted when no
   * required move threads here. */
  move_pass?: number | null;
  /** Omitted when the child's gender is unconstrained at this step. */
  gender?: number | null;
}

export interface PlanNode {
  species: number;
  species_name: string;
  /** null = unresolved/wildcard gender. */
  gender: Gender | null;
  passives: string[];
  source: PlanSource;
  /** Per-node success probability. Bred: `prob_passives * prob_ivs` exactly
   * (gender resolution is not folded in). Owned/wild: 1.0. */
  probability: number;
  est_time_secs: number;
  children: PlanNode[];
  /** Bred nodes only: P(inherit all desired passives) for this step. Absent on
   * owned/wild nodes and on legacy localStorage plans — degrade gracefully. */
  prob_passives?: number;
  /** Bred nodes only: P(inherit all required IVs) for this step. Absent on
   * owned/wild nodes and on legacy plans. */
  prob_ivs?: number;
  /** Bred nodes only: expected eggs for THIS step (per-node, not cumulative;
   * includes the gender-resolution penalty, so it is generally larger than
   * `ceil(1 / (prob_passives * prob_ivs))`). Absent on owned/wild + legacy. */
  expected_eggs?: number;
  /** Bred nodes only: minimum inherited-IV floor `[hp,atk,def]` this node must
   * carry for the chain to stay viable — the (cake-effective) spec threshold on
   * stats still relevant here, `0` on unconstrained stats. Absent on owned/wild
   * nodes and on legacy plans. */
  iv_targets?: [number, number, number];
  /** Set on a PARENT node a gender reverser flipped to make its pairing viable.
   * Absent/false => not reversed (skipped in serde when false). */
  gender_reversed?: boolean;
  /** Bred nodes only: display name of the one active-skill (move) threaded
   * through breeding that passes at THIS node. Absent when no move threads here
   * (or on owned/wild + legacy plans). Its per-egg odds (`odds.move_pass`)
   * are folded into the node's outcome probability. */
  inherited_move?: string | null;
  /** Bred intermediate nodes only: per-egg factor breakdown for this step, so
   * the UI can explain the acceptance odds instead of a single opaque %.
   * `move_pass`/`gender` are omitted server-side when that factor does not
   * apply here. Absent on owned/wild + legacy plans. */
  odds?: StepOdds;
  /** Bred intermediate nodes only: true when this step exists purely to shed
   * extra passives — its child passive pool is strictly smaller than the
   * deduped union of its parents' pools and it threads no required move.
   * Omitted (falsey) otherwise. */
  washes_passives?: boolean;
}

/** serde unit enum -> plain string. */
export type CakeKind =
  | "Normal"
  | "Mushroom"
  | "Vegetable"
  | "DeluxeVegetable"
  | "Special";

export interface BreedingPlan {
  root: PlanNode;
  total_time_secs: number;
  total_steps: number;
  total_wild_pals: number;
  /** Cake used for this plan ("Normal" = none). */
  cake: CakeKind;
  /** Estimated cakes consumed across all steps (0 for Normal). */
  cake_count: number;
  /** Surgery-table implants on the final pal (empty/absent = none). Each entry
   * is one required passive covered from the surgery table, with its time-cost
   * estimate. The implanted passives also appear in `root.passives`. */
  surgery?: SurgeryStep[];
  /** Skill-Fruit teaches on the final pal (empty/absent = none). Each entry is
   * one breeding-required move (beyond the one threaded through breeding) taught
   * via Skill Fruit, with its time-cost estimate. */
  fruits?: FruitStep[];
  /** Required moves satisfied by the TARGET species' own level-up learnset
   * (display names): levelable, needs no breeding. Empty/absent = none. */
  levelup_moves?: string[];
}

/** One surgery-table implant on a plan's final pal (`BreedingPlan.surgery`):
 * a required passive the pal lacked, covered for `cost_secs`. Mirrors the Rust
 * `SurgeryStep`. */
export interface SurgeryStep {
  passive_id: string;
  passive_name: string;
  cost_secs: number;
}

/** One Skill-Fruit teach on a plan's final pal (`BreedingPlan.fruits`): a
 * breeding-required move covered by Skill Fruit, with its time-cost estimate.
 * Mirrors the Rust `FruitStep`. */
export interface FruitStep {
  move_id: string;
  move_name: string;
  cost_secs: number;
}

/** Skill-Fruit option on a `SolveRequest` (`skill_fruit`). `cost_secs` is YOUR
 * time-cost estimate per taught move. Mirrors the Rust `SkillFruitConfig`. */
export interface SkillFruitConfig {
  cost_secs: number;
}

/** Surgery-table option on a `SolveRequest` (`surgery`). `max_implants` is the
 * 1-4 slot budget; `cost_secs` is YOUR time-cost estimate per implant. */
export interface SurgeryOption {
  max_implants: number;
  cost_secs: number;
  /** Optional implant allowlist by passive id. Absent/empty => any eligible
   * passive may be implanted; a non-empty list restricts implants to these ids.
   * Mirrors the Rust `SurgeryConfig::allowed_passives`. */
  allowed_passives?: string[];
}

/** Gender-reverser option on a `SolveRequest` (`gender_reverser`). `cost_secs`
 * is YOUR time-cost estimate for one gender-reverse step. */
export interface GenderReverserOption {
  cost_secs: number;
}

/** A structured reason the solver found no path, computed only when a solve
 * returns zero plans. Internally tagged on `kind` (mirrors the Rust
 * `NoPathReason` serde enum). Consumers discriminate on `kind`. */
export type NoPathReason =
  | {
      kind: "missing_passive_carrier";
      passive_id: string;
      passive_name: string;
      /** Echoes the request's include-wild flag. Even when true, wild catches
       * cannot introduce this passive (it is not a species-innate guaranteed
       * passive on any catchable species). */
      wild_sourcing_enabled: boolean;
      /** True when the Surgery table was OFF and enabling it could implant this
       * passive — the UI offers an "enable Surgery table" remedy. Absent/false
       * otherwise (surgery already on, or it cannot cover the gap). */
      surgery_off?: boolean;
      /** True when the Surgery table was ON but this passive is excluded by the
       * implant allowlist (`surgery.allowed_passives`) — surgery cannot cover it
       * and the remedy is widening the allowlist. Absent/false otherwise. */
      allowed_excluded?: boolean;
    }
  | {
      kind: "missing_move_carrier";
      move_id: string;
      move_name: string;
      /** Whether the move can be inherited via breeding at all (`can_inherit`).
       * False => exclusive/unteachable: never breedable and no Skill Fruit. */
      inheritable: boolean;
      /** Whether a Skill Fruit exists for this move (`has_skill_fruit`). */
      fruit_available: boolean;
      /** True when Skill Fruits were OFF and enabling them (with
       * `fruit_available`) could teach this move — the UI offers the "enable
       * Skill Fruits" remedy. */
      fruit_off: boolean;
    }
  | {
      kind: "target_species_unreachable";
      /** Min breeding steps to the target from ANY species in the game:
       * a number = breedable in principle from species you neither own nor can
       * catch; null = not obtainable by breeding at all. */
      min_steps: number | null;
    }
  | { kind: "step_cap_too_low"; needed: number; cap: number }
  | { kind: "gender_bottleneck"; species_name: string }
  | { kind: "exhausted_search" }
  /** The search hit its wall-clock budget before finishing. Reachability is
   * unproven — the target may still be breedable; the command layer injects
   * this in place of the static diagnosis when a budget-killed solve returns
   * no plans. */
  | { kind: "search_budget_exhausted"; budget_secs: number };

/** Response from the `solve` command: the ranked breeding plans plus whether a
 * `"breeding_only"` request had to fall back to catch-assisted plans because no
 * pure owned-breeding path existed. `fallback_used` is always false for
 * `"allowed"` and for owned-only (`include_wild=false`) solves. */
export interface SolveResponse {
  plans: BreedingPlan[];
  fallback_used: boolean;
  /** Whether the `pinned_parents` constraint was satisfiable. `false` (with
   * empty `plans`) only when pinning eliminated an otherwise-valid result;
   * `true` when there are no pins or a pinned plan survived. Serde-defaults to
   * `true` for responses predating the field. */
  pins_satisfied?: boolean;
  /** Structured no-path reasons (priority order), populated only when `plans`
   * is empty. Absent on responses predating the field / legacy saved plans. */
  diagnosis?: NoPathReason[];
  /** Whether the search was aborted at its wall-clock budget before finishing.
   * When true with non-empty `plans`, the ranked plans may not be optimal;
   * when true with empty `plans`, `diagnosis` carries `search_budget_exhausted`.
   * Serde-defaults to `false` for responses predating the field. */
  search_truncated?: boolean;
}

/** One request in a `solve_queue` batch — a `SolveRequest` solved in order,
 * with earlier items' bred output seeding later items' owned pool. */
export type QueueItem = SolveRequest;

/** One solved item in a `QueueResponse`. `target_species` echoes the request's
 * target id; `plans`/`fallback_used`/`pins_satisfied` mirror `SolveResponse`. */
export interface QueueItemResult {
  target_species: string;
  plans: BreedingPlan[];
  fallback_used: boolean;
  pins_satisfied: boolean;
}

/** Response from the `solve_queue` command: one entry per solved item (in
 * order; truncated at the first failure when `stop_on_failure`) plus the summed
 * best-plan effort. `combined_effort_secs` is an ESTIMATE — reused bred pals
 * cost nothing the second time, and queue effort numbers are planning
 * approximations, never an exact schedule. */
export interface QueueResponse {
  items: QueueItemResult[];
  combined_effort_secs: number;
}

// --- Pal-dex (mirrors app/src-tauri/src/paldex.rs) ---

/** A passive resolved to `{id, name, rank}` for a species' guaranteed rolls. */
export interface PassiveRef {
  id: string;
  name: string;
  rank: number;
}

/** Base + extended stats the pack carries for a species. Extended fields come
 * from the own-install extraction (Palworld build 24181527). */
export interface SpeciesStats {
  hp: number;
  attack: number;
  defense: number;
  rarity: number;
  /** Merchant sell price. */
  price: number;
  /** Crafting-speed multiplier (percent; 100 for every pal). */
  craft_speed: number;
  slow_walk_speed: number;
  walk_speed: number;
  run_speed: number;
  /** Mounted sprint speed; -1 when the species is not rideable. */
  ride_sprint_speed: number;
  /** Transport hauling speed; -1 when the species cannot transport. */
  transport_speed: number;
  stamina: number;
  max_full_stomach: number;
  /** Body-size class: "XS" | "S" | "M" | "L" | "XL". */
  size: string;
  /** P(male) as a percent (0-100). NOTE: SpeciesEntry.male_probability is the
   * 0-1 fraction the gender bar reads; this percent copy exists per contract. */
  male_probability: number;
  /** Support stat (partner-skill support value; 100 for every species). */
  support: number;
  /** CaptureRateCorrect — per-species capture-rate multiplier. */
  capture_rate_correct: number;
  /** ExpRatio — per-species XP-gain multiplier. */
  exp_ratio: number;
}

/** Lightweight species reference for parent/child links. */
export interface SpeciesRef {
  id: string;
  name: string;
  paldex_no: number;
}

/** One species row for the pal-dex grid (from `paldex_species`). */
export interface SpeciesEntry {
  id: string;
  name: string;
  paldex_no: number;
  is_variant: boolean;
  /** palcalc BreedingPower used by the child formula. */
  combi_rank: number;
  combi_rank_priority: number;
  male_probability: number;
  stats: SpeciesStats;
  guaranteed_passives: PassiveRef[];
  /** Work-suitability levels (12 ints, canonical order: Kindling, Watering,
   * Planting, GenerateElectricity, Handiwork, Gathering, Lumbering, Mining,
   * MedicineProduction, Cooling, Transporting, Farming). */
  work_suitability: number[];
  /** Partner-skill display name (every species has one, from the extraction). */
  partner_skill: string | null;
  /** Partner-skill effect description (real in-game text, from the extraction;
   * 299/299). Numeric values shown as a "(min~max)" range across ranks. */
  partner_skill_desc: string | null;
  /** Partner-skill description with `{0}`..`{N}` slot markers where a value
   * varies across partner-skill ranks (Lv1..LvN); constants baked in as
   * literals. null when nothing varies across ranks. Paired with
   * `partner_skill_values`. */
  partner_skill_template: string | null;
  /** Per-slot display values for `partner_skill_template`: outer index = slot
   * (`{0}`, `{1}`, …), inner = value per rank ascending (rank 1 first). Bare
   * numbers (unit is baked into the template text). Empty when no template. */
  partner_skill_values: string[][];
  /** Partner-skill icon key: numeric TextureID string when a PNG exists at
   * `public/partner/<id>.png`, else null (UI shows a generic fallback glyph). */
  partner_skill_icon: string | null;
  /** Whether the species is nocturnal. */
  nocturnal: boolean;
  /** Food-bowl demand (bars). */
  food_amount: number;
  /** Wild spawn level range [min, max]. */
  wild_levels: [number, number];
  /** Element type(s): 1–2 canonical kind names ("Normal", "Fire", "Water",
   * "Leaf", "Electricity", "Ice", "Earth", "Dark", "Dragon") in the game's
   * primary-then-secondary order. */
  elements: string[];
}

/** A gender-pinned "unique combo" this species takes part in. */
export interface UniqueCombo {
  parent_a: SpeciesRef;
  parent_b: SpeciesRef;
  child: SpeciesRef;
  /** "parent" if this species is a parent in the combo, else "child". */
  role: "parent" | "child";
}

/** Breeding participation notes for a species detail. */
export interface BreedingNotes {
  parent_pair_count: number;
  unique_combos: UniqueCombo[];
}

/** One resolved level-up learnable move: save-side waza `id` (joins
 * `list_active_skills`) + the `level` it is learned at. */
export interface LearnMoveEntry {
  id: string;
  level: number;
}

/** One per-pal item drop (`DT_PalDropItem`), as shown in palpedia's drop rows.
 * `rate` is a PERCENT in 0..100 (100 = always drops). */
export interface ItemDrop {
  /** Raw item id (e.g. "Wool", "ElectricOrgan"). */
  item_id: string;
  /** Localized English display name (falls back to `item_id`). */
  item_name: string;
  /** Minimum quantity dropped. */
  min: number;
  /** Maximum quantity dropped (always >= min). */
  max: number;
  /** Drop probability as a percent (0..100). */
  rate: number;
}

/** Full detail (`paldex_species_detail`): the grid row plus breeding notes,
 * the level-up learnset (sorted by level ascending; empty when none), and the
 * per-pal item drops (`drops`; empty [] for the few variants with no drop
 * table — render nothing in that case). */
export interface SpeciesDetail extends SpeciesEntry {
  breeding: BreedingNotes;
  learnset: LearnMoveEntry[];
  drops: ItemDrop[];
}

/** A canonical parent pair that breeds into a target child. */
export interface ParentPair {
  parent_a: SpeciesRef;
  parent_b: SpeciesRef;
}

/** Reverse breeding lookup result (`breeding_parents`). */
export interface ParentsResult {
  /** Total distinct parent pairs before any cap. */
  total: number;
  pairs: ParentPair[];
}

/** One parent pair that breeds into a target child (`reverse_breeding`). Parents
 *  are internal species ids (the cross-layer key); `kind` is `"unique"` for a
 *  gender-pinned combo (CatMage x FoxMage) and `"rank"` for the gender-
 *  independent combi-rank majority; the gender fields are non-null only on a
 *  `"unique"` pair. */
export interface ReversePair {
  parent1: string;
  parent2: string;
  kind: "unique" | "rank";
  parent1_gender: Gender | null;
  parent2_gender: Gender | null;
}

/** Forward breeding result (`breeding_child`). */
export interface ChildResult {
  child: SpeciesRef | null;
}

/** Best (max) IV seen across owned instances of a species. */
export interface BestIvs {
  hp: number;
  atk: number;
  def: number;
}

/** Per-species owned tally from `roster_counts`, keyed by character id. */
export interface RosterCount {
  male: number;
  female: number;
  best_ivs: BestIvs;
}

/** `roster_counts` returns a map of character id -> tally. */
export type RosterCounts = Record<string, RosterCount>;

/** One possible mutated-egg species outcome from `mutation_outcomes` (R3: per-
 * egg nearest-rank mutation model). `share` is this species' fraction of all
 * MUTATED eggs from the pair (sums to 1 across `outcomes`); `alpha` marks a
 * deterministic Alpha-form hatch. */
export interface MutationOutcome {
  species: SpeciesRef;
  alpha: boolean;
  share: number;
}

/** Result of `mutation_outcomes(parentA, parentB)`. `breedable` is false for a
 * gender-locked pair (then `outcomes` is `[]`); `rate_base`/`rate_cake` are the
 * per-egg mutation chance without/with the mutation cake (Deluxe Vegetable
 * Cake); `min_iv` is the mutated-egg IV floor (90, no parental inheritance). */
export interface MutationOutcomesResult {
  breedable: boolean;
  rate_base: number;
  rate_cake: number;
  min_iv: number;
  outcomes: MutationOutcome[];
}

/** One owned pal entered into a `mutation_sources` pool search. */
export interface MutationPoolEntry {
  id: string;
  male: boolean;
  female: boolean;
}

/** A parent pair that can mutate into the `mutation_sources` target, with its
 * share of all mutated eggs produced by that pair. */
export interface MutationSource {
  parent_a: SpeciesRef;
  parent_b: SpeciesRef;
  share: number;
}

/** Result of `mutation_sources(target, owned?, limit?)`: parent pairs that can
 * mutate into `target`, capped at `limit` (default 60; `total` is the count
 * before the cap). `owned` restricts the search to a provided pool (unknown
 * ids skipped); omitted searches every species pair. */
export interface MutationSourcesResult {
  rate_base: number;
  rate_cake: number;
  total: number;
  sources: MutationSource[];
}

// --- Map (mirrors app/src-tauri/src/mapstate.rs, the `get_map_state` command) ---

/** One world-map fog layer from `get_map_state`. `revealed_png_base64` is a
 * base64 8-bit grayscale PNG the same size as the layer's fog mask, where
 * 255 = revealed and 0 = fogged; `revealed_pct` is the revealed percentage
 * (0-100). */
export interface FogLayer {
  map: "MainMap" | "Tree";
  width: number;
  height: number;
  revealed_png_base64: string;
  revealed_pct: number;
}

/** Per-player map state from `get_map_state`. `uid` is the lowercase 32-char
 * hex GUID (joins `PlayerRef.uid`); `x`/`y` are world coords, `null` when the
 * position could not be recovered. The flag arrays hold only found/true keys
 * (fast-travel + effigy GUID hex keys, defeated-boss + discovered-area names). */
export interface MapPlayerState {
  uid: string;
  nickname: string | null;
  x: number | null;
  y: number | null;
  fast_travel_unlocked: string[];
  effigies_found: string[];
  effigy_possess_num: number;
  bosses_defeated: string[];
  areas_found: string[];
  /** Tower-region area keys the player has reached (`Tower_<Region>`; joins to
   * `MapData.towers[].key`). No dedicated tower-defeat flag exists in the save. */
  towers_defeated: string[];
}

/** Response from `get_map_state(saveDir)`. `fog` is `null` when no client
 * `LocalData.sav` was found (the map then renders with no fog overlay);
 * `local_source` is the absolute path the fog/markers were read from, or
 * `null`. `markers` are player-placed custom markers. `bases` (R2) is one
 * world-coord point per player base camp decoded from `Level.sav`, or `null`
 * when no `Level.sav` was readable or the world has no base camps. */
export interface MapState {
  fog: FogLayer[] | null;
  local_source: string | null;
  markers: { x: number; y: number; icon_type: number }[];
  players: MapPlayerState[];
  bases?: { x: number; y: number }[] | null;
}

/** One dex row annotated with breed-reachability from an owned species set,
 * from `dex_reachability(ownedSpecies)`. `owned` is true when the species is
 * already in the roster (`steps === 0`); `steps` is the minimum number of
 * breeding generations to obtain it from the owned set, or `null` when it is
 * not producible by breeding alone from that set; `witness` is one canonical
 * parent pair (internal names) proving the final breeding step, or `null` for
 * an owned or unreachable species. */
export interface DexReachEntry {
  internal_name: string;
  owned: boolean;
  steps: number | null;
  witness: [string, string] | null;
}

/** Response from `dex_reachability(ownedSpecies)`: one [`DexReachEntry`] per
 * dex species in interned-index order (matching `paldex_species`). */
export interface DexReach {
  species: DexReachEntry[];
}
