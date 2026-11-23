// Recent-saves list: pure dedup/cap/prune logic, split out of state.tsx so it
// is unit-testable without a DOM/React tree. `canonDir` is also the shared
// dedup key for the per-save player-scope map (state.tsx), since both key off
// the same user-entered folder path.

/** A previously-loaded save, surfaced as a rich row in the load modal. */
export interface RecentSave {
  /** The folder path as the user entered/picked it (shown as mono subtext). */
  dir: string;
  /** World name from the summary at last load. */
  worldName: string;
  /** Player count at last load. */
  players: number;
  /** Pal count at last load. */
  pals: number;
  /** Epoch ms of the last successful load (rendered as relative time). */
  lastLoaded: number;
}

/** Max recent-save rows kept, most-recent first. */
export const MAX_RECENTS = 3;

/** Canonical dedup key for a save dir: forward-slash, no trailing slash,
 * lowercased — so `C:\Foo\` and `c:/foo` collapse to one recent. */
export function canonDir(dir: string): string {
  return dir.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Record a successful load: `entry` moves to the front, deduped by
 * canonical dir against `prev`, capped at {@link MAX_RECENTS}. */
export function pushRecentSave(
  prev: RecentSave[],
  entry: RecentSave,
): RecentSave[] {
  const key = canonDir(entry.dir);
  return [entry, ...prev.filter((r) => canonDir(r.dir) !== key)].slice(
    0,
    MAX_RECENTS,
  );
}

/** Drop every row whose canonical dir matches `dir` — e.g. after a backend
 * "Save not found: …" load failure for a folder that was deleted or moved.
 * Rows that don't match keep their original order. */
export function pruneRecentSave(prev: RecentSave[], dir: string): RecentSave[] {
  const key = canonDir(dir);
  return prev.filter((r) => canonDir(r.dir) !== key);
}
