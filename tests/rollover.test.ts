import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildPlanTerms } from '@/guidance/plan-terms';
import { fromFirstWinter } from '@/guidance/coop';
import { isOfferedIn } from '@/guidance/solver';
import { inferTerm } from '@/upload/parse-workday';
import { compareTerms, getCurrentAndNextTerm, isUpcomingTerm } from '@/schedule/terms';
import { needsScrape } from '@/scrape/jobs/sections';

const row = (id: string, year: number, session: string, termNumber: number | null, sections: number) => ({
  id, name: id, year, session, termNumber, sections,
});

// What UBC had published on 2027-01-01: Winter Term 2 of 2027-28 is listed
// without a Term 1, and the summer halves are nearly empty.
const PUBLISHED = [
  row('w1-26', 2026, 'W', 1, 7625),
  row('w2-26', 2026, 'W', 2, 6526),
  row('s1-27', 2027, 'S', 1, 17),
  row('s2-27', 2027, 'S', 2, 9),
  row('w2-27', 2027, 'W', 2, 0),
];
const JAN_2027 = new Date(2027, 0, 1);

afterEach(() => {
  vi.useRealTimers();
});

describe('buildPlanTerms', () => {
  it('fills the gap UBC leaves, so a degree starts next September', () => {
    const terms = fromFirstWinter(buildPlanTerms(PUBLISHED, 2, JAN_2027));
    expect(terms.slice(0, 4).map((t) => t.name)).toEqual([
      '2026-27 Winter Term 2',
      '2027 Summer Session',
      '2027-28 Winter Term 1',
      '2027-28 Winter Term 2',
    ]);
    expect(terms.find((t) => t.available)?.name).toBe('2027-28 Winter Term 1');
  });

  it('keeps the real id of a published term, and projects a barely published one', () => {
    const [w2, summer, , nextW2] = buildPlanTerms(PUBLISHED, 2, JAN_2027);
    expect(w2).toMatchObject({ id: 'w2-26', offeringIds: ['w2-26'] });
    expect(w2.projected).toBeUndefined();
    expect(summer).toMatchObject({ projected: true, offeringIds: ['s1-27', 's2-27'] });
    expect(nextW2).toMatchObject({ projected: true, offeringIds: ['w2-27'] });
  });

  it('treats two published summer halves as one summer', () => {
    const terms = buildPlanTerms(
      [row('s1-27', 2027, 'S', 1, 1200), row('s2-27', 2027, 'S', 2, 1100)],
      2,
      new Date(2027, 5, 1),
    );
    expect(terms[0]).toMatchObject({ id: 's1-27', offeringIds: ['s1-27', 's2-27'] });
    expect(terms[1].name).toBe('2027-28 Winter Term 1');
  });
});

describe('summer terms from 2027', () => {
  it('reads which summer half a date falls in', () => {
    expect(inferTerm('2027-05-10')).toEqual({ year: 2027, session: 'S', termNumber: 1 });
    expect(inferTerm('2027-07-05')).toEqual({ year: 2027, session: 'S', termNumber: 2 });
  });

  it('keeps one summer session for 2026 and earlier', () => {
    expect(inferTerm('2026-07-06')).toEqual({ year: 2026, session: 'S', termNumber: null });
  });

  const s1 = { id: 's1', year: 2027, session: 'S', termNumber: 1 };
  const s2 = { id: 's2', year: 2027, session: 'S', termNumber: 2 };
  const w1 = { id: 'w1', year: 2027, session: 'W', termNumber: 1 };

  it('orders Term 1 before Term 2', () => {
    expect([s2, w1, s1].sort(compareTerms).map((t) => t.id)).toEqual(['s1', 's2', 'w1']);
  });

  it('moves on from Summer Term 1 in July', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 6, 15));
    expect(getCurrentAndNextTerm([s1, s2, w1]).current?.id).toBe('s2');
    expect(isUpcomingTerm(s1)).toBe(false);
  });
});

describe('needsScrape', () => {
  it('skips a finished term that already has its sections', () => {
    vi.useFakeTimers();
    vi.setSystemTime(JAN_2027);
    const w1 = { year: 2026, session: 'W', termNumber: 1 };
    expect(needsScrape(w1, 7625)).toBe(false);
    expect(needsScrape(w1, 0)).toBe(true);
    expect(needsScrape({ year: 2026, session: 'W', termNumber: 2 }, 6526)).toBe(true);
  });
});

describe('isOfferedIn', () => {
  it('counts a course offered in either half of a merged summer', () => {
    const summer = { id: 's1', name: '2027 Summer Session', available: true, offeringIds: ['s1', 's2'] };
    expect(isOfferedIn(summer, new Set(['s2']))).toBe(true);
    expect(isOfferedIn(summer, new Set(['w1']))).toBe(false);
    expect(isOfferedIn(summer, undefined)).toBe(true);
  });
});
