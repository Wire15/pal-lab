# Pal Lab — agent context

Save-aware Palworld breeding solver + paldb.cc-style reference layer, successor to
tylercamp/palcalc (MIT C#/WPF), rebuilt as a Rust core + React/TS UI. Ships as a
Windows desktop app (Tauri) and a zero-install web app. MIT throughout.
Published at https://github.com/Wire15/pal-lab, web at https://pal-lab.pages.dev.

Read `README.md` (what it does) + `CHANGELOG.md` (shipped reality) first.
`DESIGN.md` is a pre-v1.0 research snapshot — provenance, not current truth.

## Map
| Path | What's there |
|---|---|
| `crates/pal-data` | Extracted game-data pack (species incl. `ignore_combi`/`table_index`/`alpha_species`, breeding combis, moves, skills, `GameSettings.mutation`). Inputs in `vendor/`; rebuild with `cargo run -p pal-data --bin build-pack` |
| `crates/pal-save` | Read-only `.sav` parser + WGS/Xbox Game Pass save reader (CNK chunks) |
| `crates/pal-solver` | Breeding solver: passives, IVs, cakes, boosters, surgery table, gender reverser, required moves, skill fruits, IV-threshold breeding; `mutation.rs` = mutated-egg species odds (pair → outcomes, target → source pairs) |
| `crates/pal-web` | wasm-bindgen bridge exposing solver/parser to the web build |
| `app/` | React 19 + TS (strict) + Tailwind v4 + Vite UI; `src-tauri/` = desktop shell |
| `app/UI-DESIGN.md` | Binding per-view design contract |
| `testdata/` | Gitignored personal saves + regeneration fixtures |
| `tools/pal-extract` | C# CUE4Parse extractor run against the local Steam install. `dotnet run -- combi` regenerates `vendor/combi-table.json`; `Mappings.usmap` (gitignored) MUST match the installed build or tables load with 0 rows — refresh it from PalworldModding/UsefulFiles |

## Build / release
- App: `cd app && bun install`, then `bun run dev` / `bun run tauri dev` / `bun run tauri build` (desktop), `bun run build:web` (wasm + web bundle). Rust tests: `cargo test`.
- Desktop exes MUST be built via the Tauri CLI (`bun run tauri build`, CI=true) — plain `cargo build --release` on src-tauri yields a dev-flagged exe that loads localhost:1420 instead of embedded assets.
- Releases: push a `vX.Y.Z` tag → GitHub Actions builds → draft release + VirusTotal scan → publish. Web auto-deploys to Cloudflare Pages from `master`.
- WGS test fixture: regenerate via `cargo run -p pal-save --bin make-wgs-fixture -- <save_dir> <out_wgs_user_dir>`.

## Invariants
- Save access is READ-ONLY, always — never write Palworld save files.
- Honest UX copy: estimates are labeled as estimates; never fabricate game mechanics or odds. Not code-verified, so never state as fact: mutated eggs' 2★ condensation and +2 work suitability.
- Probability/breeding constants are EXTRACTED game data in `pal-data`, never hardcoded in the solver (native-only defaults live in `vendor/native-settings.json` with exe address + hex). Passive odds are gated on palcalc's MIT probability oracles.
- Move, IV and mutation rules are CODE-VERIFIED from tylercamp/palcalc's native analysis of build 1.0.5.102999 (`PALWORLD-BREEDING-MECHANICS.md`), re-checked by disassembling the shipped exe: one move inherited uniformly from both parents' equipped inheritable moves (Special Cake = all); IVs by pattern group (`probabilities.rs`); mutation species by rank band + nearest-rank over `!ignore_combi` species. Mutation odds are pinned against paldb.cc for 25 pairs (`tests/mutation_paldb.rs`) — if a game patch breaks that test, re-verify before re-pinning.
- Provenance comments cite their source; doc-comments explain WHY.
