// @ts-expect-error node:test has no types in this repo
import test from "node:test";
// @ts-expect-error node:assert has no types in this repo
import assert from "node:assert/strict";
import { guessLabel, layoutGuesses, quarterEndMonth, quarterIndex, readGuess, voterId, writeGuess } from "./vote.ts";
import type { Totals } from "./vote.ts";

const empty: Totals = { total: 0, already: 0, never: 0, when: {} };

test("month keys cover exactly 16 quarters from January 2027 through 2030", () => {
  for (const [month, quarter] of [["2027-01", 0], ["2027-03", 0], ["2027-04", 1], ["2030-10", 15], ["2030-12", 15]] as const) {
    assert.equal(quarterIndex(month), quarter);
  }
  for (const month of ["2026-12", "2031-01", "2031-12", "2032-01", "2036-12", "2027-1", "2027-00", "2027-13", "2027-01\n", ""]) {
    assert.equal(quarterIndex(month), null);
  }
});

test("quarterEndMonth maps any calendar month to its end-of-quarter code", () => {
  for (const [month, end] of [["01", "03"], ["03", "03"], ["04", "06"], ["08", "09"], ["10", "12"], ["12", "12"]] as const) {
    assert.equal(quarterEndMonth(month), end);
  }
});

test("quarters share one dot scale, and endpoint areas use that same scale", () => {
  const layout = layoutGuesses({ total: 48, already: 12, never: 3, when: {
    "2027-01": 15, "2027-03": 15, "2030-12": 3,
  } }, { choice: "when", month: "2030-12" });
  assert.equal(layout.dotValue, 3);
  assert.equal(layout.dots.filter(dot => dot.x === 56).length, 10);
  assert.deepEqual(layout.dots.slice(0, 2), [{ x: 56, y: 128 }, { x: 56, y: 121.8 }]);
  assert.deepEqual(layout.dots.at(-1), { x: 350, y: 128 });
  assert.deepEqual(layout.you, { x: 350, y: 128 });
  const dotArea = Math.PI * 2.6 ** 2;
  assert.equal(Math.PI * layout.alreadyR ** 2, 4 * dotArea);
  assert.equal(Math.PI * layout.neverR ** 2, dotArea);
});

test("the middle quarter uses dated vote counts, not rounded dots or endpoint votes", () => {
  const { median, ticks } = layoutGuesses({ total: 100, already: 70, never: 20, when: {
    "2027-01": 3, "2028-04": 2, "2028-06": 3, "2030-12": 2,
  } }, null);
  assert.deepEqual(median, { quarter: 5, x: 56 + 5 * 294 / 15, label: "Q2 2028" });
  assert.deepEqual(ticks.map(tick => tick.label), ["2027", "2028", "2029", "2030"]);
});

test("empty results have no visible marks or middle guess", () => {
  const { dotValue, dots, alreadyR, neverR, median, you } = layoutGuesses(empty, null);
  assert.deepEqual({ dotValue, dots, alreadyR, neverR, median, you }, {
    dotValue: 1, dots: [], alreadyR: 0, neverR: 0, median: null, you: null,
  });
});

test("guess labels match the card copy", () => {
  assert.equal(guessLabel({ choice: "already" }), "It already popped");
  assert.equal(guessLabel({ choice: "never" }), "It won't pop");
  assert.equal(guessLabel({ choice: "when", month: "2028-08" }), "Q3 2028");
  assert.equal(guessLabel({ choice: "when", month: "2028-09" }), "Q3 2028");
});

test("guesses and the voter UUID persist, and bad entries are ignored", () => {
  const entries = new Map<string, string>();
  const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); } };
  const guess = { choice: "when", month: "2028-09" } as const;
  writeGuess(storage, guess);
  assert.deepEqual(readGuess(storage), guess);
  assert.equal(entries.get("aibubble-pop-guess"), JSON.stringify(guess));
  const voter = voterId(storage);
  assert.match(voter, /^[\da-f-]{36}$/);
  assert.equal(entries.get("aibubble-voter"), voter);
  assert.equal(voterId(storage), voter);
  entries.set("aibubble-pop-guess", '{"choice":"when","month":"2031-01"}');
  assert.equal(readGuess(storage), null);
  entries.set("aibubble-pop-guess", "{");
  assert.equal(readGuess(storage), null);
});

test("blocked storage never throws and voting can reuse an in-memory UUID", () => {
  const blocked = () => { throw new Error("storage blocked"); };
  const storage = { getItem: blocked, setItem: blocked };
  assert.equal(readGuess(storage), null);
  assert.doesNotThrow(() => writeGuess(storage, { choice: "already" }));
  assert.equal(voterId(storage), voterId(storage));
});
