import type { VisitStorage } from "./visit.ts";

export type Guess = { choice: "already" } | { choice: "never" } | { choice: "when"; month: string };
export type Totals = { total: number; already: number; never: number; when: Record<string, number> };

export const voteYears = ["2027", "2028", "2029", "2030", "2031"] as const;
export const voteQuarters = [
  { id: "03", label: "Q1" },
  { id: "06", label: "Q2" },
  { id: "09", label: "Q3" },
  { id: "12", label: "Q4" },
] as const;

export function quarterEndMonth(month: string): string {
  const index = Math.floor((Number(month) - 1) / 3);
  return voteQuarters[index]?.id ?? month;
}

export function quarterIndex(month: string): number | null {
  const match = /^(202[7-9]|203[01])-(0[1-9]|1[0-2])$/.exec(month);
  return match && match[0] === month ? (Number(match[1]) - 2027) * 4 + Math.floor((Number(match[2]) - 1) / 3) : null;
}

const quarterX = (quarter: number) => 56 + quarter * (350 - 56) / 19;
const dotY = (row: number) => 128 - row * 6.2;

export function layoutGuesses(totals: Totals, guess: Guess | null) {
  const counts = Array<number>(20).fill(0);
  for (const [month, count] of Object.entries(totals.when)) {
    const quarter = quarterIndex(month);
    if (quarter !== null) counts[quarter] += count;
  }
  const dotValue = Math.max(1, Math.ceil(Math.max(...counts) / 12));
  const rows = counts.map(count => Math.round(count / dotValue));
  const dots = rows.flatMap((size, quarter) =>
    Array.from({ length: size }, (_, row) => ({ x: quarterX(quarter), y: dotY(row) })));
  const radius = (count: number) => 2.6 * Math.sqrt(count / dotValue);
  const alreadyR = radius(totals.already);
  const neverR = radius(totals.never);

  const datedTotal = counts.reduce((sum, count) => sum + count, 0);
  let cumulative = 0;
  const middle = datedTotal === 0 ? -1 : counts.findIndex(count => (cumulative += count) >= datedTotal / 2);
  const median = middle < 0 ? null : {
    quarter: middle,
    x: quarterX(middle),
    label: `Q${(middle % 4) + 1} ${2027 + Math.floor(middle / 4)}`,
  };

  const pickedQuarter = guess?.choice === "when" ? quarterIndex(guess.month) : null;
  const you = guess?.choice === "already" ? { x: 20, y: 125 - alreadyR * 2 }
    : guess?.choice === "never" ? { x: 378, y: 125 - neverR * 2 }
    : pickedQuarter === null ? null
    : { x: quarterX(pickedQuarter), y: dotY(Math.max(0, rows[pickedQuarter] - 1)) };
  const ticks = [0, 4, 8, 12, 16].map(quarter => ({ x: quarterX(quarter), label: String(2027 + quarter / 4) }));
  return { dotValue, dots, alreadyR, neverR, median, you, ticks };
}

export function guessLabel(guess: Guess): string {
  if (guess.choice === "already") return "It already popped";
  if (guess.choice === "never") return "It won't pop";
  return `Q${Math.floor((Number(guess.month.slice(5)) - 1) / 3) + 1} ${guess.month.slice(0, 4)}`;
}

const GUESS_KEY = "aibubble-pop-guess";
const VOTER_KEY = "aibubble-voter";

export function voteStorage(): VisitStorage | null {
  try { return window.localStorage; } catch { return null; }
}

export function readGuess(storage: VisitStorage | null): Guess | null {
  try {
    const value = JSON.parse(storage?.getItem(GUESS_KEY) ?? "null");
    if (value?.choice === "already" || value?.choice === "never") return { choice: value.choice };
    if (value?.choice === "when" && typeof value.month === "string" && quarterIndex(value.month) !== null) {
      return { choice: "when", month: value.month };
    }
  } catch { /* A missing or unreadable entry is not a guess. */ }
  return null;
}

export function writeGuess(storage: VisitStorage | null, guess: Guess): void {
  try { storage?.setItem(GUESS_KEY, JSON.stringify(guess)); } catch { /* Storage is optional. */ }
}

let fallbackVoter: string | undefined;
export function voterId(storage: VisitStorage | null): string {
  try {
    const saved = storage?.getItem(VOTER_KEY);
    if (saved && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(saved)) return saved;
  } catch { /* Keep one ID in memory if storage is blocked. */ }
  const voter = fallbackVoter ??= crypto.randomUUID();
  try { storage?.setItem(VOTER_KEY, voter); } catch { /* Storage is optional. */ }
  return voter;
}
