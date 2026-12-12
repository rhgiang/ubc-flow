import { revalidateTag, updateTag } from 'next/cache';
import { db } from '@/lib/db';

/**
 * Cache tags narrower than 'catalogue', so a review refreshes the pages it
 * appears on instead of every course, professor and guidance page at once.
 * 'catalogue' still tags everything, for a whole-site refresh.
 */
export const courseTag = (subjectCode: string, number: string) =>
  `course:${subjectCode.toUpperCase()}-${number.toUpperCase()}`;

export const professorTag = (slug: string) => `professor:${slug}`;

/** Explore's course and professor lists, which show review stats. */
export const EXPLORE_TAG = 'explore';

/**
 * Refreshes only the pages reviews appear on: these courses, these
 * professors, and Explore's stats. Review writes used to expire the whole
 * 'catalogue' tag, which re-rendered every cached course, professor and
 * guidance page on its next visit, about the cost of a deploy each time.
 * Server actions only (updateTag throws anywhere else).
 */
export async function refreshReviewPages(courseIds: string[], instructorIds: string[]): Promise<void> {
  const [courses, professors] = await Promise.all([
    db.course.findMany({
      where: { id: { in: [...new Set(courseIds)] } },
      select: { number: true, subject: { select: { code: true } } },
    }),
    db.instructor.findMany({
      where: { id: { in: [...new Set(instructorIds)] } },
      select: { slug: true },
    }),
  ]);
  // The reviewer reloads expecting to see the change: no stale copy here.
  for (const c of courses) if (c.subject.code) updateTag(courseTag(c.subject.code, c.number));
  for (const p of professors) updateTag(professorTag(p.slug));
  // Explore is a list of averages; a stale copy for one visit is fine.
  revalidateTag(EXPLORE_TAG, 'max');
}
