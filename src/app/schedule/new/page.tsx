import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import ScheduleBuilder from '@/components/ScheduleBuilder';
import { compareTerms, defaultPlanningTerm, isPlannableTerm } from '@/schedule/terms';
import { listSwitchableSchedules } from '@/schedule/switcher';

export default async function NewSchedulePage({
  searchParams,
}: {
  searchParams: Promise<{
    name?: string;
    termId?: string;
    import?: string;
    fromImport?: string;
    /** Comma-separated course ids for Flow Builder to arrange - how a
     *  guidance plan hands a term over. Bogus ids simply match no sections. */
    courses?: string;
    flow?: string;
  }>;
}) {
  const {
    name = '',
    termId = '',
    import: importFlag,
    fromImport,
    courses,
    flow,
  } = await searchParams;

  const [terms, session] = await Promise.all([
    db.term.findMany({
      where: { campus: 'V' },
      orderBy: [{ year: 'desc' }, { termNumber: 'desc' }],
    }),
    auth(),
  ]);
  // This page renders for signed-out visitors too, who have nothing to switch to.
  const schedules = await listSwitchableSchedules(session?.user?.id, terms);
  const plannable = terms.filter(isPlannableTerm).sort(compareTerms);

  return (
    <ScheduleBuilder
      mode={{ kind: 'draft' }}
      initialName={name}
      initialTermId={termId || (defaultPlanningTerm(plannable)?.id ?? '')}
      initialSections={[]}
      terms={plannable}
      schedules={schedules}
      openImport={importFlag === '1'}
      loadPendingImport={fromImport === '1'}
      initialCourseIds={courses ? [...new Set(courses.split(',').filter(Boolean))].slice(0, 12) : []}
      openGenerate={flow === '1'}
    />
  );
}
