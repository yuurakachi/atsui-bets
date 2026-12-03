import { describe, expect, it } from "vitest";
import { kickoffUpdate } from "./kickoffs";

// Provisional 14:00 kickoff (Mexico City) that ESPN later set to 21:00.
const stored = { startsAt: new Date("2026-12-05T20:00:00Z"), lockAt: new Date("2026-12-05T19:55:00Z") };
const real = new Date("2026-12-06T03:00:00Z");

describe("kickoffUpdate", () => {
  it("moves a match that hasn't locked to ESPN's kickoff, locking 5 minutes before", () => {
    expect(kickoffUpdate(stored, real, new Date("2026-12-04T00:00:00Z"))).toEqual({
      startsAt: real,
      lockAt: new Date("2026-12-06T02:55:00Z"),
    });
  });

  it("never moves a match that already locked: its picks were shown", () => {
    expect(kickoffUpdate(stored, real, new Date("2026-12-05T19:55:00Z"))).toBeNull();
  });

  it("leaves a match alone when ESPN has the same kickoff", () => {
    expect(kickoffUpdate(stored, new Date("2026-12-05T20:00:30Z"), new Date("2026-12-04T00:00:00Z"))).toBeNull();
  });
});
