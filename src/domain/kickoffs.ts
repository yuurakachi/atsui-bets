/**
 * Keeping kickoff times in step with ESPN, which sometimes lists provisional times when a
 * round is loaded. See docs/RULES.md §3.
 */
import { matchLock } from "./deadlines";

/** ESPN kickoffs within a minute of the stored one count as the same. */
const SAME_KICKOFF_MS = 60_000;

/**
 * The new kickoff and lock of a Liga MX or NFL match whose kickoff ESPN changed, or null
 * to leave it. A match that already locked never moves: everyone's picks were shown.
 */
export function kickoffUpdate(
  stored: { startsAt: Date; lockAt: Date },
  espnKickoff: Date,
  now: Date,
): { startsAt: Date; lockAt: Date } | null {
  if (stored.lockAt.getTime() <= now.getTime()) return null;
  if (Math.abs(espnKickoff.getTime() - stored.startsAt.getTime()) < SAME_KICKOFF_MS) return null;
  return { startsAt: espnKickoff, lockAt: matchLock(espnKickoff) };
}
