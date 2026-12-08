# Seat Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in student watch a Full section and get an email when it goes to Open or Waitlist.

**Architecture:**
- An external timer calls a secret route every 5 minutes.
- The route fetches only the watched sections from UBC's JSON:API, 50 at a time, waiting 10 seconds between requests.
- A pure decision module turns the old and new statuses into alerts, within strict caps.
- Alerts are claimed in a table before sending, the same way `ReminderSent` works, then emailed as one digest per student.

**Tech Stack:** Next.js 16 App Router (route handler, server actions), Prisma 7 + Postgres, Resend via `sendMail`, Vitest.

**Spec:** [docs/superpowers/specs/2026-12-07-seat-alerts-design.md](../specs/2026-12-07-seat-alerts-design.md)

## Global Constraints

- **Gate:** do not start Task 1 until the live measurement has seen UBC statuses change between imports. The spec's "Go/no-go before building" section covers this.
- **No pushing** to `main` without the user's explicit permission. Commit locally only. No `Co-Authored-By` trailers.
- **No em dashes anywhere:** copy, comments, commits.
- **Text sizes in rem.** Stage files explicitly; never `git add -A`, because another session may be editing this tree.
- **Next.js 16 differs from your training data.** Read `node_modules/next/dist/docs/` before writing the route handler (`maxDuration`, the `GET` signature) or server actions.
- **UBC requests:**
  - Wait at least **10 seconds** between requests.
  - Use the `USER_AGENT` from `src/scrape/http.ts` and `page[limit]=50`.
  - Stop starting new batches after **240 seconds**.
- **Caps:**
  - At most **5** alert emails per student per Vancouver day.
  - At most **70** delivered alert rows across the site per Vancouver day, and **1,500** per Vancouver calendar month.
  - At most **10** active watches per student.
  - Failed sends retry only within **15 minutes** of the claim.
- **No cooldown:** every real Full-to-Open or Full-to-Waitlist transition alerts.
- **No false alerts:** an alert requires `lastStatus === 'Closed'` and a fresh status of exactly `'Open'` or `'Waitlist'` from a successful UBC response for that nid.
- **Statuses** are UBC's raw `'Open' | 'Waitlist' | 'Closed'`. The UI shows `Closed` as "Full".

## Review Focus

1. **UBC returns an unrecognised label** (for example `"Blocked"`) or a null status. The student expects no alert, and `lastStatus` stays unchanged. Tested in Task 2.
2. **A UBC batch fails** (a 429, a 500 or a timeout) partway through a run. Expected: sections in the failed batch are untouched and send no alert, and other batches still apply. Tested in Tasks 3 and 4.
3. **Two ticks overlap** because the scheduler retried while a slow run was still going. Expected: exactly one email per transition. Tested in Task 4.
4. **Resend is down for one tick.** Expected: the email retries on the next tick if that's within 15 minutes, and never after, because a stale "seat open" email misleads. Tested in Task 4.
5. **A watched section loses its `ubcNid`, or vanishes from UBC's response** (cancelled or hidden). Expected: it is skipped silently and never alerts. Tested in Tasks 2 and 4.

---

### Task 0: Get the Vitest suite running again

All 87 test files currently fail with "Cannot read properties of undefined (reading 'config')", even on a clean tree. Every later task depends on running tests.

- [ ] **Step 1:** Use superpowers:systematic-debugging. Run `npx vitest run tests/format.test.ts`. That test has no database, so it isolates the config failure.
- [ ] **Step 2:** Fix the root cause. It's likely `vitest.config.*` or a version mismatch between `vitest ^4.1.11` and its plugins.
- [ ] **Step 3:** Run `npm test` with the local Docker database (`ubcflow-pg`) up. Expected: the suite runs. Write down any failures that existed before this work, so later tasks aren't blamed for them.
- [ ] **Step 4:** Commit with the message `fix: the test suite runs again`.

### Task 1: Schema, and storing UBC's section ID

**Files:**
- Modify: `prisma/schema.prisma`
- Create: a migration in `prisma/migrations/`
- Modify: `src/scrape/parse-nodes.ts` (`RawSection`, `parseSectionNode`) and `src/scrape/jobs/sections.ts` (`upsertSections`)
- Test: `tests/parse-nodes.test.ts`, `tests/upsert-sections.test.ts`

**Interfaces:**

Produces these models:
```prisma
// on Section
ubcNid          Int?      @unique
statusCheckedAt DateTime?
seatWatches     SeatWatch[]

model SeatWatch {
  id         String   @id @default(cuid())
  userId     String
  user       User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  sectionId  String
  section    Section  @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  /// Status this watch last saw from a live tick; null until its first tick (baseline, never alerts).
  lastStatus String?
  createdAt  DateTime @default(now())
  alerts     SeatAlertSent[]
  @@unique([userId, sectionId])
  @@index([sectionId])
}

model SeatAlertSent {
  id          String    @id @default(cuid())
  watchId     String
  watch       SeatWatch @relation(fields: [watchId], references: [id], onDelete: Cascade)
  userId      String
  /// "<status>:<tickAt ISO>"
  notice      String
  tickAt      DateTime
  claimedAt   DateTime  @default(now())
  deliveredAt DateTime?
  /// Over a cap: shown on the site, never emailed.
  suppressed  Boolean   @default(false)
  @@unique([watchId, notice])
  @@index([deliveredAt])
  @@index([userId, tickAt])
}
```

Also produces `RawSection.ubcNid: number | null`, read from `attributes.drupal_internal__nid`.

- [ ] **Step 1: Write the failing tests.**
  - In `parse-nodes.test.ts`: a fixture node with `attributes.drupal_internal__nid: 123456` parses to `ubcNid === 123456`. A node without it parses to `ubcNid === null`.
  - In `upsert-sections.test.ts`: after `upsertSections`, `db.section.findFirst(...).ubcNid === 123456`.
- [ ] **Step 2:** Run `npx vitest run tests/parse-nodes.test.ts tests/upsert-sections.test.ts`. Expected: FAIL.
- [ ] **Step 3:**
  - Add the schema above, with back-relations on `User` and `Section`.
  - Run `npx prisma migrate dev --name seat_alerts`.
  - Write `ubcNid` in both the `create` and `update` branches of the section upsert.
- [ ] **Step 4:** Run the same command again. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat: sections remember UBC's own id, and seat watch tables`.

### Task 2: The decision core (pure)

**Files:**
- Create: `src/seat-alerts/decide.ts`, `src/seat-alerts/window.ts`
- Modify: `src/canvas/tz.ts`, adding two helpers beside `vancouverDayKey`
- Test: `tests/seat-alerts-decide.test.ts`

**Interfaces:**

Produces in `decide.ts`:
```ts
export type WatchRow = { watchId: string; userId: string; sectionId: string; nid: number; lastStatus: string | null };
export type Alert = { watchId: string; userId: string; sectionId: string; status: 'Open' | 'Waitlist' };
export function decideTransitions(
  watches: WatchRow[],
  fresh: ReadonlyMap<number, string | null>,   // nid -> status, only nids in a successful response
): { statusUpdates: { watchId: string; status: 'Open' | 'Waitlist' | 'Closed' }[]; alerts: Alert[] };
export function applyCaps(
  alerts: Alert[],
  emailsTodayByUser: ReadonlyMap<string, number>,
  rowsLeft: number,                             // min(70 - deliveredToday, 1500 - deliveredThisMonth)
): { email: Alert[]; siteOnly: Alert[] };
```

Produces in `window.ts`:
```ts
export const RUSH_WINDOWS: { from: string; to: string }[]; // Vancouver dates "YYYY-MM-DD", inclusive
export function shouldWork(now: Date): boolean; // in a window -> true; else true only when Vancouver minute < 5
```

Produces in `tz.ts`: `vancouverStartOfDayUtc(at: Date): Date` and `vancouverStartOfMonthUtc(at: Date): Date`, both built on `zonedToUtc`.

- [ ] **Step 1: Write the failing tests** in `tests/seat-alerts-decide.test.ts`:
  - `Closed` to `Open` gives one alert with status `'Open'` and a status update. `Closed` to `Waitlist` alerts the same way.
  - `null` to `Open` (the baseline) gives no alert, but does give a status update.
  - `Open` to `Open`, `Waitlist` to `Open`, and `Closed` to `Closed` give no alert.
  - **No false alerts:**
    - A nid missing from `fresh` gives no alert and no update.
    - A `null` fresh status gives no alert and no update.
    - `'Blocked'` gives no alert and no update.
  - **Flapping:** four ticks of Closed, Open, Closed, Open, feeding each tick's updates into the next tick's `lastStatus`, give exactly 2 alerts in total.
  - `applyCaps` per-student cap: a user with 5 emails today puts all their alerts in `siteOnly`. A user with 4 puts them in `email`, because one digest counts as one email.
  - `applyCaps` site budget: a user's whole group goes in `email` only if it fits in `rowsLeft`. Otherwise the group goes to `siteOnly`, never split. Groups are taken in input order.
  - `shouldWork`:
    - A time inside a window returns true at any minute.
    - Outside a window, minute 2 returns true and minute 7 returns false.
  - `vancouverStartOfDayUtc(new Date('2026-12-08T07:30:00Z'))` returns `2026-12-08T08:00:00.000Z`.
- [ ] **Step 2:** Run `npx vitest run tests/seat-alerts-decide.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the functions to the signatures above.
  - Fill `RUSH_WINDOWS` for the next three terms. Each window runs from 14 days before classes start through UBC's last day to add courses, taken from UBC's academic calendar.
  - Put the source URL in a comment.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat: seat alert decisions and caps`.

### Task 3: Fetching live statuses from UBC

**Files:**
- Create: `src/seat-alerts/fetch-status.ts`
- Test: `tests/seat-alerts-fetch.test.ts`

**Interfaces:**

Produces:
```ts
export async function fetchStatuses(
  nids: number[],
  opts?: { deadlineMs?: number; gapMs?: number; fetchImpl?: typeof fetch },
): Promise<{ statuses: Map<number, string | null>; checkedNids: number[] }>;
```

How it works:
- `gapMs` defaults to 10000 and `deadlineMs` to 240000, measured from the call.
- Each URL uses `BASE` from `src/scrape/fetch-json.ts`, with these query parameters:
  - `filter[n][condition][path]=drupal_internal__nid`
  - `filter[n][condition][operator]=IN`
  - `filter[n][condition][value][]=<nid>`, repeated for each nid
  - `filter[field_is_visible]=1`
  - `include=field_status`
  - `page[limit]=50`
- The status label comes from the included `field_status` term, the same way `parseSectionNode` reads it. Export the helper from `parse-nodes.ts` rather than duplicating it.
- A batch that throws or returns non-2xx is skipped: its nids are in neither `statuses` nor `checkedNids`.

- [ ] **Step 1: Write the failing tests,** with a fake `fetchImpl` and `gapMs: 0`:
  - 120 nids make 3 requests, each with at most 50 `value[]` entries.
  - A response mapping nid 1 to `Open` gives `statuses.get(1) === 'Open'`.
  - A nid absent from a successful response is in `checkedNids` but not in `statuses`.
  - A 500 on batch 2 still returns batches 1 and 3, with batch 2's nids in neither field.
  - With `deadlineMs: 0`, at most 1 request is made.
  - Every request sends the `User-Agent` header equal to `USER_AGENT`.
- [ ] **Step 2:** Run `npx vitest run tests/seat-alerts-fetch.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it. Sleep `gapMs` between requests, not before the first one.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat: fetch watched section statuses from UBC in batches`.

### Task 4: The tick, and the email

**Files:**
- Create: `src/seat-alerts/tick.ts`, `src/seat-alerts/email.ts`
- Modify: `src/lib/mail.ts`. Add `'unwatch'` to `TokenPurpose` with a 30-day TTL.
- Test: `tests/seat-alerts-tick.test.ts`. This test uses the database; mock `@/seat-alerts/fetch-status` and `sendMail` the way `tests/canvas-notify.test.ts` does.

**Interfaces:**

Consumes the functions from Tasks 2 and 3.

Produces:
```ts
export async function runSeatAlertTick(now?: Date): Promise<{ checked: number; alerts: number; emailed: number; siteOnly: number; retried: number }>;
export function seatAlertEmail(
  items: { code: string; sectionCode: string; status: 'Open' | 'Waitlist'; courseHref: string; stopUrl: string }[],
): { subject: string; body: string; html: string };
```

`runSeatAlertTick` order of operations:
1. Retry undelivered, unsuppressed claims less than 15 minutes old.
2. Load watches whose section has a `ubcNid` and whose term is still upcoming (`isUpcomingTerm`). Order them by `Section.statusCheckedAt`, oldest and null first.
3. Call `fetchStatuses`.
4. Write `Section.status` and `statusCheckedAt` for every nid in `statuses` with a recognised value.
5. Call `decideTransitions`.
6. Apply `statusUpdates` to the watches.
7. Call `applyCaps`.
8. Claim one `SeatAlertSent` per alert with `createMany({ skipDuplicates: true })`, using notice `` `${status}:${tickAt.toISOString()}` `` and `suppressed` set for `siteOnly`.
9. Group the claimed, unsuppressed rows by user, send one email per user, and set `deliveredAt` when `sendMail` returns true.

Only rows this run actually inserted are emailed. Re-read them by `(watchId, notice)` and keep those whose `claimedAt` is at or after the run start. That is what makes two overlapping ticks safe.

Email copy, exactly:
- **Subject,** one section: `A seat opened in ${code} ${sectionCode}`
- **Subject,** several: `Seats opened in ${n} of your sections`
- **Each line:** `${code} ${sectionCode} is now ${status === 'Open' ? 'Open' : 'on Waitlist'}`, with links to the course page and `https://myworkday.ubc.ca`. Check that the Workday URL resolves before using it.
- **Footer:** `You asked UBC Flow to watch these sections. UBC's data can lag Workday by a few minutes, so the seat may already be taken.` followed by a per-section `Stop alerts for ${code} ${sectionCode}` link.
- **Stop link:** `${NEXTAUTH_URL}/seat-alerts/${token}?watch=${watchId}`, using one `'unwatch'` token per email.
- Build the email with `src/lib/email-layout.ts`, the same way `src/canvas/emails.ts` does.

- [ ] **Step 1: Write the failing tests:**
  - A watch at `Closed` with a fetched `Open` sends 1 email, sets `deliveredAt`, and sets `lastStatus` to `Open`.
  - A new watch (`lastStatus` null) with a fetched `Open` sends no email and sets `lastStatus` to `Open`.
  - Two `Closed` watches for one user, both opening, send 1 email whose subject is `Seats opened in 2 of your sections`.
  - **Overlap:** two concurrent `runSeatAlertTick(sameNow)` calls send exactly 1 email in total.
  - **Resend down:** `sendMail` returns false, so `deliveredAt` stays null. A tick 5 minutes later retries and delivers. A tick 20 minutes later with a fresh failure does not retry.
  - **Caps:**
    - A user with 5 delivered emails today gets a `suppressed` row and no email.
    - Seeding 70 delivered rows today puts the next alert in `siteOnly`.
  - **Missing data:** a watch on a section with `ubcNid` null is not fetched and does not alert. A nid missing from the response leaves `lastStatus` unchanged.
  - **Copy:** `seatAlertEmail` with one item has the subject `A seat opened in CPSC 110 101`, and the body contains `the seat may already be taken`.
- [ ] **Step 2:** Run `npx vitest run tests/seat-alerts-tick.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `tick.ts` and `email.ts` to the interfaces above.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat: seat alert tick claims and emails openings`.

### Task 5: The tick route

**Files:**
- Create: `src/app/api/seat-alerts/tick/route.ts`
- Test: `tests/seat-alerts-route.test.ts`

**Interfaces:**

Consumes `runSeatAlertTick` and `shouldWork`.

Produces `GET`:
- Returns 401 unless `Authorization` equals `` `Bearer ${process.env.CRON_SECRET}` ``. Also returns 401 when `CRON_SECRET` is unset.
- Returns 204 when `!shouldWork(new Date())`, without touching the database.
- Otherwise returns 200 with the tick summary as JSON.
- Exports `maxDuration = 300` and `dynamic = 'force-dynamic'`, in the form the Next.js 16 docs specify.

- [ ] **Step 1: Write the failing tests** (mock `@/seat-alerts/tick` and `@/seat-alerts/window`):
  - A missing header returns 401 and the tick is not called.
  - A wrong secret returns 401.
  - `shouldWork` returning false gives 204 and the tick is not called.
  - Otherwise the result is 200 with the summary JSON.
- [ ] **Step 2:** Run `npx vitest run tests/seat-alerts-route.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat: secret route the external timer calls`.

### Task 6: Watch actions and the stop page

**Files:**
- Create: `src/app/actions/seat-alerts.ts`, `src/app/seat-alerts/[token]/page.tsx`
- Test: `tests/seat-alerts-actions.test.ts`

**Interfaces:**

Produces these server actions:
```ts
export async function toggleSeatWatch(sectionId: string): Promise<{ ok: true; watching: boolean } | { ok: false; error: string }>;
export async function getMySeatWatches(courseId: string): Promise<{ signedIn: boolean; watches: { sectionId: string; lastStatus: string | null; opened: boolean }[] }>;
export async function stopSeatWatch(formData: FormData): Promise<void>; // fields: token, watchId
```

`toggleSeatWatch`:
- Turning a watch **on** requires all of these:
  - A session.
  - `section.status === 'Closed'`.
  - `section.ubcNid !== null`.
  - The section's term is upcoming.
  - Fewer than 10 watches already.
- Error copy for each failure: `Sign in to get seat alerts.`, `Alerts are only for full sections.`, `This section can't be watched yet.`, and `You can watch up to 10 sections.`
- Turning it **off** deletes with `deleteMany({ where: { userId, sectionId } })`.

`getMySeatWatches`: `opened` is true when `lastStatus` is `Open` or `Waitlist` and the watch's latest claim has `deliveredAt === null`.

`stopSeatWatch`:
- Use `peekToken(token, 'unwatch')`, **not** consume, so that the other stop links in the same email keep working.
- Then `deleteMany({ where: { id: watchId, userId } })`.
- Then redirect to `/seat-alerts/stopped`, a static page reading `Alerts stopped for that section.`

The token page follows `src/app/reminders/[token]/page.tsx` exactly: it peeks on GET and has a POST form button `Stop alerts`, because Safe Links scanners fetch every URL in an email.

- [ ] **Step 1: Write the failing tests:**
  - Each error branch returns its exact copy.
  - The 11th watch is refused.
  - A toggle on and then off leaves 0 rows.
  - `getMySeatWatches` returns `opened: true` for a suppressed claim.
  - `stopSeatWatch` with another user's `watchId` deletes nothing.
  - An expired token deletes nothing.
- [ ] **Step 2:** Run `npx vitest run tests/seat-alerts-actions.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat: watch and unwatch full sections`.

### Task 7: The "Notify me" toggle in both places

**Files:**
- Create: `src/components/SeatWatchToggle.tsx`, which also holds a `useSeatWatches(courseId)` hook
- Modify: `src/components/CourseScheduleBox.tsx` (course page section rows) and `src/components/schedule/course-info/CourseInfoContent.tsx` (next to `<SectionStatus>`)

**Interfaces:**

Consumes the Task 6 actions.

Produces:
```ts
export function useSeatWatches(courseId: string): { signedIn: boolean; watches: Map<string, { lastStatus: string | null; opened: boolean }>; refresh(): void };
export default function SeatWatchToggle(props: { sectionId: string; status: string | null; watch: { lastStatus: string | null; opened: boolean } | undefined; signedIn: boolean; onChange(): void }): JSX.Element | null;
```

Behaviour:
- It renders nothing unless `status === 'Closed'` or a watch exists.
- **Labels:**
  - `Notify me` when off.
  - `Notifying you ✓` when on.
  - `Opened, check Workday` beside it when `opened` is true.
  - The error copy from Task 6, in a `span role="alert"`, the same way `AddToScheduleForm` shows errors.
- It uses the same pill button classes as the Add button in `CourseInfoContent`.
- A signed-out click shows `Sign in to get seat alerts.` with a link to `/login`.
- The hook makes **one** server-action call per course, never one per section.

- [ ] **Step 1:** Implement the hook and the toggle, and wire them into both files.
- [ ] **Step 2:** Run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 3: Check it in a browser** on the dev server with Playwright, using the recipe from earlier work:
  - Sign in. Open a course page with a Full section and click `Notify me`; it shows `Notifying you ✓`.
  - Reload; it's still on. Click it again; it's off.
  - Repeat in the schedule's course panel, both as a modal and docked.
  - Check a 360px phone width.
  - Screenshot each, in light and dark mode.
- [ ] **Step 4:** Commit with the message `feat: Notify me on full sections`.

### Task 8: Final verification and handover

- [ ] **Step 1:** Run `npm test` and `npx tsc --noEmit`. Expected: no failures beyond those noted in Task 0.
- [ ] **Step 2: Run a local end-to-end tick:**
  - Set `CRON_SECRET=dev` and run `curl -H "Authorization: Bearer dev" localhost:3000/api/seat-alerts/tick`. Expected: 200 or 204, with a summary.
  - Run a backfill with `npm run scrape:sections` against the local database first, so watches have nids.
- [ ] **Step 3: Give the user the manual ops checklist.** Do not do any of these yourself:
  - Set `CRON_SECRET` in Vercel.
  - Add a Vercel Firewall bypass rule for `/api/seat-alerts/tick`, mirroring the `/api/calendar/*` rule.
  - Create a cron-job.org job that runs every 5 minutes at :02:30 past each UBC import (`2,7,12,...,57` minutes), with the bearer header and a 300-second timeout.
  - After the deploy, run the section scrape once to backfill `ubcNid`.
- [ ] **Step 4:** Ask the user before pushing anything.
