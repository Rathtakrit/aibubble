// @ts-expect-error node:test has no types in this repo
import test from "node:test";
// @ts-expect-error node:assert has no types in this repo
import assert from "node:assert/strict";
import { handle } from "./vote-api.ts";
import type { D1Like } from "./vote-api.ts";

const now = new Date("2026-12-01T00:01:00Z");
const ip = "192.0.2.1";
const guess = { voter: "12345678-1234-4234-8234-123456789abc", choice: "when", month: "2026-12" };
const emptyTotals = { total: 0, already: 0, never: 0, when: {} };
const salt = "0123456789abcdef0123456789abcdef";

type BindValue = string | number | null;

function fakeDB() {
  const votes = new Map<string, { choice: string; month: string | null }>();
  const writes = new Map<string, number>();

  function prepare(sql: string, values: BindValue[] = []): ReturnType<D1Like["prepare"]> {
    return {
      bind: (...bound) => prepare(sql, bound),
      async first<T>() {
        assert.match(sql, /INSERT INTO vote_writes/);
        assert.match(sql, /ON CONFLICT \(net, day\) DO UPDATE SET n = n \+ 1 WHERE n < 20 RETURNING n/);
        const [net, day] = values;
        const key = `${net}:${day}`;
        const n = (writes.get(key) ?? 0) + 1;
        if (n > 20) return null;
        writes.set(key, n);
        return { n } as T;
      },
      async all<T>() {
        assert.match(sql, /FROM votes GROUP BY choice, month/);
        const groups = new Map<string, { choice: string; month: string | null; n: number }>();
        for (const { choice, month } of votes.values()) {
          const key = `${choice}:${month}`;
          groups.set(key, { choice, month, n: (groups.get(key)?.n ?? 0) + 1 });
        }
        return { results: [...groups.values()] as T[] };
      },
      async run() {
        assert.match(sql, /INSERT INTO votes/);
        assert.match(sql, /ON CONFLICT \(voter\) DO UPDATE/);
        const [voter, choice, month] = values as [string, string, string | null, string];
        votes.set(voter, { choice, month });
      },
    };
  }
  return { DB: { prepare }, votes, writes };
}

function request(path: string, method = "GET", body?: string, network = ip) {
  return new Request(`https://example.test${path}`, {
    method, body, headers: { "CF-Connecting-IP": network },
  });
}

function post(env: { DB: D1Like; VOTE_SALT?: string }, body: unknown = guess, network = ip, date = now) {
  return handle(request("/api/vote", "POST", JSON.stringify(body), network), { VOTE_SALT: salt, ...env }, date);
}

async function hmacHex(key: string, text: string) {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(text));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

test("a guess for the current UTC month is stored and shown in fresh totals", async () => {
  const env = fakeDB();
  const response = await post(env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const totals = { ...emptyTotals, total: 1, when: { "2026-12": 1 } };
  assert.deepEqual(await response.json(), totals);
  assert.deepEqual(env.votes.get(guess.voter), { choice: "when", month: "2026-12" });
  assert.deepEqual(await (await handle(request("/api/votes"), env, now)).json(), totals);
});

test("a second guess from the same voter replaces the first and already ignores month", async () => {
  const env = fakeDB();
  await post(env);
  const response = await post(env, { ...guess, voter: guess.voter.toUpperCase(), choice: "already", month: "not a month" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...emptyTotals, total: 1, already: 1 });
  assert.deepEqual(env.votes.get(guess.voter), { choice: "already", month: null });
});

test("the last allowed month works", async () => {
  const response = await post(fakeDB(), { ...guess, month: "2030-12" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...emptyTotals, total: 1, when: { "2030-12": 1 } });
});

for (const month of ["2026-11", "2031-01", "2032-01", "2036-12", "2026-13", "2026-1", "2026-12\n", undefined]) {
  test(`invalid month ${JSON.stringify(month)} is rejected`, async () => {
    const env = fakeDB();
    const response = await post(env, { ...guess, month });
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, "string");
    assert.equal(env.votes.size, 0);
  });
}

test("a bad voter ID, a non-v4 UUID, an unknown choice, and bad JSON are rejected", async () => {
  const env = fakeDB();
  for (const body of [
    JSON.stringify({ ...guess, voter: "not a UUID" }),
    JSON.stringify({ ...guess, voter: guess.voter.replace("-4234-", "-1234-") }),
    JSON.stringify({ ...guess, choice: "soon" }),
    "{not json",
  ]) {
    const response = await handle(request("/api/vote", "POST", body), env, now);
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(env.votes.size, 0);
});

test("the body limit counts UTF-8 bytes even without Content-Length", async () => {
  const env = fakeDB();
  const base = { ...guess, padding: "" };
  const padding = 1024 - JSON.stringify(base).length;
  assert.equal((await post(env, { ...base, padding: "x".repeat(padding) })).status, 200);
  const response = await post(env, { ...base, padding: "x".repeat(padding - 1) + "\u00e9" });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "The request body is too large." });
});

test("the 21st guess from one network is blocked until the next UTC day", async () => {
  const env = fakeDB();
  for (let i = 0; i < 20; i++) assert.equal((await post(env)).status, 200);
  const response = await post(env, { ...guess, choice: "never" });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: "Too many guesses from this network today." });
  assert.equal(env.votes.get(guess.voter)?.choice, "when");
  assert.equal((await post(env, guess, "192.0.2.2")).status, 200);
  assert.equal((await post(env, guess, ip, new Date("2026-12-02T00:00:00Z"))).status, 200);
});

test("the stored network key is an HMAC of the IP and UTC day, not the IP or a plain hash", async () => {
  const env = fakeDB();
  await post(env);
  const [key] = env.writes.keys();
  assert.doesNotMatch(key, /192\.0\.2\.1/);
  assert.equal(key, `${await hmacHex(salt, `${ip}:2026-12-01`)}:2026-12-01`);
  assert.equal(key.length, 64 + 1 + 10);
  const plain = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip}:2026-12-01`));
  const plainHex = Array.from(new Uint8Array(plain), (byte) => byte.toString(16).padStart(2, "0")).join("");
  assert.notEqual(key, `${plainHex}:2026-12-01`);
});

test("the same IP and day under two salts store two different network keys", async () => {
  const first = fakeDB();
  const second = fakeDB();
  const otherSalt = "fedcba9876543210fedcba9876543210";
  const body = JSON.stringify(guess);
  assert.equal((await handle(request("/api/vote", "POST", body), { DB: first.DB, VOTE_SALT: salt }, now)).status, 200);
  assert.equal((await handle(request("/api/vote", "POST", body), { DB: second.DB, VOTE_SALT: otherSalt }, now)).status, 200);
  const [keyOne] = first.writes.keys();
  const [keyTwo] = second.writes.keys();
  assert.equal(keyOne, `${await hmacHex(salt, `${ip}:2026-12-01`)}:2026-12-01`);
  assert.equal(keyTwo, `${await hmacHex(otherSalt, `${ip}:2026-12-01`)}:2026-12-01`);
  assert.notEqual(keyOne, keyTwo);
});

test("a missing or short VOTE_SALT refuses guesses, writes nothing, and GET still works", async () => {
  for (const VOTE_SALT of [undefined, "too-short", salt.slice(1)]) {
    const env = fakeDB();
    let response: Response | undefined;
    const logged = await captureLog(async () => {
      response = await handle(request("/api/vote", "POST", JSON.stringify(guess)), { DB: env.DB, VOTE_SALT }, now);
    });
    assert.equal(response?.status, 503);
    assert.equal(response?.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response?.json(), { error: "Guesses can't be reached right now." });
    assert.deepEqual(logged, ["vote api: VOTE_SALT is not set"]);
    assert.equal(env.votes.size, 0);
    assert.equal(env.writes.size, 0);

    const totals = await handle(request("/api/votes"), { DB: env.DB, VOTE_SALT }, now);
    assert.equal(totals.status, 200);
    assert.deepEqual(await totals.json(), emptyTotals);
  }
});

test("the log never holds the salt", async () => {
  const env = fakeDB();
  const logged = await captureLog(async () => {
    await handle(request("/api/vote", "POST", JSON.stringify(guess)), { DB: env.DB, VOTE_SALT: "short" }, now);
  });
  assert.doesNotMatch(logged.join(" "), /short/);
});

test("GET returns publicly cacheable totals, and unknown paths and methods return 404 JSON", async () => {
  const env = fakeDB();
  const response = await handle(request("/api/votes"), env, now);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=60");
  assert.deepEqual(await response.json(), emptyTotals);

  for (const unknown of [request("/api/unknown"), request("/api/vote"), request("/api/votes", "PUT")]) {
    const response = await handle(unknown, env, now);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Not found." });
  }
});

// The database is down: the handler answers with a JSON error and keeps the cause in the log only.
function brokenDB(message = "D1_ERROR: network unreachable") {
  return { DB: { prepare() { throw new Error(message); } } };
}

async function captureLog(run: () => Promise<void>) {
  const logged: string[] = [];
  const { error } = console;
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  try {
    await run();
  } finally {
    console.error = error;
  }
  return logged;
}

test("a database failure on GET returns 503 and logs the cause", async () => {
  const broken = brokenDB();
  let response: Response | undefined;
  const logged = await captureLog(async () => {
    response = await handle(request("/api/votes"), broken, now);
  });
  assert.equal(response?.status, 503);
  assert.equal(response?.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response?.json(), { error: "Guesses can't be reached right now." });
  assert.deepEqual(logged, ["vote api: D1_ERROR: network unreachable"]);
});

test("a database failure on a valid POST returns 503 and logs the cause", async () => {
  const broken = brokenDB("D1_ERROR: table votes is locked");
  let response: Response | undefined;
  const logged = await captureLog(async () => {
    response = await post(broken);
  });
  assert.equal(response?.status, 503);
  assert.equal(response?.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response?.json(), { error: "Guesses can't be reached right now." });
  assert.deepEqual(logged, ["vote api: D1_ERROR: table votes is locked"]);
  assert.doesNotMatch(logged.join(" "), /192\.0\.2\.1/);
});
