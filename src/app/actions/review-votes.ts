'use server';

import { auth } from '@/lib/auth';
import { db } from '@/lib/db';

export type VoteKind = 'course' | 'instructor';

export type VoteResult =
  | { ok: true; voted: boolean; votes: number }
  | { ok: false; error: string };

/**
 * Toggle "this review was helpful" for one user on one review.
 *
 * Session-free half, so it can be tested without a request: the wrapper below
 * supplies the user. Follows the same split as getOrCreateTokenFor.
 */
export async function toggleReviewVoteFor(
  userId: string,
  reviewId: string,
  kind: VoteKind,
): Promise<VoteResult> {
  // A vote on a review that does not exist would otherwise sit in the table
  // forever, counted against nothing.
  const review =
    kind === 'course'
      ? await db.courseReview.findUnique({ where: { id: reviewId }, select: { userId: true } })
      : await db.instructorReview.findUnique({ where: { id: reviewId }, select: { userId: true } });
  if (!review) return { ok: false, error: 'That review no longer exists.' };
  if (review.userId === userId) return { ok: false, error: 'You cannot mark your own review helpful.' };

  const existing = await db.reviewVote.findUnique({
    where: { userId_reviewId: { userId, reviewId } },
  });

  // deleteMany/skipDuplicates rather than delete/create: a double click sends
  // two toggles at once, and the second used to hit the unique constraint (or
  // a row already gone) and throw.
  if (existing) {
    await db.reviewVote.deleteMany({ where: { userId, reviewId } });
  } else {
    await db.reviewVote.createMany({ data: [{ userId, reviewId, kind }], skipDuplicates: true });
  }

  const [votes, mine] = await Promise.all([
    db.reviewVote.count({ where: { reviewId } }),
    db.reviewVote.count({ where: { userId, reviewId } }),
  ]);
  return { ok: true, voted: mine > 0, votes };
}

export async function toggleReviewVote(reviewId: string, kind: VoteKind): Promise<VoteResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, error: 'Sign in to mark a review helpful.' };
  return toggleReviewVoteFor(userId, reviewId, kind);
}
