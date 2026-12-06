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
  /** Small text after the name, e.g. which terms they teach. */
  note?: string;
};

type Sort = 'name' | 'grade';

/**
 * Who teaches the course and the average grade their students got in it,
 * one row per professor. Used by the course page and the schedule's course
 * panel.
 *
 * An average GRADE from UBC's published distributions, never framed as a
 * rating: a demanding course taught well can sit below its own mean. A table,
 * so the numbers line up in columns however long the names run.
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
  const [sort, setSort] = useState<Sort>('name');
  const [compare, setCompare] = useState<{ name: string; grades: InstructorGradeHistory } | null>(
    null,
  );
  if (rows.length === 0) return null;

  // Professors with no record always sink, whichever sort is on.
  const sorted = [...rows].sort(
    (a, b) =>
      Number(!a.grades) - Number(!b.grades) ||
      (sort === 'grade' && a.grades && b.grades ? b.grades.average - a.grades.average : 0) ||
      a.name.localeCompare(b.name),
  );
  const anyCoTaught = rows.some((r) => r.grades?.coTaught);
  const hasDelta = course.courseAverage !== null;

  // A container, not a viewport, breakpoint: the schedule panel docks to a
  // 380px column on a wide screen, and that needs the phone layout too.
  return (
    <div className="@container">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">{heading}</p>
          <p className="text-xs text-text-tertiary">
            Average grade students got in this course with each professor. It is a grade, not a
            rating.
          </p>
        </div>
        <div role="group" aria-label="Sort professors" className="flex gap-1 text-xs">
          {(
            [
              ['name', 'Name'],
              ['grade', 'Highest grade'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={sort === key}
              onClick={() => setSort(key)}
              className={`rounded-pill border px-2.5 py-1 transition-colors ${
                sort === key
                  ? 'border-brand-accent text-foreground'
                  : 'border-border text-text-secondary hover:bg-surface-muted'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Sections and Students hide when narrow; the comparison popup has both. */}
      <div className="mt-2 overflow-x-auto rounded-card border border-border">
        <table className="w-full text-sm tabular-nums">
          <thead>
            {/* Headers may wrap ("Avg / grade") so on a phone the number columns
                shrink to the numbers and names keep one line. */}
            <tr className="border-b border-border align-bottom text-xs text-text-tertiary">
              {/* w-full: spare width goes to names, numbers shrink to fit. */}
              <th scope="col" className="w-full px-3 py-1.5 text-left font-normal">
                Professor
              </th>
              <th scope="col" className="px-3 py-1.5 text-right font-normal">
                Avg grade
              </th>
              {hasDelta && (
                <th scope="col" className="px-3 py-1.5 text-right font-normal">
                  vs course
                </th>
              )}
              <th scope="col" className="hidden px-3 py-1.5 text-right font-normal @md:table-cell">
                Sections
              </th>
              <th scope="col" className="hidden px-3 py-1.5 text-right font-normal @md:table-cell">
                Students
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sorted.map((r) => (
              <tr key={r.slug}>
                <td className="px-3 py-2">
                  <Link href={`/professor/${r.slug}`} className="text-brand-accent hover:underline">
                    {r.name}
                  </Link>
                  {r.note && (
                    <span className="block text-xs text-text-tertiary @md:ml-2 @md:inline">
                      {r.note}
                    </span>
                  )}
                </td>
                {r.grades ? (
                  <>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium text-foreground">
                      {r.grades.average.toFixed(1)}%
                      {/* Fixed-width slot so starred and plain rows align. */}
                      <span className="inline-block w-2 text-left text-text-tertiary">
                        {r.grades.coTaught ? '*' : ''}
                      </span>
                    </td>
                    {hasDelta && (
                      <td className="whitespace-nowrap px-3 py-2 text-right text-xs">
                        <button
                          type="button"
                          onClick={() => setCompare({ name: r.name, grades: r.grades! })}
                          aria-label={`Compare ${r.name}'s grades with the course`}
                          className="text-text-secondary underline decoration-dotted underline-offset-2 hover:text-brand-accent"
                        >
                          {formatDelta(r.grades.average, course.courseAverage!)}
                        </button>
                      </td>
                    )}
                    <td className="hidden px-3 py-2 text-right text-xs text-text-secondary @md:table-cell">
                      {r.grades.sections}
                    </td>
                    <td className="hidden px-3 py-2 text-right text-xs text-text-secondary @md:table-cell">
                      {r.grades.students}
                    </td>
                  </>
                ) : (
                  // Said out loud: a blank reads as broken, when it usually
                  // means a first-time offering for this professor.
                  <td
                    colSpan={hasDelta ? 4 : 3}
                    className="px-3 py-2 text-right text-xs text-text-tertiary"
                  >
                    No grade history for this course
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-xs text-text-tertiary">
        {hasDelta && 'Click a vs course figure to compare the two grade distributions. '}
        {anyCoTaught &&
          '* Co-taught in some sections, so that average is shared with another professor.'}
      </p>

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
