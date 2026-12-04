# Atsui bets — Game rules

This document is the source of truth for scoring, deadlines and money. The code in
`src/domain` implements exactly these rules; if they ever disagree, this document wins
and the code is a bug.

Terminology:

- **Pool** (*quiniela*): one sport for one season, e.g. "Liga MX Apertura 2026".
- **Round** (*jornada*): the unit that is scored and paid. A Liga MX matchday, an NFL
  week, an F1 Grand Prix, or an F1 Sprint.
- **Event**: a single match or race inside a round.
- **Pick**: a participant's prediction for one event.

## 1. Enrollment

- Participants enroll in a pool **before the season starts** and stay enrolled for the
  whole season. Nobody joins mid-season; they wait for the next one.
- Every enrolled participant **pays every round**, whether or not they submit picks.
- Missing picks score 0 points, but the participant still counts in the standings
  (including for the second-to-last prize). In F1, a participant who forgets repeats
  their previous lineup instead (§3).
- Different pools can have different participants. A person may play one, two or all
  three sports.

## 2. Picks and scoring

| | Liga MX | NFL | F1 (GP and Sprint) |
|---|---|---|---|
| Pick | Home / Draw / Away per match | Winner per game | Driver for each of P1–P10 |
| Points | 1 per correct result | 1 per correct winner | 1 per driver in the exact position |
| Max per round | number of matches | number of games | 10 |

Details:

- **Liga MX**: the regular season pool covers the 17 matchdays only; the playoffs
  (*liguilla*) are a separate pool (§8).
  A postponed match does not count in its original matchday (nobody scores it there).
  When it is rescheduled it joins the matchday of the week it is played, as one more
  match: everyone picks it again and it scores like any other, and it locks 5 minutes
  before its own kickoff.
  Each matchday opens by itself at 00:00 of the day after the last match of the
  previous one, with the next nine matches where every team plays once, plus any
  postponed match whose new date falls before that matchday ends (midweek included).
  If the matches don't add up, an admin loads it by hand. The first matchday of a
  season is always loaded by hand; there are 17.
- **NFL**: regular season only (weeks 1–18); the playoffs are not played. An NFL game
  that ends in a tie awards no points. No tiebreakers.
  Each week opens by itself at 00:00 of the day after the last game of the previous one
  (usually Tuesday), with every game ESPN lists for that week. Week 1 is loaded by hand,
  and so is any week that doesn't open by itself.
- **F1**: a driver can be picked only once per round. Results follow the official
  classification; if it changes afterwards (e.g. a disqualification) an admin re-scores
  the round, as long as the round's money hasn't been settled yet (§6). Once settled,
  the result stands. A Sprint weekend produces **two rounds** (Sprint and GP), each paid
  and scored independently. A cancelled race is not a round: an admin removes it, and
  nobody picks or pays it.

## 3. Pick deadlines

All times are **America/Mexico_City**.

| Pool | Lock |
|---|---|
| Liga MX | Each match locks individually 5 minutes before kickoff (since J17 of the 2026 Apertura; before that, the whole round locked at 23:59 the day before its first match) |
| NFL | Each game locks individually 5 minutes before kickoff |
| F1, Sprint weekend | Sprint and GP picks both lock **5 minutes before Sprint Qualifying** |
| F1, regular weekend | GP picks lock **5 minutes before the third practice** |

Liga MX and NFL kickoffs follow ESPN: when ESPN changes the kickoff of a match that hasn't
locked yet (for instance a provisional time when the round was loaded), the match and its
lock move with it. A match that already locked never moves, because everyone's picks for
it are already shown.

While the F1 calendar doesn't have that session's time yet, the lock is Friday 15:00 of
the race weekend (Thursday 15:00 on Sprint weekends), and moves once the time is known.
An F1 pool's admins can close a round's picks earlier, for instance once they have
everyone's; on a Sprint weekend that closes the Sprint and the GP together.

**F1 only — forgotten picks.** A participant who has made **no picks at all** for a
round when it locks gets the same P1–P10 as in their most recent earlier round with
picks (a Sprint counts, so on a Sprint weekend the GP repeats that weekend's Sprint).
It never replaces picks made on time, even incomplete ones; a participant with no
earlier picks stays without picks. The repeated lineup is marked as such for everyone
to see, and an admin can still replace it by entering the participant's picks.

Other participants' picks are hidden until the pick is locked.

## 4. Money per round

The same rules apply to Liga MX, NFL and F1.

- Every enrolled participant contributes **$100 MXN** per round.
- `pot = participants × 100`
- **75 %** of the pot is the **weekly prize**, paid to the round's winner.
- **25 %** goes to the pool's season **jackpot** (*acumulado*).

### Weekly prize

Only first place wins. If several participants tie for the most points, they **split
the weekly prize equally**.

### Perfect round

A participant who gets **every pick of a round right** wins **$1,000 MXN from the
jackpot**, on top of the weekly prize.

- Liga MX: every match of the matchday that counts (postponed matches are excluded;
  a rescheduled match counts in the matchday it joins).
- NFL: every game of the week that has a winner (ties and cancelled games are excluded).
- F1: all ten positions exact.
- If several people have a perfect round, each one gets $1,000. If the jackpot holds
  less than what is owed, whatever is left is split equally among them.

### Rounding

Amounts are computed in cents. When a split is not exact, each share is rounded down
to the cent and the leftover cents go to the jackpot.

## 5. Season jackpot

`jackpot = 25 % of every round's pot − perfect-round bonuses paid`

At the end of the season the jackpot is paid out using the **season standings** (sum of
points over all rounds):

| Prize | Position | Share of the jackpot |
|---|---|---|
| Winner | 1st | 70 % |
| Lucky seven | 7th | 20 % |
| Bobby | second-to-last (N − 1) | 10 % |

### Ties

Participants tied on points occupy a *range* of positions. If that range contains a
prize position, the tied participants **split that prize equally**. If the range
contains several prize positions, they split the sum of those prizes.

Examples with 15 participants:

- Two people tied for the most points occupy positions 1–2 → they split the 70 %.
- Three people tied at positions 6–8 → the range contains 7 → they split the 20 %.
- Positions 13–15 tied → the range contains 14 (N − 1) → they split the 10 %.

A season ends after its last matchday: the standings are final, the pool is marked as
finished and its jackpot is paid at the next meeting to the 1st, 7th and second-to-last
as above.

## 6. Monthly settlement

Money does not change hands per round. The family meets once a month, on the weekend
of the first week of the month, and settles everything since the previous meeting.

**Each pool is settled on its own**, by that pool's sub-admin: every enrolled
participant pays $100 for each round of the period, the weekly prizes of those rounds
are paid out, and the rest is kept for the pool's jackpot.

- Each pool has its own settlement periods. Each period has a **cutoff**: Saturday 00:00 of the meeting weekend
  (default: the first Saturday of the month; admins can change it).
- A round belongs to a period only if it has **completely finished before the cutoff**
  (before Saturday). Otherwise it moves to the next period. It also moves to the next
  one when its period was already settled, for instance when the family met early. For example, a Liga MX
  matchday that ends on Sunday of the meeting weekend is settled the following month.
- A round's finish time is the estimated end of its last event: kickoff + 2 h for
  Liga MX, kickoff + 3.5 h for NFL, start + 2 h for F1. Admins can move a round to
  another period by hand if needed.
- For each person in the pool the settlement shows:
  - **Owes**: $100 × rounds in the period
  - **Won**: weekly prizes and perfect-round bonuses won in the period
  - **Net**: won − owes (positive = collects, negative = pays)
- The pool's sub-admin (or the admin) marks the period as settled; the action is
  recorded in the audit log. When closing it they confirm the **meeting date**: any
  Saturday after last month's default meeting, up to this month's. If the family met
  early, the cutoff becomes 00:00 of that Saturday and the period's rounds that finished
  after it move to the next period. The meeting is the same for the whole family, so
  once one pool has closed the month with a date, the other pools are offered that date.
- A month whose meeting was held early is skipped: a round that finishes between the
  early meeting and the month's default cutoff goes to the next month's meeting.
- A settled round is final: its result can no longer be corrected or re-scored.

## 7. Roles

| Role | Can |
|---|---|
| Admin | Everything, including naming and removing sub-admins |
| Sub-admin | Manage **their assigned pool**: enrollments, results, entering picks on behalf of a participant, and closing its monthly settlement |
| Participant | Submit their own picks, view standings and money |
| Delegate | Submit the picks of a participant who let them (a couple, for instance), in that pool and only before the lock. The admin or the pool's sub-admin sets it up |

Every admin action (pick entered on someone's behalf, result corrected, payment
recorded, period settled) is written to the audit log with who and when. So is every
pick a delegate enters.

## 8. Liguilla (Liga MX playoffs)

The liguilla is its own pool, separate from the regular season.

- **Sign-up**: any registered player can join from the app ("Me apunto") until the
  first match of the liguilla locks. After that nobody joins.
- **Money**: a one-time buy-in of **$300 MXN** per player; there is no fee per round,
  no weekly prize and no perfect-round bonus. The whole pot (buy-ins × players) is paid
  at the end with the season-jackpot split (§5): 1st 70 %, 7th 20 %, second-to-last 10 %,
  ties split as usual.
- **Rounds**: each phase (quarterfinals, semifinals, final) is a round with both legs,
  loaded by the pool's admins; they don't open automatically.
- **Picks**: Home / Draw / Away per match, 1 point each, locking 5 minutes before
  kickoff. A match goes to whoever wins it, including extra time and penalties; it is a
  draw only if it ends level with no winner.
