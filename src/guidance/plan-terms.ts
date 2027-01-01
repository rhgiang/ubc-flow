import { previousTerm, termsAfter } from '@/schedule/terms';
import type { PlanTerm } from '@/guidance/solver';

export type TermRow = {
  id: string;
  name: string;
  year: number;
  session: string;
  termNumber: number | null;
  /** How many sections the term has loaded. */
  sections: number;
};

/**
 * UBC lists a term long before it publishes the timetable: "2027 Summer Term 2"
 * sat at 9 sections against a normal 2,300. Below this, a term says nothing
 * about what is offered, and the planner must not read it that way.
 */
const MIN_PUBLISHED_SECTIONS = 100;

/** "2027S" or "2027W1". Both summer halves share one slot. */
const slotKey = (t: TermRow) => (t.session === 'S' ? `${t.year}S` : `${t.year}W${t.termNumber}`);

/**
 * Every term from the one running now, in order, with published terms
 * substituted into their slots.
 *
 * Built from the calendar rather than from the rows because the rows have
 * holes: UBC listed 2027-28 Winter Term 2 with no Term 1, and appending
 * projections after the newest row never offered that Term 1 at all.
 */
export function buildPlanTerms(rows: TermRow[], years: number, now = new Date()): PlanTerm[] {
  return termsAfter(previousTerm(now), (years + 1) * 3).map(({ key, name }) => {
    const matches = rows
      .filter((r) => slotKey(r) === key)
      .sort((a, b) => (a.termNumber ?? 0) - (b.termNumber ?? 0));
    const published = matches.reduce((n, r) => n + r.sections, 0) >= MIN_PUBLISHED_SECTIONS;
    const offeringIds = matches.length > 0 ? matches.map((r) => r.id) : undefined;
    // Co-op work terms are the reason `available` is data rather than assumed.
    const term = { name, available: true, ...(offeringIds && { offeringIds }) };
    return published
      ? { ...term, id: matches[0].id }
      : { ...term, id: `p-${key}`, projected: true };
  });
}
