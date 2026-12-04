"use server";

import { revalidatePath } from "next/cache";
import { finishedBeforeMeeting, meetingOptions, roundFinishedAt } from "@/domain";
import { requirePlayer } from "@/lib/dal";
import { settlementPeriodFor } from "@/lib/rounds";
import { meetingKey } from "@/lib/settlement";
import { createClient } from "@/lib/supabase/server";

/**
 * Marks a pool's monthly money as collected and paid at the meeting `meeting`
 * (YYYY-MM-DD, a Saturday). Rounds that finished after it move to the next period first.
 * Allowed for the admin and the pool's sub-admin; the database's row level security
 * enforces it.
 */
export async function markPeriodSettled(poolId: string, periodId: string, meeting: string) {
  const player = await requirePlayer();
  const supabase = await createClient();

  const { data: period } = await supabase
    .from("settlement_periods")
    .select("cutoff_at")
    .eq("id", periodId)
    .eq("pool_id", poolId)
    .is("settled_at", null)
    .maybeSingle();
  if (!period) throw new Error("Este corte ya estaba cerrado.");
  const meetingAt = meetingOptions(new Date(period.cutoff_at)).find((o) => meetingKey(o) === meeting);
  if (!meetingAt) throw new Error("Esa fecha de reunión no corresponde a este corte.");

  // Each step can be retried: the period stays open until the last one.
  if (meetingAt.getTime() !== new Date(period.cutoff_at).getTime()) {
    const { error } = await supabase
      .from("settlement_periods")
      .update({ cutoff_at: meetingAt.toISOString() })
      .eq("id", periodId);
    if (error) throw new Error(error.message);
  }

  const { data: rounds } = await supabase
    .from("rounds")
    .select("id, pool:pools(sport), events(starts_at)")
    .eq("settlement_period_id", periodId);
  for (const round of rounds ?? []) {
    if (!round.pool || round.events.length === 0) continue;
    const finishedAt = roundFinishedAt(round.pool.sport, round.events.map((e) => new Date(e.starts_at)));
    if (finishedBeforeMeeting(finishedAt, meetingAt)) continue;
    const nextPeriodId = await settlementPeriodFor(supabase, poolId, finishedAt);
    const { error } = await supabase.from("rounds").update({ settlement_period_id: nextPeriodId }).eq("id", round.id);
    if (error) throw new Error(error.message);
  }

  const { data, error } = await supabase
    .from("settlement_periods")
    .update({ settled_at: new Date().toISOString(), settled_by: player.id })
    .eq("id", periodId)
    .eq("pool_id", poolId)
    .is("settled_at", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("No tienes permiso para cerrar este corte, o ya estaba cerrado.");

  revalidatePath(`/quinielas/${poolId}`, "layout");
}
