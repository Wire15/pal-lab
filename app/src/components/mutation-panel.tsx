// The mutation panel: two small read-only views over the `mutation_outcomes`
// / `mutation_sources` commands (R3, mechanics-wave.md). `MutationOutcomes`
// answers "what can THIS pair's mutated egg become" (Pal-dex breed-with card,
// a plan step's node panel); `MutationSources` answers "what pairs mutate
// INTO this species" (Pal-dex "Mutates from" section). Every number on screen
// comes straight from the command result — nothing here invents an odds
// figure.
//
// Both components race their own fetch against prop changes: a stale
// in-flight response (superseded by a newer parentA/parentB or target/owned)
// is dropped rather than rendered, same pattern as the dex detail's
// breed-with preview.

import { useEffect, useRef, useState } from "react";
import { invoke } from "../lib/tauri";
import type {
  MutationOutcomesResult,
  MutationSourcesResult,
} from "../lib/types";
import { expectedEggs, fmtEggs, fmtShare, rosterToPool } from "../lib/mutation";
import { PalIcon, Tag } from "./primitives";
import { CAKE_LABEL } from "./breeding-setup";
import { useAppState } from "../state";

const MUTATION_CAKE_LABEL = CAKE_LABEL.deluxe_vegetable;
const COMPACT_ROW_LIMIT = 6;

/** Render a 0-1 rate as a trimmed percent (`0.01` -> `"1%"`, `0.025` ->
 *  `"2.5%"`) — distinct from {@link fmtShare}'s fixed one-decimal form, which
 *  reads worse on the round per-egg base/cake rates. */
function fmtRate(rate: number): string {
  return `${Number((rate * 100).toFixed(1))}%`;
}

/** Shared provenance line under either list — the honesty footer the
 *  Mutations card in Breeding Setup established (panel `card`, faint 11px). */
function MutationProvenance() {
  return (
    <p className="text-[11px] leading-relaxed text-ink-faint">
      Odds follow the game&rsquo;s own breeding code (v1.0.5). Legendary and
      other same-species-only Pals never appear as mutations.
    </p>
  );
}

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-ink-faint">{children}</p>;
}

function PanelError({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-bad">{children}</p>;
}

export function MutationOutcomes({
  parentA,
  parentB,
  onNavigate,
  compact = false,
}: {
  parentA: string;
  parentB: string;
  onNavigate?: (id: string) => void;
  compact?: boolean;
}) {
  const [result, setResult] = useState<MutationOutcomesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestRef = useRef(0);

  useEffect(() => {
    const token = ++requestRef.current;
    setLoading(true);
    setError(null);
    setResult(null);
    invoke<MutationOutcomesResult>("mutation_outcomes", { parentA, parentB })
      .then((r) => {
        if (requestRef.current === token) setResult(r);
      })
      .catch((e) => {
        if (requestRef.current === token) setError(String(e));
      })
      .finally(() => {
        if (requestRef.current === token) setLoading(false);
      });
  }, [parentA, parentB]);

  if (loading) return <PanelNote>Checking mutations&#8230;</PanelNote>;
  if (error) return <PanelError>Couldn&rsquo;t load mutation odds: {error}</PanelError>;
  if (!result) return null;
  if (!result.breedable) return <PanelNote>This pair can&rsquo;t breed.</PanelNote>;

  const rows = compact ? result.outcomes.slice(0, COMPACT_ROW_LIMIT) : result.outcomes;
  const hidden = result.outcomes.length - rows.length;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
        <span className="rounded-sm border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-amber">
          {fmtRate(result.rate_base)} per egg
        </span>
        <span className="text-ink-faint">
          {fmtRate(result.rate_cake)} with {MUTATION_CAKE_LABEL} cake
        </span>
      </div>
      <div className={`flex flex-col ${compact ? "gap-1" : "gap-1.5"}`}>
        {rows.map((o) => {
          const name = o.species.name;
          const row = (
            <div
              className={`flex items-center gap-2 rounded-md border border-line bg-abyss/40 px-2 ${
                compact ? "py-1" : "py-1.5"
              }`}
              title={`${fmtRate(result.rate_cake)} with ${MUTATION_CAKE_LABEL} cake \u2192 ${fmtEggs(
                expectedEggs(result.rate_cake, o.share),
              )}`}
            >
              <PalIcon id={o.species.id} name={name} size={compact ? 22 : 26} />
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{name}</span>
              {o.alpha && <Tag tone="boss">Alpha</Tag>}
              <span className="shrink-0 font-mono text-[12px] tabular-nums text-ink-dim">
                {fmtShare(o.share)}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-faint">
                {fmtEggs(expectedEggs(result.rate_base, o.share))}
              </span>
            </div>
          );
          return onNavigate ? (
            <button
              key={o.species.id}
              type="button"
              onClick={() => onNavigate(o.species.id)}
              className="text-left transition-colors hover:brightness-110"
            >
              {row}
            </button>
          ) : (
            <div key={o.species.id}>{row}</div>
          );
        })}
        {compact && hidden > 0 && (
          <span className="px-1 font-mono text-[11px] text-ink-faint">
            +{hidden} more
          </span>
        )}
      </div>
      {!compact && (
        <p className="text-[11px] leading-relaxed text-ink-faint">
          Mutated eggs roll fresh IVs of {result.min_iv}&ndash;100 in every stat.
        </p>
      )}
      <MutationProvenance />
    </div>
  );
}

export function MutationSources({
  target,
  targetName,
  onNavigate,
}: {
  target: string;
  targetName: string;
  onNavigate?: (id: string) => void;
}) {
  const { roster } = useAppState();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [result, setResult] = useState<MutationSourcesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestRef = useRef(0);

  const owned = roster && scope === "mine" ? rosterToPool(roster) : null;

  useEffect(() => {
    const token = ++requestRef.current;
    setLoading(true);
    setError(null);
    setResult(null);
    invoke<MutationSourcesResult>("mutation_sources", { target, owned, limit: 60 })
      .then((r) => {
        if (requestRef.current === token) setResult(r);
      })
      .catch((e) => {
        if (requestRef.current === token) setError(String(e));
      })
      .finally(() => {
        if (requestRef.current === token) setLoading(false);
      });
    // `owned` is a derived array (new identity every render); key off its
    // actual inputs so the effect doesn't refetch on every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, scope, roster]);

  return (
    <div className="flex flex-col gap-2">
      {roster && (
        <div
          className="inline-flex w-fit overflow-hidden rounded-md border border-line"
          role="radiogroup"
          aria-label="Mutation source pool"
        >
          {(["mine", "all"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={scope === s}
              onClick={() => setScope(s)}
              className={`px-2.5 py-1 text-[12px] font-medium transition-colors ${
                scope === s
                  ? "bg-raised text-amber"
                  : "bg-panel text-ink-faint hover:bg-hover hover:text-ink-dim"
              }`}
            >
              {s === "mine" ? "My pals" : "All pals"}
            </button>
          ))}
        </div>
      )}

      {loading && <PanelNote>Checking mutations&#8230;</PanelNote>}
      {error && <PanelError>Couldn&rsquo;t load mutation sources: {error}</PanelError>}

      {!loading && !error && result && result.sources.length === 0 && (
        <PanelNote>
          {scope === "mine"
            ? `None of your pals can mutate into ${targetName}.`
            : `No pair mutates into ${targetName}.`}
        </PanelNote>
      )}

      {!loading && !error && result && result.sources.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {result.sources.map((s) => (
            <div
              key={`${s.parent_a.id}|${s.parent_b.id}`}
              className="flex items-center gap-2 rounded-md border border-line bg-abyss/40 px-2 py-1.5"
              title={`${fmtRate(result.rate_cake)} with ${MUTATION_CAKE_LABEL} cake \u2192 ${fmtEggs(
                expectedEggs(result.rate_cake, s.share),
              )}`}
            >
              <ParentCell species={s.parent_a} onNavigate={onNavigate} />
              <span className="font-mono text-[11px] text-ink-faint">+</span>
              <ParentCell species={s.parent_b} onNavigate={onNavigate} />
              <span className="ml-auto shrink-0 font-mono text-[12px] tabular-nums text-ink-dim">
                {fmtShare(s.share)}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-faint">
                {fmtEggs(expectedEggs(result.rate_base, s.share))}
              </span>
            </div>
          ))}
          {result.total > result.sources.length && (
            <span className="px-1 font-mono text-[11px] text-ink-faint">
              Showing {result.sources.length} of {result.total}
            </span>
          )}
        </div>
      )}

      <MutationProvenance />
    </div>
  );
}

/** One parent half of a MutationSources row: icon + name, clickable when
 *  `onNavigate` is given. */
function ParentCell({
  species,
  onNavigate,
}: {
  species: { id: string; name: string };
  onNavigate?: (id: string) => void;
}) {
  const content = (
    <span className="flex min-w-0 items-center gap-1.5">
      <PalIcon id={species.id} name={species.name} size={22} />
      <span className="min-w-0 truncate text-[12px] text-ink">{species.name}</span>
    </span>
  );
  return onNavigate ? (
    <button
      type="button"
      onClick={() => onNavigate(species.id)}
      className="min-w-0 transition-colors hover:brightness-110"
    >
      {content}
    </button>
  ) : (
    content
  );
}
