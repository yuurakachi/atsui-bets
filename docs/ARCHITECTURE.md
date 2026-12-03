# Atsui bets — Architecture

## Stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js (App Router) + TypeScript, installable as a PWA | One codebase for UI and server actions; feels like a native app on phones |
| Styling | Tailwind CSS | Fast mobile-first UI |
| Database & auth | Supabase (Postgres + Auth + Row Level Security) | Relational data, magic-link / Google login, permissions enforced in the DB |
| Hosting | Vercel | Zero-config Next.js deploys |
| Scheduled jobs | Supabase `pg_cron` calling a Vercel route | Save Liga MX and NFL results once a round is over, open the next round |
| Notifications | Web Push (`web-push`, VAPID keys) and a service worker | Phone notifications without an app store; iPhones need the app on the home screen |
| Tests | Vitest | The scoring and money rules are pure functions with full test coverage |

Everything fits in the free tiers for a group of ~15 people.

## Data sources

| Sport | Source | Used for |
|---|---|---|
| NFL | ESPN public scoreboard API (`football/nfl`) | Schedule, kickoff times, winners |
| Liga MX | ESPN public scoreboard API (`soccer/mex.1`) | Matchdays, kickoff times, results |
| F1 | Jolpica (Ergast successor) | Calendar, sprint weekends, classified results |

Jolpica is called from the server; if the server can't reach it, the admin screen
fetches it from the admin's browser and hands the data to the server. The whole F1
calendar (Sprints included) is loaded at once from the admin screen; only races still
open for picks become new rounds, and past ones come from the season import.

API-Football was the first choice for Liga MX, but its free plan doesn't cover the
current season. ESPN's endpoint is unofficial and has blocked some server-side
requests, so the admin screens can also fetch it from the admin's browser, and results
can always be entered by hand.

An NFL week is asked to ESPN by week number rather than by dates, which covers
Thursday, Saturday and holiday games and skips teams on a bye. A week can be loaded
after its first game has locked: the games still open take picks as usual, and the
locked ones are entered by the pool's admins on behalf of the players.

**Automatic results.** Every 30 minutes a `pg_cron` job in Supabase calls
`/api/cron/results` with `CRON_SECRET` (kept in Supabase Vault as `cron_secret`), through
`pg_net`; `.github/workflows/results.yml` calls it by hand, with an optional dry run. The route looks for Liga MX and NFL rounds whose
last match should be over (kickoff plus the match duration) and that still miss a
result, asks ESPN for the days with matches, saves the results with the secret key and
scores the rounds that are complete. Most runs find nothing to do. A postponed match
that ESPN doesn't mark keeps its round waiting until an admin marks it as not counting.
Every 3 hours the same run also moves matches that haven't locked to ESPN's current
kickoff (`src/lib/auto-kickoffs.ts`), since ESPN may list provisional times when a round
is loaded. If ESPN doesn't answer, admins enter each result by hand in Administrar.
The same run opens the next Liga MX matchday from 00:00 of the day after the last match
of the current one (`src/lib/auto-rounds.ts`). ESPN doesn't label matches with their
matchday, so it relies on the tournament's shape: the next nine matches in which each
of the 18 teams plays once. Postponed matches with a new date before that matchday
ends join it. When the matches don't add up it creates nothing and the admin screen
says so, for the admin to load it by hand. NFL weeks open the same way and at the same
time, asking ESPN for the next week by number, so there's nothing to guess.
Supabase runs it because Vercel's free plan only allows daily cron jobs, and GitHub's
schedule is best effort: it didn't run at all.

Admins can always enter or correct results by hand; automatic imports are a
convenience, never the only path.

## Notifications

Phone notifications (Web Push) for the three pools. The WhatsApp announcement stays
manual; notifications don't replace it.

| Notice | Who | When |
|---|---|---|
| Picks are open | Everyone enrolled in the pool | Once the round shows up on the home screen (the same rule, `shownRounds`); between 22:00 and 9:00 it waits until 9:00. A Sprint weekend's two rounds go in one notice |
| Picks lock in 10 minutes | Only whoever is missing a pick of what locks, and their delegate (`pick_delegates`) | 10 minutes before each lock time; everything locking at the same time goes in one notice. In F1 a missing position counts |
| Round winner | Everyone enrolled in the pool | Once the round is scored, automatically or by hand: winners (ties included), points, prize and perfect-round bonuses. A re-score doesn't send it again |
| Season winners | Everyone enrolled in the pool | Once the pool is marked finished (a season or a liguilla): who takes the 1st, Lucky 7 and Bobby prizes and how much, ties split. Same split as the pool screen (`seasonJackpot`). Sent by the results job, so up to 30 minutes later |

Pools that aren't active yet send nothing (a finished one still announces its last round and its season winners), and neither does the NFL for now: the family plays the 2026 season on Yahoo (`MUTED_SPORTS`). Their notices are still marked as handled, so turning them on doesn't send old ones. The rules live in `src/domain/notifications.ts`,
the texts in `src/lib/notifications.ts`, and `src/lib/notify.ts` sends whatever is due by
reading the database, so it doesn't matter which path created or scored a round.

- A player turns notifications on per phone from the home screen. The phone's push
  address and keys go to `push_subscriptions` (each player sees and deletes only their
  own; `save_push_subscription` moves a shared phone to whoever turned them on last).
  Addresses the push service reports as gone (404/410) are deleted.
- `push_sent` keeps one key per notice (`opened:<round>`, `winner:<round>`,
  `closing:<lock time>`, `season:<pool>`). The job inserts the key before sending and only sends if the
  insert went through, so nothing goes out twice even if two runs overlap; a send that
  fails isn't retried. Rounds scored and seasons finished before their notice existed were marked as sent.
- A `pg_cron` job (`push-notifications`) runs every minute, but only calls
  `/api/cron/notify` when something locks within 10 minutes or a round was scored and
  that hasn't been handled yet. "Picks are open" is checked by the results job every 30
  minutes.
- `public/sw.js` shows the notification and opens the round when it's tapped. The VAPID
  keys live in Vercel (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
  `VAPID_SUBJECT`); without them nothing is sent.

## Data model

The schema lives in [`supabase/migrations`](../supabase/migrations).

```
players             id, display_name, nickname, email, user_id → auth.users, is_admin
pools               id, sport (liga_mx | nfl | f1), season, status, entry_fee_cents,
                    jackpot_opening_cents, buy_in_cents, self_signup, playoffs
                                                             -- liguilla: one buy-in, sign-up, phases by hand
pool_admins         pool_id, player_id                       -- sub-admins per pool
pick_delegates      pool_id, player_id, delegate_id          -- who may enter whose picks
enrollments         pool_id, player_id                       -- season-long membership
settlement_periods  id, pool_id, cutoff_at, settled_at, settled_by   -- one set per pool
rounds              id, pool_id, name, kind (matchday | week | gp | sprint), ordinal,
                    status, settlement_period_id, pot_cents, jackpot_cents
events              id, round_id, external_id, name, home_team, away_team,
                    starts_at, lock_at, result (home | draw | away | void)
f1_drivers          id, season, code, name, team, active
f1_classification   event_id, position, driver_id
match_picks         event_id, player_id, selection, entered_by, updated_at
f1_picks            event_id, player_id, position (1–10), driver_id, entered_by, updated_at,
                    copied_from_event_id                     -- set when the lineup was repeated
round_results       round_id, player_id, points, position, prize_cents
audit_log           id, actor_id, action, entity, entity_id, payload, created_at
push_subscriptions  id, player_id, endpoint, p256dh, auth      -- one per phone with notifications on
push_sent           key                                      -- notices already sent
```

Notes:

- **Players exist before they log in.** Admins create players with an email; when that
  person signs in for the first time, their account is linked automatically. This is
  what lets admins import past standings and enter picks for people who never use the
  app. `user_id` always follows `email` and can't be set by hand.
- **Every event has its own `lock_at`**, computed by `src/domain/deadlines.ts`. For
  Liga MX and NFL each match has its own; an F1 round shares one. This keeps
  the pick permissions identical for every sport.
- `entered_by` differs from `player_id` when an admin or the player's delegate enters a
  pick on their behalf; those picks are audited.
- `round_results` and the round's pot/jackpot are derived from picks and results, but
  stored so history is fast to read and past seasons can be imported without picks.
- Imported rounds from before the app existed have results but no events or picks.
- **F1 rounds**: each race weekend is one `gp` round, plus a `sprint` round on Sprint
  weekends. The ordinal is `2 × race round` for the GP and one less for the Sprint, so
  rounds sort by date with the Sprint first. Each round has one event (the race) whose
  `external_id` is `f1:<season>:<race round>:<gp|sprint>`, used to fetch its result.
  `f1_drivers.active` hides drivers who aren't racing any more from the pick screen.
- F1 loads the whole season, but a race's picks only show up as pending (home screen and
  WhatsApp reminders) from Monday 00:00 of its race week; earlier, they're under
  "Próximas carreras" in the pool.
- **F1 calendar changes**: loading the calendar again pairs each race with its round by
  name, so rounds keep their own race (and follow its new number) when Jolpica drops a
  cancelled race and renumbers the rest. It never removes a round: an admin marks a
  cancelled race's round as `cancelled`, which keeps its picks, takes it out of picks,
  reminders and money, and stops the calendar from creating it again.
- **Forgotten F1 picks**: `fill_missing_f1_picks` gives every enrolled player without
  picks in a locked round the lineup of their previous round. A `pg_cron` job runs it
  every 5 minutes, and scoring runs it too, so it never depends on the job. The copies
  carry `copied_from_event_id` and are written to the audit log. `f1_picks` therefore
  references `events` twice: a query that embeds one in the other must name the
  relationship (`events!f1_picks_event_id_fkey`), or PostgREST rejects it as ambiguous.
- F1 picks and classifications are written through `save_f1_picks` and
  `save_f1_classification`, which replace the whole ordered list in one transaction
  (so a driver can move between positions) and run as the caller, under row level
  security.

## Permissions (Row Level Security)

Enforced in Postgres, so they hold no matter which client talks to the database.

- Anonymous visitors and signed-in users who are not a registered player see nothing.
- Players read their own picks at any time and others' picks only after the lock.
- Players join a pool themselves only through `join_pool()`: pools with `self_signup`,
  before their first match locks. Otherwise enrollments are written by pool admins.
- Players write only their own picks, only in pools they're enrolled in, and only
  before the lock.
- A delegate (`pick_delegates`) reads and writes one player's picks in one pool, under
  that player's rules: only before the lock. Pool admins name delegates.
- Sub-admins write enrollments, rounds, events, results and on-behalf picks only for
  the pools they manage, and can add players.
- Sub-admins also create and close their pool's settlement periods.
- Only the admin manages pools, sub-admins and admin rights.
- A pool with status `upcoming` is visible to the admin only, so it can be set up and
  tried out before the family sees it; it shows up for everyone once it's `active`.
- The audit log is written by triggers only; admins and sub-admins can read it.
- Server jobs (results import, scoring) use the secret key and bypass RLS.

## Code layout

```
src/
  app/            Next.js routes (UI in Spanish)
  domain/         Pure rules: scoring, standings, prizes, deadlines, settlement
  lib/            Supabase clients, data-source adapters
supabase/
  migrations/     SQL schema and RLS policies
docs/             Rules and architecture
```

## Scripts

Run from a machine with the Supabase CLI linked; they write SQL to review before running it
with `npx supabase db query --linked -f <file>`. Real family data lives in `data/private/`
(git-ignored).

| Script | Imports |
|---|---|
| `scripts/import-standings.ts` | A Liga MX / NFL season played before the app (points per round), optionally with its sub-admin and the settlement period of the unpaid rounds |
| `scripts/import-round.ts` | One Liga MX / NFL round played outside the app, with picks |
| `scripts/import-f1-season.ts` | The F1 season before the app: pool, players, sub-admin, every raced round (Sprints included) with dates, prizes, perfect-round bonuses and settlement periods, checked against the family's jackpot |
| `scripts/import-f1-picks.ts` | P1–P10 picks of one F1 round collected outside the app, to score it in the app afterwards |

## Screens

1. **Home** — pending picks and their deadlines, and the switch for phone notifications.
2. **Make picks** — one card per match; F1 is an ordered P1–P10 picker.
3. **Round** — everyone's picks (after lock), live results, standings and prize leaders.
   An NFL week is too wide for a phone, so its picks table scrolls sideways between
   the player's name and their points, which stay in place; it opens on the first
   game still to be decided.
   In Liga MX and NFL, once a match has locked, the player's picks and everyone's are
   two tabs; the page opens on "Mis pics" while the player still has an open match
   without a pick, and on everyone's picks otherwise. F1 needs no tabs: its picks all
   lock at once, and after that only everyone's are shown.
4. **Season** — season standings and current jackpot.
5. **Settlement** (per pool) — monthly settlement: owes / won / net per person.
6. **Admin** — enrollments, payments, on-behalf picks, results, data import, audit log,
   and a ready-to-send WhatsApp reminder naming who still has open picks (never what
   anyone picked).
7. **Statistics** (`/estadisticas`) — a player's season across every pool they play: total
   net with a line per monthly meeting, what the next meeting holds, and per pool the
   standing, the distance to the jackpot positions, points and net round by round, and
   pick accuracy. Everyone can open anyone's: a selector on the screen switches player
   (staying in the same pool on a pool's detail), and the names in the season standings
   link there. It is read-only and built on the standings and settlement numbers
   (`src/domain/stats.ts`, `src/lib/stats.ts`), read with the viewer's session. Pick
   accuracy only covers rounds that have picks stored, and the screen says which; charts
   are plain SVG.

## Delivery plan

1. Foundation: project setup, schema, auth, roles, audit log, domain rules with tests.
2. Liga MX end to end, including import of the current season's standings.
3. F1, including sprint weekends.
4. Money: payments, monthly settlement, jackpots.
5. NFL (replacing Yahoo Fantasy).
6. Polish: push notifications, stats.
