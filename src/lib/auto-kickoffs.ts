import "server-only";
import { revalidatePath } from "next/cache";
import { kickoffUpdate, type MatchResult } from "@/domain";
import { espnDays, fetchMatchesOn } from "./espn";
import type { createServiceClient } from "./supabase/service";

export interface KickoffReport {
  pool: string;
  round: string;
  match: string;
  from: string;
  to: string;
  error?: string;
}

/**
 * Moves the Liga MX and NFL matches that haven't locked to ESPN's current kickoff, so a
 * provisional time from when the round was loaded doesn't decide when picks close.
 * Locked matches never move. With `dryRun` it only reports the changes.
 */
export async function syncKickoffs(
  supabase: ReturnType<typeof createServiceClient>,
  now: Date,
  { dryRun }: { dryRun: boolean },
): Promise<KickoffReport[]> {
  const { data: rounds, error } = await supabase
    .from("rounds")
    .select("id, name, pool:pools!inner(id, name, sport), events(id, external_id, home_team, away_team, starts_at, lock_at, result)")
    .eq("status", "scheduled")
    .in("pool.sport", ["liga_mx", "nfl"]);
  if (error) throw new Error(error.message);

  const reports: KickoffReport[] = [];
  for (const round of rounds ?? []) {
    const open = round.events
      .map((e) => ({ ...e, startsAt: new Date(e.starts_at), lockAt: new Date(e.lock_at) }))
      .filter((e) => e.external_id && (e.result as MatchResult | null) === null && e.lockAt > now);
    if (open.length === 0) continue;

    try {
      const espn = new Map(
        (await fetchMatchesOn(round.pool.sport, espnDays(open.map((e) => e.startsAt)))).map((m) => [m.externalId, m]),
      );
      for (const event of open) {
        const match = espn.get(event.external_id!);
        // A postponed match goes through "No cuenta", not here.
        if (!match || match.state !== "pre" || match.result !== null) continue;
        const update = kickoffUpdate(event, new Date(match.startsAt), now);
        if (!update) continue;

        reports.push({
          pool: round.pool.name,
          round: round.name,
          match: `${event.home_team} vs ${event.away_team}`,
          from: event.startsAt.toISOString(),
          to: update.startsAt.toISOString(),
        });
        if (dryRun) continue;
        const { error: updateError } = await supabase
          .from("events")
          .update({ starts_at: update.startsAt.toISOString(), lock_at: update.lockAt.toISOString() })
          .eq("id", event.id)
          // Only while it's still open, in case it locked during this run.
          .gt("lock_at", now.toISOString());
        if (updateError) reports.at(-1)!.error = updateError.message;
      }
      revalidatePath(`/quinielas/${round.pool.id}`, "layout");
    } catch (e) {
      reports.push({ pool: round.pool.name, round: round.name, match: "", from: "", to: "", error: (e as Error).message });
    }
  }
  return reports;
}
