import "server-only";
import { cache } from "react";
import {
  F1_PICK_POSITIONS,
  f1PicksShownFrom,
  matchLock,
  openDefaultCutoff,
  orderByPosition,
  perfectRoundBonus,
  perfectRoundPoints,
  rankEntries,
  roundFinishedAt,
  scoreF1Pick,
  scoreMatchPicks,
  settleRound,
  shownRounds,
  type MatchOutcome,
  type MatchResult,
  type Sport,
} from "@/domain";
import { playerName } from "./format";
import { nextDayEvents } from "./reminders";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./supabase/database.types";
import { createClient } from "./supabase/server";

/** A signed-in admin's client, or the service client of the automatic results. */
type Supabase = SupabaseClient<Database>;

export interface NewEvent {
  externalId: string;
  home: string;
  away: string;
  startsAt: Date;
}

/** Lock time per event, following docs/RULES.md §3. */
export function lockTimes(events: readonly NewEvent[]): Date[] {
  return events.map((e) => matchLock(e.startsAt));
}

export interface RoundDetail {
  id: string;
  poolId: string;
  sport: Sport;
  name: string;
  status: "scheduled" | "completed" | "cancelled";
  events: {
    id: string;
    externalId: string | null;
    home: string;
    away: string;
    startsAt: Date;
    lockAt: Date;
    result: MatchResult | null;
  }[];
  players: { id: string; name: string }[];
  /** Picks this player is allowed to see: their own, everyone's after the lock, all for pool admins. */
  picks: { eventId: string; playerId: string; selection: MatchOutcome }[];
}

export const getRoundDetail = cache(async (poolId: string, roundId: string): Promise<RoundDetail | null> => {
  const supabase = await createClient();
  const { data: round } = await supabase
    .from("rounds")
    .select("id, pool_id, name, status, pool:pools(sport)")
    .eq("id", roundId)
    .eq("pool_id", poolId)
    .maybeSingle();
  if (!round?.pool) return null;

  const [{ data: events }, { data: enrollments }] = await Promise.all([
    supabase
      .from("events")
      .select("id, external_id, home_team, away_team, starts_at, lock_at, result")
      .eq("round_id", roundId)
      .order("starts_at"),
    supabase.from("enrollments").select("player:players(id, display_name, nickname)").eq("pool_id", poolId),
  ]);
  const { data: picks } = await supabase
    .from("match_picks")
    .select("event_id, player_id, selection")
    .in("event_id", (events ?? []).map((e) => e.id));

  return {
    id: round.id,
    poolId: round.pool_id,
    sport: round.pool.sport,
    name: round.name,
    status: round.status,
    events: (events ?? []).map((e) => ({
      id: e.id,
      externalId: e.external_id,
      home: e.home_team ?? "?",
      away: e.away_team ?? "?",
      startsAt: new Date(e.starts_at),
      lockAt: new Date(e.lock_at),
      result: (e.result as MatchResult | null) ?? null,
    })),
    players: (enrollments ?? [])
      .flatMap((e) => (e.player ? [{ id: e.player.id, name: playerName(e.player) }] : []))
      .sort((a, b) => a.name.localeCompare(b.name)),
    picks: (picks ?? []).map((p) => ({ eventId: p.event_id, playerId: p.player_id, selection: p.selection })),
  };
});

export interface UpcomingRound {
  id: string;
  poolId: string;
  sport: Sport;
  name: string;
  /** When the next open event locks; the first lock of the round once they all have. */
  firstLockAt: Date;
  /** Every event has locked. */
  closed: boolean;
  /** Picks to make: one per match, or ten positions per F1 race. */
  events: number;
  /** Picks still open that the player hasn't made. */
  missing: number;
}

/** Rounds more than this far after a pool's next deadline aren't shown yet (F1 loads the whole season). */
const UPCOMING_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;

/**
 * Scheduled rounds of the given pools, with how many open picks the player is missing:
 * rounds waiting for results, and those of each pool's next deadline.
 */
export const getUpcomingRounds = cache(async (poolIds: string[], playerId: string): Promise<UpcomingRound[]> => {
  if (poolIds.length === 0) return [];
  const supabase = await createClient();
  const { data: rounds } = await supabase
    .from("rounds")
    .select("id, pool_id, name, ordinal, pool:pools(sport), events(id, lock_at, result)")
    .in("pool_id", poolIds)
    .eq("status", "scheduled")
    .order("ordinal");

  // A match that doesn't count (postponed) needs no pick.
  for (const r of rounds ?? []) r.events = r.events.filter((e) => e.result !== "void");
  const eventIds = (rounds ?? []).flatMap((r) => r.events.map((e) => e.id));
  const [{ data: matchPicks }, { data: f1Picks }] = eventIds.length
    ? await Promise.all([
        supabase.from("match_picks").select("event_id").eq("player_id", playerId).in("event_id", eventIds),
        supabase.from("f1_picks").select("event_id").eq("player_id", playerId).in("event_id", eventIds),
      ])
    : [{ data: [] }, { data: [] }];
  const picked = new Map<string, number>();
  for (const p of [...(matchPicks ?? []), ...(f1Picks ?? [])]) picked.set(p.event_id, (picked.get(p.event_id) ?? 0) + 1);
  const now = Date.now();

  const upcoming = (rounds ?? [])
    .filter((r) => r.events.length > 0 && r.pool)
    .map((r) => {
      const sport = r.pool!.sport;
      const perEvent = sport === "f1" ? F1_PICK_POSITIONS : 1;
      const open = r.events.filter((e) => new Date(e.lock_at).getTime() > now);
      return {
        id: r.id,
        poolId: r.pool_id,
        sport,
        name: r.name,
        firstLockAt: new Date(Math.min(...(open.length ? open : r.events).map((e) => new Date(e.lock_at).getTime()))),
        closed: open.length === 0,
        events: r.events.length * perEvent,
        missing: open.reduce((acc, e) => acc + perEvent - Math.min(perEvent, picked.get(e.id) ?? 0), 0),
      };
    });

  // The same rule decides when the "picks are open" notification goes out.
  const shown = new Set(shownRounds(upcoming.filter((r) => !r.closed), new Date(now)).map((r) => r.id));
  return upcoming.filter((r) => r.closed || shown.has(r.id));
});

export interface OpenRoundProgress {
  id: string;
  name: string;
  firstLockAt: Date;
  openEvents: number;
  players: number;
  missing: { name: string; count: number }[];
}

/**
 * Open rounds of a pool with who still has open picks left. Needs a pool admin's
 * session: row level security hides other players' picks before the lock.
 */
export async function getOpenRoundsProgress(poolId: string): Promise<OpenRoundProgress[]> {
  const supabase = await createClient();
  const [{ data: rounds }, { data: enrollments }] = await Promise.all([
    supabase
      .from("rounds")
      .select("id, name, ordinal, pool:pools(sport), events(id, lock_at, result)")
      .eq("pool_id", poolId)
      .eq("status", "scheduled")
      .order("ordinal"),
    supabase.from("enrollments").select("player:players(id, display_name, nickname)").eq("pool_id", poolId),
  ]);
  const players = (enrollments ?? [])
    .flatMap((e) => (e.player ? [{ id: e.player.id, name: playerName(e.player) }] : []))
    .sort((a, b) => a.name.localeCompare(b.name));

  const now = Date.now();
  let open = (rounds ?? [])
    .map((r) => ({ ...r, events: r.events.filter((e) => e.result !== "void" && new Date(e.lock_at).getTime() > now) }))
    .filter((r) => r.events.length > 0);
  const firstLock = (r: (typeof open)[number]) => Math.min(...r.events.map((e) => new Date(e.lock_at).getTime()));
  // F1 loads the whole season: only chase the next weekend.
  const nextDeadline = Math.min(...open.map(firstLock));
  const sport = rounds?.[0]?.pool?.sport;
  open = open.filter(
    (r) =>
      firstLock(r) <= nextDeadline + UPCOMING_WINDOW_MS &&
      (sport !== "f1" || f1PicksShownFrom(new Date(firstLock(r))).getTime() <= now),
  );
  // NFL games lock one by one: chase the games of the next day that has any.
  if (sport === "nfl") {
    open = open.map((r) => {
      const next = new Set(nextDayEvents(r.events.map((e) => ({ id: e.id, lockAt: new Date(e.lock_at) }))).map((e) => e.id));
      return { ...r, events: r.events.filter((e) => next.has(e.id)) };
    });
  }

  const f1 = sport === "f1";
  const perEvent = f1 ? F1_PICK_POSITIONS : 1;
  const eventIds = open.flatMap((r) => r.events.map((e) => e.id));
  const { data: picks } = eventIds.length
    ? await supabase.from(f1 ? "f1_picks" : "match_picks").select("event_id, player_id").in("event_id", eventIds)
    : { data: [] };
  const picked = new Map<string, number>();
  for (const p of picks ?? []) picked.set(`${p.player_id}:${p.event_id}`, (picked.get(`${p.player_id}:${p.event_id}`) ?? 0) + 1);

  return open.map((r) => ({
    id: r.id,
    name: r.name,
    firstLockAt: new Date(firstLock(r)),
    openEvents: r.events.length * perEvent,
    players: players.length,
    missing: players
      .map((p) => ({
        name: p.name,
        count: r.events.reduce((acc, e) => acc + perEvent - Math.min(perEvent, picked.get(`${p.id}:${e.id}`) ?? 0), 0),
      }))
      .filter((p) => p.count > 0),
  }));
}

/**
 * Scores a round once every event has a result: points, weekly prize, jackpot share,
 * perfect-round bonus and settlement period. Runs with the caller's session, so only
 * the pool's admins can do it (row level security). Returns false if results are missing.
 * Re-scoring (e.g. an F1 disqualification) keeps the round's settlement period, and is
 * refused once that period's money has been settled.
 */
/**
 * Creates the next round of a Liga MX or NFL pool with these matches. A match plays in
 * one round only; one that didn't count where it was first loaded (postponed) may be
 * loaded again in the round of the week it's played.
 */
export async function createMatchRound(
  supabase: Supabase,
  pool: { id: string; sport: Sport },
  name: string,
  matches: readonly NewEvent[],
): Promise<{ ok: boolean; message: string }> {
  const { data: last } = await supabase
    .from("rounds")
    .select("ordinal")
    .eq("pool_id", pool.id)
    .order("ordinal", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: taken } = await supabase
    .from("events")
    .select("external_id, result, round:rounds!inner(name, pool_id)")
    .eq("round.pool_id", pool.id)
    .in("external_id", matches.map((m) => m.externalId));
  const repeated = (taken ?? []).find((e) => e.result !== "void");
  if (repeated) {
    const match = matches.find((m) => m.externalId === repeated.external_id)!;
    return { ok: false, message: `${match.home} vs ${match.away} ya está en ${repeated.round.name}. Quítalo de la lista.` };
  }

  const locks = lockTimes(matches);
  // An NFL week can be loaded once it's under way: games lock one by one, and the ones
  // already locked are left for the pool's admins to enter on behalf.
  const open = locks.filter((lock) => lock.getTime() > Date.now()).length;
  if (pool.sport === "nfl" ? open === 0 : open < locks.length) {
    return {
      ok: false,
      message:
        pool.sport === "nfl"
          ? "Todos los juegos de esa semana ya cerraron."
          : "Algún partido ya cerró sus pics. Elige una jornada futura.",
    };
  }

  const { data: round, error } = await supabase
    .from("rounds")
    .insert({
      pool_id: pool.id,
      name,
      kind: pool.sport === "nfl" ? "week" : "matchday",
      ordinal: (last?.ordinal ?? 0) + 1,
    })
    .select("id")
    .single();
  if (error) return { ok: false, message: error.message };

  const { error: eventsError } = await supabase.from("events").insert(
    matches.map((e, i) => ({
      round_id: round.id,
      external_id: e.externalId,
      home_team: e.home,
      away_team: e.away,
      starts_at: e.startsAt.toISOString(),
      lock_at: locks[i].toISOString(),
    })),
  );
  if (eventsError) {
    await supabase.from("rounds").delete().eq("id", round.id);
    return { ok: false, message: eventsError.message };
  }

  const noun = pool.sport === "nfl" ? "juegos" : "partidos";
  return { ok: true, message: `${name} creada con ${matches.length} ${noun}.` };
}

/**
 * Saves the final results of a round's matches (by ESPN id) and scores the round once
 * every match has one. A match an admin marked as not counting stays that way.
 */
export async function saveMatchResults(
  supabase: Supabase,
  roundId: string,
  matches: readonly { externalId: string; result: MatchResult | null }[],
): Promise<{ updated: number; scored: boolean }> {
  let updated = 0;
  for (const m of matches) {
    if (m.result === null) continue;
    const { data, error } = await supabase
      .from("events")
      .update({ result: m.result })
      .eq("round_id", roundId)
      .eq("external_id", m.externalId)
      .or("result.is.null,result.neq.void")
      .select("id");
    if (error) throw new Error(error.message);
    updated += data.length;
  }
  return { updated, scored: await scoreRound(supabase, roundId) };
}

export async function scoreRound(supabase: Supabase, roundId: string): Promise<boolean> {
  const { data: round } = await supabase
    .from("rounds")
    .select(
      "id, pool_id, settlement_period_id, pool:pools(sport, entry_fee_cents, jackpot_opening_cents), period:settlement_periods(settled_at)",
    )
    .eq("id", roundId)
    .single();
  if (!round?.pool) throw new Error("Jornada no encontrada.");
  if (round.period?.settled_at) throw new Error("Esta jornada ya se liquidó en un corte; no se puede recalificar.");

  const { data: events } = await supabase
    .from("events")
    .select("id, starts_at, result")
    .eq("round_id", roundId);
  if (!events?.length) return false;

  const [{ data: enrollments }, { data: previousRounds }] = await Promise.all([
    supabase.from("enrollments").select("player_id").eq("pool_id", round.pool_id),
    supabase
      .from("rounds")
      .select("id, jackpot_cents")
      .eq("pool_id", round.pool_id)
      .eq("status", "completed")
      .neq("id", roundId),
  ]);
  const playerIds = (enrollments ?? []).map((e) => e.player_id);

  // F1: whoever made no picks repeats their previous lineup. A scheduled job does it right
  // after the lock; this covers a round scored before that job ran.
  if (round.pool.sport === "f1") {
    for (const event of events) {
      const { error } = await supabase.rpc("fill_missing_f1_picks", { p_event_id: event.id });
      if (error) throw new Error(error.message);
    }
  }

  const scoring =
    round.pool.sport === "f1"
      ? await f1Points(supabase, events.map((e) => e.id), playerIds)
      : await matchPoints(supabase, round.pool.sport, events, playerIds);
  if (!scoring) return false;

  // Jackpot balance before this round, to pay a perfect-round bonus.
  const { data: previousBonuses } = await supabase
    .from("round_results")
    .select("bonus_cents")
    .in("round_id", (previousRounds ?? []).map((r) => r.id));
  const jackpotBalance =
    round.pool.jackpot_opening_cents +
    (previousRounds ?? []).reduce((acc, r) => acc + (r.jackpot_cents ?? 0), 0) -
    (previousBonuses ?? []).reduce((acc, r) => acc + r.bonus_cents, 0);

  const entries = playerIds.map((id) => ({ profileId: id, points: scoring.points.get(id) ?? 0 }));
  const settlement = settleRound(entries, {
    entryFeeCents: round.pool.entry_fee_cents,
    maxPoints: scoring.maxPoints,
  });
  const bonus = perfectRoundBonus(jackpotBalance, settlement.perfectIds.length);
  const positions = new Map<string, number>();
  for (const group of rankEntries(entries)) for (const id of group.profileIds) positions.set(id, group.from);

  const periodId =
    round.settlement_period_id ??
    (await settlementPeriodFor(
      supabase,
      round.pool_id,
      roundFinishedAt(round.pool.sport, events.map((e) => new Date(e.starts_at))),
    ));

  const { error: deleteError } = await supabase.from("round_results").delete().eq("round_id", roundId);
  if (deleteError) throw new Error(deleteError.message);
  const { error: insertError } = await supabase.from("round_results").insert(
    entries.map((e) => ({
      round_id: roundId,
      player_id: e.profileId,
      points: e.points,
      position: positions.get(e.profileId)!,
      prize_cents: settlement.wonCents.get(e.profileId) ?? 0,
      bonus_cents: settlement.perfectIds.includes(e.profileId) ? bonus : 0,
    })),
  );
  if (insertError) throw new Error(insertError.message);

  const { error: roundError } = await supabase
    .from("rounds")
    .update({
      status: "completed",
      pot_cents: settlement.potCents,
      jackpot_cents: settlement.jackpotCents,
      settlement_period_id: periodId,
    })
    .eq("id", roundId);
  if (roundError) throw new Error(roundError.message);
  return true;
}

interface RoundPoints {
  points: Map<string, number>;
  /** Points of a perfect round. */
  maxPoints: number;
}

/** Liga MX / NFL: null until every match has a result. */
async function matchPoints(
  supabase: Supabase,
  sport: Sport,
  events: { id: string; result: string | null }[],
  playerIds: string[],
): Promise<RoundPoints | null> {
  if (events.some((e) => e.result === null)) return null;
  const { data: picks } = await supabase
    .from("match_picks")
    .select("event_id, player_id, selection")
    .in("event_id", events.map((e) => e.id));

  const scored = events.map((e) => ({ id: e.id, result: e.result as MatchResult }));
  const points = new Map(
    playerIds.map((id) => {
      const mine = Object.fromEntries(
        (picks ?? []).filter((p) => p.player_id === id).map((p) => [p.event_id, p.selection]),
      );
      return [id, scoreMatchPicks(scored, mine)];
    }),
  );
  return { points, maxPoints: perfectRoundPoints(sport, scored.map((e) => e.result)) };
}

/** F1: null until every race of the round has an official classification down to P10. */
async function f1Points(supabase: Supabase, eventIds: string[], playerIds: string[]): Promise<RoundPoints | null> {
  const [{ data: classification }, { data: picks }] = await Promise.all([
    supabase.from("f1_classification").select("event_id, position, driver_id").in("event_id", eventIds),
    supabase.from("f1_picks").select("event_id, player_id, position, driver_id").in("event_id", eventIds),
  ]);

  const order = (rows: { position: number; driver_id: string }[]) =>
    orderByPosition(rows.map((r) => ({ position: r.position, driverId: r.driver_id })));

  const points = new Map(playerIds.map((id) => [id, 0]));
  for (const eventId of eventIds) {
    const official = order((classification ?? []).filter((c) => c.event_id === eventId));
    if (official.some((d) => d === null)) return null;
    for (const id of playerIds) {
      const pick = order((picks ?? []).filter((p) => p.event_id === eventId && p.player_id === id));
      points.set(id, points.get(id)! + scoreF1Pick(pick, official as string[]));
    }
  }
  return { points, maxPoints: F1_PICK_POSITIONS * eventIds.length };
}

/** The pool's first open settlement period after the round finished, created if needed. */
export async function settlementPeriodFor(supabase: Supabase, poolId: string, finishedAt: Date): Promise<string> {
  const { data: existing } = await supabase
    .from("settlement_periods")
    .select("id")
    .eq("pool_id", poolId)
    .gt("cutoff_at", finishedAt.toISOString())
    .is("settled_at", null)
    .order("cutoff_at")
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id;

  // Every existing period takes its month, including an open one whose meeting was moved
  // earlier than the round's finish.
  const { data: taken } = await supabase.from("settlement_periods").select("cutoff_at").eq("pool_id", poolId);
  const cutoff = openDefaultCutoff(finishedAt, (taken ?? []).map((p) => new Date(p.cutoff_at)));
  const { data: created, error } = await supabase
    .from("settlement_periods")
    .insert({ pool_id: poolId, cutoff_at: cutoff.toISOString() })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return created.id;
}
