// Unit tests for the mutation pure helpers. Run with `bun test`.
import { expect, test } from "bun:test";
import {
  expectedEggs,
  fmtEggs,
  fmtShare,
  perEggChance,
  rosterToPool,
} from "./mutation";
import type { RosterCounts } from "./types";

test("perEggChance multiplies rate by share", () => {
  expect(perEggChance(0.01, 0.25)).toBeCloseTo(0.0025);
  expect(perEggChance(0.03, 1)).toBeCloseTo(0.03);
  expect(perEggChance(0.01, 0)).toBe(0);
});

test("expectedEggs is 1/(rate*share)", () => {
  expect(expectedEggs(0.01, 1)).toBeCloseTo(100);
  expect(expectedEggs(0.03, 0.5)).toBeCloseTo(1 / 0.015);
});

test("expectedEggs is Infinity when the product is zero", () => {
  expect(expectedEggs(0.01, 0)).toBe(Infinity);
  expect(expectedEggs(0, 0.5)).toBe(Infinity);
});

test("fmtShare renders a percent with one decimal", () => {
  expect(fmtShare(0.292)).toBe("29.2%");
  expect(fmtShare(1)).toBe("100.0%");
  expect(fmtShare(0)).toBe("0.0%");
});

test("fmtShare floors small positive shares to <0.1%", () => {
  expect(fmtShare(0.0001)).toBe("<0.1%");
  expect(fmtShare(0.0004)).toBe("<0.1%");
  expect(fmtShare(0.0006)).toBe("0.1%");
});

test("fmtEggs formats a thousands-separated count", () => {
  expect(fmtEggs(343)).toBe("\u2248 343 eggs");
  expect(fmtEggs(2500)).toBe("\u2248 2,500 eggs");
});

test("fmtEggs uses the singular for exactly 1", () => {
  expect(fmtEggs(1)).toBe("\u2248 1 egg");
  expect(fmtEggs(1.2)).toBe("\u2248 1 egg");
});

test("fmtEggs renders an em dash for non-finite input", () => {
  expect(fmtEggs(Infinity)).toBe("\u2014");
  expect(fmtEggs(NaN)).toBe("\u2014");
});

test("rosterToPool keeps entries with at least one gender owned", () => {
  const roster: RosterCounts = {
    Anubis: { male: 2, female: 0, best_ivs: { hp: 0, atk: 0, def: 0 } },
    Chikipi: { male: 0, female: 3, best_ivs: { hp: 0, atk: 0, def: 0 } },
    Lamball: { male: 1, female: 1, best_ivs: { hp: 0, atk: 0, def: 0 } },
  };
  expect(rosterToPool(roster)).toEqual([
    { id: "Anubis", male: true, female: false },
    { id: "Chikipi", male: false, female: true },
    { id: "Lamball", male: true, female: true },
  ]);
});

test("rosterToPool drops entries with neither gender owned", () => {
  const roster: RosterCounts = {
    Ghost: { male: 0, female: 0, best_ivs: { hp: 0, atk: 0, def: 0 } },
  };
  expect(rosterToPool(roster)).toEqual([]);
});
