import "server-only";
import { cache } from "react";
import {
  buildStatement,
  finishedBeforeMeeting,
  localDateOf,
  meetingMonthCutoff,
  meetingOptions,
  roundFinishedAt,
  type Cents,
  type StatementLine,
} from "@/domain";
import { playerName } from "./format";
import { createClient } from "./supabase/server";

export interface PeriodRound {
  id: string;
  name: string;
  participants: number;
  potCents: Cents;
  prizesCents: Cents;
  jackpotCents: Cents;
}

/** The meeting date another pool already closed its period with, for the same month. */
export interface ConfirmedMeeting {
  cutoffAt: Date;
  poolName: string;
  settledBy: string;
}

export interface PeriodStatement {
  id: string;
  cutoffAt: Date;
  /** Cutoff of the meeting being shown: rounds finished after it move to the next period. */
  meetingAt: Date;
  meetingOptions: Date[];
  confirmed: ConfirmedMeeting | null;
  rounds: PeriodRound[];
  /** Rounds of the period that finished after the meeting; they go to the next one. */
  movedRounds: { id: string; name: string }[];
  lines: (StatementLine & { name: string })[];
  collectedCents: Cents;
  paidOutCents: Cents;
  keptCents: Cents;
}

/** A meeting date as YYYY-MM-DD in Mexico City, as used in the page's URL. */
export function meetingKey(cutoff: Date): string {
  const { year, month, day } = localDateOf(cutoff);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * The pool's oldest settlement period that hasn't been paid yet, with everyone's balance
 * for the meeting `meeting` (YYYY-MM-DD). Without a valid one, the meeting date another
 * pool already closed this month with, or else the period's own cutoff.
 */
export const getOpenPeriod = cache(
  async (poolId: string, meeting?: string): Promise<PeriodStatement | null> => {
    const supabase = await createClient();

    const { data: period } = await supabase
      .from("settlement_periods")
      .select("id, cutoff_at")
      .eq("pool_id", poolId)
      .is("settled_at", null)
      .order("cutoff_at")
      .limit(1)
      .maybeSingle();
    if (!period) return null;

    const cutoffAt = new Date(period.cutoff_at);
    const options = meetingOptions(cutoffAt);
    const confirmed = await confirmedMeeting(poolId, cutoffAt);
    const meetingAt =
      options.find((o) => meetingKey(o) === meeting) ??
      (confirmed && options.find((o) => o.getTime() === confirmed.cutoffAt.getTime())) ??
      cutoffAt;

    const { data: rounds } = await supabase
      .from("rounds")
      .select("id, name, ordinal, pot_cents, jackpot_cents, pool:pools(sport, entry_fee_cents), events(starts_at)")
      .eq("settlement_period_id", period.id)
      .eq("status", "completed")
      .order("ordinal");

    const finishesBefore = (round: NonNullable<typeof rounds>[number]) =>
      round.events.length === 0 ||
      !round.pool ||
      finishedBeforeMeeting(
        roundFinishedAt(round.pool.sport, round.events.map((e) => new Date(e.starts_at))),
        meetingAt,
      );
    const included = (rounds ?? []).filter(finishesBefore);
    const moved = (rounds ?? []).filter((r) => !finishesBefore(r));

    const { data: results } = await supabase
      .from("round_results")
      .select("round_id, player_id, prize_cents, bonus_cents, player:players(display_name, nickname)")
      .in("round_id", included.map((r) => r.id));

    const names = new Map<string, string>();
    for (const r of results ?? []) if (r.player) names.set(r.player_id, playerName(r.player));

    const settledRounds = included.map((round) => {
      const rows = (results ?? []).filter((r) => r.round_id === round.id);
      return {
        round,
        entryFeeCents: round.pool?.entry_fee_cents ?? 0,
        participantIds: rows.map((r) => r.player_id),
        wonCents: new Map(rows.map((r) => [r.player_id, r.prize_cents + r.bonus_cents])),
      };
    });

    const lines = buildStatement(settledRounds).map((line) => ({
      ...line,
      name: names.get(line.profileId) ?? "?",
    }));
    const collectedCents = lines.reduce((acc, l) => acc + l.owesCents, 0);
    const paidOutCents = lines.reduce((acc, l) => acc + l.wonCents, 0);

    return {
      id: period.id,
      cutoffAt,
      meetingAt,
      meetingOptions: options,
      confirmed,
      rounds: settledRounds.map(({ round, participantIds, wonCents }) => {
        const prizesCents = [...wonCents.values()].reduce((a, b) => a + b, 0);
        return {
          id: round.id,
          name: round.name,
          participants: participantIds.length,
          potCents: round.pot_cents ?? 0,
          prizesCents,
          jackpotCents: round.jackpot_cents ?? 0,
        };
      }),
      movedRounds: moved.map((r) => ({ id: r.id, name: r.name })),
      lines,
      collectedCents,
      paidOutCents,
      keptCents: collectedCents - paidOutCents,
    };
  },
);

/** The latest meeting of the same month that another pool already closed. */
async function confirmedMeeting(poolId: string, cutoffAt: Date): Promise<ConfirmedMeeting | null> {
  const supabase = await createClient();
  const options = meetingOptions(cutoffAt);
  const { data } = await supabase
    .from("settlement_periods")
    .select("cutoff_at, pool:pools(name), settler:players(display_name, nickname)")
    .neq("pool_id", poolId)
    .not("settled_at", "is", null)
    .gte("cutoff_at", options[0].toISOString())
    .lte("cutoff_at", options[options.length - 1].toISOString())
    .order("settled_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data?.pool || meetingMonthCutoff(new Date(data.cutoff_at)).getTime() !== meetingMonthCutoff(cutoffAt).getTime())
    return null;
  return {
    cutoffAt: new Date(data.cutoff_at),
    poolName: data.pool.name,
    settledBy: data.settler ? playerName(data.settler) : "?",
  };
}
