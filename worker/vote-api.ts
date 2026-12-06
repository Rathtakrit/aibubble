interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
}

type Choice = "already" | "never" | "when";
type Vote = { voter: string; choice: Choice; month: string | null };
type VoteRow = Pick<Vote, "choice" | "month"> & { n: number };

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const monthFormat = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseVote(body: unknown, now: Date): Vote | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Send a guess as a JSON object.";
  const { voter, choice, month } = body as Record<string, unknown>;
  if (typeof voter !== "string" || voter.length !== 36 || !uuidV4.test(voter)) return "Invalid voter ID.";
  if (choice !== "already" && choice !== "never" && choice !== "when") return "Unknown guess.";
  if (choice !== "when") return { voter: voter.toLowerCase(), choice, month: null };
  if (typeof month !== "string" || month.length !== 7 || !monthFormat.test(month) ||
      month < now.toISOString().slice(0, 7) || month > "2036-12") {
    return "Choose a month from this month through December 2036.";
  }
  return { voter: voter.toLowerCase(), choice, month };
}

export function totalsFromRows(rows: readonly VoteRow[]) {
  const totals = { total: 0, already: 0, never: 0, when: {} as Record<string, number> };
  for (const { choice, month, n } of rows) {
    totals.total += n;
    if (choice === "when") {
      if (month !== null) totals.when[month] = n;
    } else {
      totals[choice] += n;
    }
  }
  return totals;
}

async function readVote(request: Request, now: Date): Promise<Vote | string> {
  if (!request.body) return "Send a JSON body.";
  const reader = request.body.getReader();
  const bytes = new Uint8Array(1024);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) {
        await reader.cancel();
        return "The request body is too large.";
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return parseVote(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))), now);
  } catch {
    return "Invalid JSON body.";
  } finally {
    reader.releaseLock();
  }
}

const countVotes = "SELECT choice, month, COUNT(*) AS n FROM votes GROUP BY choice, month";
const countWrite = `INSERT INTO vote_writes (net, day, n) VALUES (?, ?, 1)
  ON CONFLICT (net, day) DO UPDATE SET n = n + 1 WHERE n < 20 RETURNING n`;
const saveVote = `INSERT INTO votes (voter, choice, month, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT (voter) DO UPDATE SET
    choice = excluded.choice, month = excluded.month, updated_at = excluded.updated_at`;

async function totalsResponse(db: D1Like, cache: string): Promise<Response> {
  const { results } = await db.prepare(countVotes).all<VoteRow>();
  return Response.json(totalsFromRows(results), { headers: { "Cache-Control": cache } });
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

// A keyed hash: without VOTE_SALT nobody, us included, can recover the address from the stored value.
async function networkKey(ip: string, day: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${ip}:${day}`));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function handle(
  request: Request,
  env: { DB: D1Like; VOTE_SALT?: string },
  now: Date,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === "GET" && pathname !== "/api/votes") return errorResponse("Not found.", 404);
  if (request.method !== "GET" && (request.method !== "POST" || pathname !== "/api/vote")) {
    return errorResponse("Not found.", 404);
  }

  let vote: Vote | null = null;
  if (request.method === "POST") {
    const parsed = await readVote(request, now);
    if (typeof parsed === "string") return errorResponse(parsed, 400);
    vote = parsed;
  }

  try {
    if (!vote) return await totalsResponse(env.DB, "public, max-age=60");

    // A fixed line, never the salt's value.
    if (!env.VOTE_SALT || env.VOTE_SALT.length < 32) {
      console.error("vote api: VOTE_SALT is not set");
      return errorResponse("Guesses can’t be reached right now.", 503);
    }

    const timestamp = now.toISOString();
    const day = timestamp.slice(0, 10);
    const ip = request.headers.get("CF-Connecting-IP") ?? "";
    const net = await networkKey(ip, day, env.VOTE_SALT);

    // Check and increment in one write so simultaneous guesses cannot pass the cap.
    const write = await env.DB.prepare(countWrite).bind(net, day).first<{ n: number }>();
    if (write === null) return errorResponse("Too many guesses from this network today.", 429);

    await env.DB.prepare(saveVote).bind(vote.voter, vote.choice, vote.month, timestamp).run();
    return await totalsResponse(env.DB, "no-store");
  } catch (error) {
    // The message only: the request's address and its key never go to the log.
    console.error("vote api:", error instanceof Error ? error.message : error);
    return errorResponse("Guesses can’t be reached right now.", 503);
  }
}
