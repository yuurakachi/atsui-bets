import type { Sport } from "@/domain";
import { fetchMatches } from "@/lib/espn";

const SPORTS: readonly Sport[] = ["liga_mx", "nfl"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Live ESPN scores for the picks grid, fetched here instead of in the browser: some
 * networks are blocked by ESPN's CDN, while the server is not. The CDN keeps each answer
 * for 30 seconds, so everyone watching the same round costs ESPN one request.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const sport = params.get("sport") as Sport;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if (!SPORTS.includes(sport) || !DATE.test(from) || !DATE.test(to)) {
    return new Response("Bad request", { status: 400 });
  }

  try {
    const matches = await fetchMatches(sport, from, to);
    return Response.json(matches, {
      headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=30" },
    });
  } catch (e) {
    return new Response((e as Error).message, { status: 502 });
  }
}
