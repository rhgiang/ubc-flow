import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db } from '@/lib/db';
import { writeReviewForUser, deleteReviewForUser } from '@/app/actions/reviews';

const ENROLLED = 'zz-review-enrolled@example.com';
const STRANGER = 'zz-review-stranger@example.com';

let enrolledId: string;
let strangerId: string;
let courseId: string;
let otherCourseId: string;
let taughtInstructorId: string;
let strangerInstructorId: string;

beforeAll(async () => {
  process.env.SERVER_SECRET ??= 'test-secret';
  await db.user.deleteMany({ where: { email: { in: [ENROLLED, STRANGER] } } });

  enrolledId = (await db.user.create({ data: { email: ENROLLED } })).id;
  strangerId = (await db.user.create({ data: { email: STRANGER } })).id;

  // A course with a known instructor, so the instructor checks have something to accept.
  const link = await db.sectionInstructor.findFirstOrThrow({
    select: { instructorId: true, section: { select: { courseId: true } } },
  });
  courseId = link.section.courseId;
  taughtInstructorId = link.instructorId;
  otherCourseId = (await db.course.findFirstOrThrow({ where: { id: { not: courseId } }, select: { id: true } })).id;
  strangerInstructorId = (
    await db.instructor.findFirstOrThrow({
      where: { sections: { none: { section: { courseId } } } },
      select: { id: true },
    })
  ).id;

  const term = await db.term.findFirstOrThrow({ select: { id: true } });
  await db.enrollment.create({
    data: { userId: enrolledId, courseId, termId: term.id, source: 'workday', verified: true },
  });
});

afterAll(async () => {
  await db.courseReview.deleteMany({ where: { userId: { in: [enrolledId, strangerId] } } });
  await db.instructorReview.deleteMany({ where: { userId: { in: [enrolledId, strangerId] } } });
  await db.enrollment.deleteMany({ where: { userId: { in: [enrolledId, strangerId] } } });
  await db.user.deleteMany({ where: { email: { in: [ENROLLED, STRANGER] } } });
  await db.$disconnect();
});

const rating = { liked: true, useful: 3, difficulty: 2, workloadHours: 8, text: 'Fine.' };

describe('the review gate', () => {
  it('lets a verified-enrolled user write a review', async () => {
    const r = await writeReviewForUser(enrolledId, courseId, rating, []);
    expect(r.ok).toBe(true);
    expect(await db.courseReview.count({ where: { userId: enrolledId, courseId } })).toBe(1);
  });

  it('REJECTS a user with no enrollment in that course', async () => {
    const r = await writeReviewForUser(strangerId, courseId, rating, []);
    expect(r.ok).toBe(false);
    expect(await db.courseReview.count({ where: { userId: strangerId } })).toBe(0);
  });

  it('REJECTS a course the user is not enrolled in, even though they are enrolled elsewhere', async () => {
    const r = await writeReviewForUser(enrolledId, otherCourseId, rating, []);
    expect(r.ok).toBe(false);
    expect(await db.courseReview.count({ where: { userId: enrolledId, courseId: otherCourseId } })).toBe(0);
  });

  it('REJECTS a write when the enrollment exists but is unverified', async () => {
    await db.enrollment.updateMany({ where: { userId: enrolledId, courseId }, data: { verified: false } });
    const r = await writeReviewForUser(enrolledId, courseId, rating, []);
    expect(r.ok).toBe(false);
    await db.enrollment.updateMany({ where: { userId: enrolledId, courseId }, data: { verified: true } });
  });

  it('rejects an out-of-range score before touching the database', async () => {
    const r = await writeReviewForUser(enrolledId, courseId, { ...rating, useful: 99 }, []);
    expect(r.ok).toBe(false);
  });

  it('is an upsert - a second submission edits rather than duplicating', async () => {
    await writeReviewForUser(enrolledId, courseId, { ...rating, useful: 4 }, []);
    const rows = await db.courseReview.findMany({ where: { userId: enrolledId, courseId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].useful).toBe(4);
  });
});

describe('instructor ratings', () => {
  const prof = { liked: true, clear: 3, engaging: 3, text: null };

  it('accepts a professor who taught the course', async () => {
    const r = await writeReviewForUser(enrolledId, courseId, rating, [{ ...prof, instructorId: taughtInstructorId }]);
    expect(r.ok).toBe(true);
  });

  it('REJECTS a professor who never taught the course', async () => {
    const r = await writeReviewForUser(enrolledId, courseId, rating, [{ ...prof, instructorId: strangerInstructorId }]);
    expect(r.ok).toBe(false);
    expect(await db.instructorReview.count({ where: { userId: enrolledId, instructorId: strangerInstructorId } })).toBe(0);
  });

  it('REJECTS the same professor twice in one review', async () => {
    const entry = { ...prof, instructorId: taughtInstructorId };
    const r = await writeReviewForUser(enrolledId, courseId, rating, [entry, entry]);
    expect(r.ok).toBe(false);
  });
});

describe('delete', () => {
  it('deletes only the requesting user\'s own review', async () => {
    await writeReviewForUser(enrolledId, courseId, rating, []);
    // A stranger cannot delete someone else's review for that course.
    const bad = await deleteReviewForUser(strangerId, courseId);
    expect(bad.ok).toBe(false);
    expect(await db.courseReview.count({ where: { userId: enrolledId, courseId } })).toBe(1);

    const good = await deleteReviewForUser(enrolledId, courseId);
    expect(good.ok).toBe(true);
    expect(await db.courseReview.count({ where: { userId: enrolledId, courseId } })).toBe(0);
  });
});
