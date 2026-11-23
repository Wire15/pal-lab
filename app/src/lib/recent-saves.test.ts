// Unit tests for the recent-saves pure helpers. Run with `bun test`.
import { expect, test } from "bun:test";
import {
  canonDir,
  MAX_RECENTS,
  pruneRecentSave,
  pushRecentSave,
  type RecentSave,
} from "./recent-saves";

function mkEntry(over: Partial<RecentSave> & { dir: string }): RecentSave {
  return {
    worldName: "World",
    players: 1,
    pals: 1,
    lastLoaded: 1,
    ...over,
  };
}

test("canonDir collapses slash direction, trailing slash and case", () => {
  expect(canonDir("C:\\Foo\\Bar\\")).toBe("c:/foo/bar");
  expect(canonDir("c:/foo/bar")).toBe("c:/foo/bar");
  expect(canonDir("C:/Foo/Bar")).toBe("c:/foo/bar");
});

test("MAX_RECENTS is 3", () => {
  expect(MAX_RECENTS).toBe(3);
});

test("pushRecentSave caps the list at MAX_RECENTS, newest first", () => {
  let list: RecentSave[] = [];
  for (const dir of ["a", "b", "c", "d"]) {
    list = pushRecentSave(list, mkEntry({ dir }));
  }
  expect(list.map((r) => r.dir)).toEqual(["d", "c", "b"]);
});

test("pushRecentSave dedupes by canonical dir and moves the entry to the front", () => {
  const list = [
    mkEntry({ dir: "C:/World1" }),
    mkEntry({ dir: "C:/World2" }),
  ];
  const next = pushRecentSave(list, mkEntry({ dir: "c:\\world1\\" }));
  expect(next.map((r) => r.dir)).toEqual(["c:\\world1\\", "C:/World2"]);
});

test("pruneRecentSave removes only the matching canonical dir", () => {
  const list = [
    mkEntry({ dir: "C:/World1" }),
    mkEntry({ dir: "C:/World2" }),
    mkEntry({ dir: "C:/World3" }),
  ];
  const next = pruneRecentSave(list, "c:\\world2");
  expect(next.map((r) => r.dir)).toEqual(["C:/World1", "C:/World3"]);
});

test("pruneRecentSave leaves the list untouched when the dir isn't present", () => {
  const list = [mkEntry({ dir: "C:/World1" })];
  const next = pruneRecentSave(list, "C:/Nowhere");
  expect(next.map((r) => r.dir)).toEqual(["C:/World1"]);
  expect(next).not.toBe(list);
});
