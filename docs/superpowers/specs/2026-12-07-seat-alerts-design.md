# Seat alerts

## Why

At the start of term, students "lurk" on full sections, hoping a seat frees up during add/drop. Today they refresh Workday by hand. A seat alert emails them when a section they are watching goes from **Full to Open** or from **Full to Waitlist**, so they can go grab it in Workday.

Success means a student hears about an opening within a few minutes of UBC publishing it, for $0 to $15 extra a term.

## Goals

- From any **Full** section on the course page or in the schedule's course panel, a signed-in student can turn on an alert with one click. They can turn it off the same way.
- The student gets an email when that section goes Full to Open or Full to Waitlist.
- Checks happen every 5 minutes during the add/drop rush and hourly the rest of the time.

## Non-goals

- **Enrolling for the student.** We point them at Workday. We never touch it.
- **Watching Open or Waitlist sections.** For a waitlisted section, joining the Workday waitlist is the better move, and Workday already emails people offered a seat.
- **SMS or browser push.** Push may come later as an add-on.
- **A "My alerts" page in v1.** The toggle on each section shows its state, and every email has a stop link. Add the page once students ask for it.

## Anti-goals (a failure even if it "works")

- **Alerts use up the shared Resend quota and new students can't verify their accounts.** Verification, password reset and Canvas reminders all send through the same free Resend account, capped at 100 emails a day.
- **We get ourselves blocked by UBC.** Their robots.txt asks for `Crawl-delay: 10`.
- **A student gets two emails for one opening, or one email per section** when several of their sections open at once.

## Constraints and measured facts

These were measured on 2026-12-07 from the live UBC API.

- **UBC publishes every 5 minutes.** The import lands at xx:x1:30 and xx:x6:30, so polling more often gains nothing. The best time to poll is about a minute after each import.
- **Status is only a label.** UBC's API gives `Open`, `Waitlist` or `Closed` (Full) per section, with no seat counts. The site already shows `Closed` as "Full" ([SectionStatus.tsx](../../../src/components/schedule/SectionStatus.tsx)).
- **One request covers up to 50 sections.**
  - Use `filter[n][condition][path]=drupal_internal__nid` with operator `IN`, and `page[limit]=50`.
  - Responses are fresh on every request; there is no shared cache.
- **Crawl delay.** Leave at least 10 seconds between requests to UBC. One 5-minute run can therefore make about 25 requests, enough for roughly 1,250 watched sections.
- **We don't store UBC's section ID (the nid).** `Section` is keyed on (course, term, section code), so the nid has to be added; see "Data" below.
- **Resend free plan:** 100 emails a day and 3,000 a month, shared with the rest of the app. Anything past the cap is rejected, not queued.
- **Neon:** the database sleeps after 5 idle minutes. A 5-minute poll keeps it awake, costing about $0.64 a day at 0.25 CU, which is why the rush window exists.
- **Vercel Hobby:**
  - Its own cron only runs daily, so we can't use it here.
  - Functions run for up to 300 seconds.
  - The Firewall challenges non-browser clients, so the poll route needs a bypass rule like the one `/api/calendar/*` has.
- **Open question:** whether UBC statuses actually update live during add/drop.
  - Term 2 data had not changed since 2026-11-04 when measured.
  - A 48-hour live measurement was running when this was written.
  - If statuses only refresh occasionally, this feature can't deliver. Confirm before building.

## Approaches considered

1. **External timer calls a secret route on ubcflow.com (chosen).**
   - A free external scheduler such as cron-job.org calls `/api/seat-alerts/tick` every 5 minutes, at xx:x2:30 and xx:x7:30.
   - It runs on time, and it reuses the app's database and mail code.
   - It costs one Firewall bypass rule and one external account.
   - Its limit is about 1,250 watched sections per run, because of the 300-second function limit and the crawl delay.
2. **GitHub Actions on its own cron.**
   - This needs the least new setup, and the Canvas reminders already work this way.
   - Rejected: GitHub's scheduler often runs 5 to 30 minutes late and sometimes skips runs, which defeats the purpose.
3. **External timer starts a GitHub Actions run.**
   - Timing is precise, and it needs no Firewall change.
   - Rejected: each run spends 30 to 90 seconds starting up, and a GitHub token would have to be stored at a third party. That's more moving parts for no gain at our size.

The user picked approach 1 (2026-12-07).

## Design

### Data

- **`Section.ubcNid Int? @unique`.**
  - The section scraper fills it from `attributes.drupal_internal__nid`, which [parse-nodes.ts](../../../src/scrape/parse-nodes.ts) already receives.
  - Sections without a nid yet can't be watched. Run the section scrape once after deploying to backfill.
- **`SeatWatch`:**
  - Columns: `id`, `userId` (cascade on user delete), `sectionId` (cascade), `lastStatus String?`, `createdAt`.
  - `@@unique([userId, sectionId])`.
  - `lastStatus` is the status this watch last saw. Alerts fire on this watch's own transition, never on `Section.status`, because the weekly scrape can overwrite `Section.status` and hide a change.
  - A new watch starts with `lastStatus = null`. Its first tick records the live status as a baseline and sends **no** alert.
    - The status shown when the student clicked can be up to a day old. Starting at `Closed` would send a misleading "seat opened" email about an opening that happened days ago.
    - The cost is that an opening in the first 5 minutes after turning a watch on is missed. That is accepted (my call).
- **`SeatAlertSent`:**
  - Columns: `id`, `watchId` (cascade), `notice String`, `claimedAt`, `deliveredAt DateTime?`.
  - `@@unique([watchId, notice])`.
  - This follows the `ReminderSent` claim-then-send pattern. The notice is `"<new status>:<tick start ISO>"`, so a section that fills and reopens later earns a new claim.
    - The tick time is used, not UBC's `changed` field, because it is not yet confirmed that `changed` moves when the status changes (my call).
  - The table also serves as the email budget counter (see the tick, step 8).

### Watching

- Show a **"Notify me"** toggle only on sections whose status is Full (`Closed`). It appears on the course page section list ([CourseScheduleBox.tsx](../../../src/components/CourseScheduleBox.tsx)) and in the course panel ([CourseInfoContent.tsx](../../../src/components/schedule/course-info/CourseInfoContent.tsx)).
- When it's on, it reads "Notifying you ✓" and clicking it again stops the alert.
- A signed-out student who clicks it is asked to sign in, the same way the builder prompts.
- It's a server action that requires a session.
- **Limit: 10 active watches per student.** This bounds abuse and the polling load.
- If the section already shows Open or Waitlist, there's no toggle; the normal status shows instead.
- After an alert, the watch **stays on**. If the section fills and opens again, the student is alerted again. It ends when the student stops it, through the toggle or the email's stop link, or when its term is no longer upcoming (`isUpcomingTerm`).

### The tick route: `GET /api/seat-alerts/tick`

1. Reject unless `Authorization: Bearer ${CRON_SECRET}` matches.
2. **Cadence gate, before touching the database:**
   - Inside a rush window: do the work on every call.
   - Outside one: only on the call nearest the top of each hour (minute < 5); otherwise return 204.
   - The rush windows are a hardcoded constant: two weeks before each term starts through UBC's last day to add courses.
   - This is what keeps Neon asleep off-season.
3. Load the distinct watched sections that have a `ubcNid`. If there are none, return.
4. Fetch them from UBC in batches of 50 nids, waiting at least 10 seconds between requests, with the existing User-Agent.
   - Stop starting new batches once 240 seconds have passed, to stay inside Vercel's 300-second limit.
   - Order sections by the oldest check first, so leftovers go first next time.
5. Write each fetched status to `Section.status`.
   - This does **not** refresh the cached course page, and the tick must not call `revalidateTag`, because re-rendering every course page every 5 minutes costs money.
   - The course panel reads the database directly, so it shows the fresher status.
6. For each watch where `lastStatus = 'Closed'` and the new status is `Open` or `Waitlist`:
   - Claim a `SeatAlertSent` row.
   - Then update `lastStatus` on every watch to the new status. Watches with a null `lastStatus` only get their baseline set (see "Data").
7. **Send, one email per student per tick,** listing every one of their sections that opened. Each line has the course code, section, new status, a link to Workday, and a link to the course page.
8. **Budget, daily and monthly:**
   - Before sending, count the `SeatAlertSent` rows already delivered.
   - Stop emailing at **70 since midnight Vancouver time**, or at **1,500 since the start of the calendar month**. The other half of Resend's 3,000/month and at least 30 of its 100/day stay free for verification, resets and Canvas reminders.
   - It counts alert **rows**, not emails, so a digest listing 3 sections uses 3. That's deliberately on the safe side, and it needs no new counter (my call).
   - The app's other emails are not counted. Their volume is small, and the reserve covers it.
   - Claims over budget stay undelivered and show on the site instead (below). They are not retried by email later, because a stale "seat open" email does more harm than good.
9. A failed send leaves `deliveredAt` null. Retry on the next tick, but only within 15 minutes of the claim.

### Not over-alerting (user requirement, 2026-12-07)

The user asked explicitly that students never feel spammed. These limits apply on top of the Resend budget:

- **One email per student per tick.** Every section that opened goes in that one email.
- **No cooldown on reopenings** (user decision, 2026-12-07). If a section fills and reopens, even within minutes, that is a real opening and the student wants to know. Each real Full-to-not-Full transition alerts.
- **Per-student daily cap: 5 alert emails** since midnight Vancouver time. After that, alerts for the day show on the site only.
- **No false alerts. This is the hard requirement.** An alert needs `lastStatus = 'Closed'` and then a status of exactly `Open` or `Waitlist` in a successful UBC response for that section's nid.
  - These never alert: a new watch's baseline, a null or unrecognised status, a section missing from the response (cancelled or hidden), a failed or partial fetch, and a status taken from anywhere but the live response (never the weekly scrape or the cached page).
- **Watches end on their own** when the term is no longer upcoming, so no one is emailed about a term they've finished.
- **Every email says why it was sent** and has a one-click stop link per section.

Tests must cover:

- The daily cap.
- Each false-alert case above, each of which must send nothing.
- A section flipping Full, Open, Full, Open across four ticks, which must send exactly two alerts.

### What each viewer sees, on a cached page

- The course page is cached for up to 24 hours ([page.tsx](../../../src/app/course/%5Bcode%5D/page.tsx), `revalidate = 86400`). So the student's own watches load in the browser after the page arrives, the same way the page already loads per-viewer data through `ViewerProvider`.
- Each watch comes back with the `lastStatus` the last tick recorded. That drives the toggle state and the notice below, so both are at most about 5 minutes old during the rush even though the cached page is not.
- The toggle itself shows on sections that are Full according to the cached status. If that's stale and the section is actually open, the null baseline means no false alert results.

### On-site fallback

- A watched section whose `lastStatus` is Open or Waitlist, and whose latest claim is undelivered or over budget, shows **"Opened, check Workday"** next to its toggle.
- This needs no extra table, because it reads the watch and its latest claim.

### Email

- Subject: **"A seat opened in CPSC 110 101"**. With several sections: **"Seats opened in 2 of your sections"**.
- Built with the existing [email-layout.ts](../../../src/lib/email-layout.ts) and sent through `sendMail` ([mail.ts](../../../src/lib/mail.ts)).
- Includes a **stop link** per section: a one-click token, using the existing `createToken` with a new purpose, `'unwatch'`.
- Wording: say plainly that UBC's data can lag Workday by a few minutes, and that the seat may be gone by the time they look.

### Ops setup (manual, outside the code)

- Set `CRON_SECRET` in Vercel.
- Add a Firewall bypass rule for `/api/seat-alerts/tick`, mirroring the calendar rule.
- Create a cron-job.org job: every 5 minutes at :02:30 past each import, with the bearer header.

## Cost

| Item | Cost |
|---|---|
| UBC API | free; 1 request per 50 watched sections per tick |
| cron-job.org | free |
| Vercel invocations | about 288 a day, within Hobby |
| Neon | about $0.64 a day during rush windows only; roughly $10 to $15 a term, partly already spent by daytime traffic |
| Resend | $0; budgeted at 70 alerts a day on the free plan. Upgrade to Pro ($20/month) for rush weeks if the budget is regularly hit |

## Go/no-go before building

The live 48-hour measurement must show UBC statuses changing between imports. If Term 2 stays frozen, the plan is to re-measure once add/drop activity starts in late December, before building anything. This is decided outside the plan.

## Left to the builder

- **The exact rush window dates.** Take them from UBC's academic calendar: Winter T1 and T2 add deadlines, and Summer S1 and S2.
- **Toggle copy and styling,** matching the pill buttons in `CourseInfoContent`.
- **Tests:**
  - The transition rule.
  - The budget cut-off.
  - The cadence gate.
  - Grouping one email per student.
- **How the rows are claimed.** Mirror `ReminderSent` in [notify.ts](../../../src/canvas/jobs/notify.ts).

## Flagged, separate from this feature

- **The weekly section scrape breaks UBC's crawl delay.** [http.ts](../../../src/scrape/http.ts) runs at 1 request a second against the requested 10. Fixing it makes the scrape about 10 times slower, so it needs a longer workflow timeout.
- **The local Vitest suite fails** in every file with "Cannot read properties of undefined (reading 'config')". This predates this work.
