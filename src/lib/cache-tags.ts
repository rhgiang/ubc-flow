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
