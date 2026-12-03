'use client';

import { useState } from 'react';
import Link from 'next/link';
import GradeComparisonOverlay, {
  formatDelta,
  type GradeCompareCourse,
} from '@/components/schedule/course-info/GradeComparisonOverlay';
import type { InstructorGradeHistory } from '@/lib/course-detail';

export type ProfessorGradeRow = {
  name: string;
  slug: string;
  grades: InstructorGradeHistory | null;
  /** Small trailing text, e.g. which terms they teach. */
  note?: string;
};

/**
 * Who teaches the course and the average grade their students got in it,
 * one row per professor. Used by the course page and the schedule's course
 * panel.
 *
 * An average GRADE from UBC's published distributions, never framed as a
 * rating: a demanding course taught well can sit below its own mean. Rows are
 * ordered by name, not by average, so the list never reads as a ranking.
 */
export default function ProfessorGradeList({
  heading,
  rows,
  course,
}: {
  heading: string;
  rows: ProfessorGradeRow[];
  course: GradeCompareCourse;
}) {
  const [compare, setCompare] = useState<{ name: string; grades: InstructorGradeHistory } | null>(
    null,
  );
  if (rows.length === 0) return null;

  // Professors with a record first, so the useful rows lead; names within each half.
  const sorted = [...rows].sort(
    (a, b) => Number(!a.grades) - Number(!b.grades) || a.name.localeCompare(b.name),
  );

  return (
    <div>
      <p className="text-sm font-semibold text-foreground">{heading}</p>
      <p className="text-xs text-text-tertiary">
        Average grade students got in this course with each professor. It is a grade, not a rating.
      </p>
      <ul className="mt-2 divide-y divide-border rounded-card border border-border">
        {sorted.map((r) => (
          <li
            key={r.slug}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2 text-sm"
          >
            <span className="min-w-0">
              <Link href={`/professor/${r.slug}`} className="text-brand-accent hover:underline">
                {r.name}
              </Link>
              {r.note && <span className="ml-2 text-xs text-text-tertiary">{r.note}</span>}
            </span>
            {r.grades ? (
              <span
                className="text-xs text-text-secondary"
                title={
                  r.grades.coTaught
                    ? 'Some offerings were co-taught, so the figure is shared with another instructor.'
                    : undefined
                }
              >
                <span className="font-medium text-foreground">{r.grades.average.toFixed(1)}%</span> avg
                {course.courseAverage !== null && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      onClick={() => setCompare({ name: r.name, grades: r.grades! })}
                      className="underline decoration-dotted underline-offset-2 hover:text-brand-accent"
                    >
                      {formatDelta(r.grades.average, course.courseAverage)} vs course
                    </button>
                  </>
                )}
                {' · '}
                {r.grades.offerings} term{r.grades.offerings === 1 ? '' : 's'}, {r.grades.students}{' '}
                student{r.grades.students === 1 ? '' : 's'}
                {r.grades.coTaught && ' *'}
              </span>
            ) : (
              // Said out loud: a blank reads as broken, when it usually means a
              // first-time offering for this professor.
              <span className="text-xs text-text-tertiary">No grade history for this course</span>
            )}
          </li>
        ))}
      </ul>
      {compare && (
        <GradeComparisonOverlay
          detail={course}
          instructorName={compare.name}
          grades={compare.grades}
          onClose={() => setCompare(null)}
        />
      )}
    </div>
  );
}
