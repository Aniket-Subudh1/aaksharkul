import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PencilSimpleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveCourse, saveSessionPlan, setCoordinator } from '../actions';
import { CourseFields } from '../course-fields';
import { Checklist, type ChecklistStep } from '@/components/checklist';
import { CourseOutcomes } from '@/components/course-outcomes';
import { CourseSyllabus } from '@/components/course-syllabus';
import { EmptyState } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { ListEditor } from '@/components/list-editor';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { Fact, Section } from '@/components/section';
import { TabNav } from '@/components/tab-nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { getCatalogCourse, type CatalogCourse } from '@/lib/data/courses';
import { creditTotal, formatCredits, type ReadinessKey } from '@/lib/domain/catalog';
import { statusTone, wordLabel } from '@/lib/format';
import { CATALOG_LIMITS, OUTCOME_CODES } from '@/lib/schemas/structure';

// The session plan's kinds; a theory session is written without a prefix (parseSessionLines).
const SESSION_KIND_CHOICES = [
  { value: 'theory', label: 'Theory', prefix: '' },
  { value: 'practice', label: 'Practice', prefix: 'Practice' },
  { value: 'project', label: 'Project', prefix: 'Project' },
];

export const metadata: Metadata = { title: 'Course' };

const TABS = ['overview', 'syllabus', 'outcomes', 'sessions'] as const;
type Tab = (typeof TABS)[number];

const Search = z.object({
  tab: z.enum(TABS).catch('overview'),
  // The dialog to show (URL-driven): coordinator, sessions, and those of CourseSyllabus and CourseOutcomes.
  new: z.string().max(60).optional().catch(undefined),
});
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Fixed codes; a programme gives them titles, so the catalogue grid shows the codes alone.
const OUTCOMES = OUTCOME_CODES.map((code) => ({ code, title: '' }));
// Each readiness step opens its editor (FormDialog `openParam`) or the tab where it is done.
const EDITOR: Record<ReadinessKey, string> = {
  coordinator: '?new=coordinator',
  objectives: '?tab=syllabus&new=objectives',
  outcomes: '?tab=outcomes&new=co',
  bloom: '?tab=outcomes',
  mapping: '?tab=outcomes&new=mapping',
  syllabus: '?tab=syllabus&new=module',
  books: '?tab=syllabus&new=books',
  sessions: '?tab=sessions&new=sessions',
};

export default function CoursePage({ params, searchParams }: PageProps<'/catalog/[id]'>) {
  return (
    <Preload>
      <Course params={params} searchParams={searchParams} />
    </Preload>
  );
}

async function Course({
  params,
  searchParams,
}: {
  params: PageProps<'/catalog/[id]'>['params'];
  searchParams: PageProps<'/catalog/[id]'>['searchParams'];
}) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const course = await getCatalogCourse((await params).id);
  const credit = course.mode === 'credit';
  const search = Search.parse(await searchParams);
  const tab = search.tab === 'outcomes' && !credit ? 'overview' : search.tab;
  const href = (to: Tab) => `/catalog/${course.id}?tab=${to}`;
  return (
    <>
      <PageHeader
        icon={<PageIcon name="course" />}
        title={`${course.code} · ${course.title}`}
        description={`${formatCredits(course.credits)} (${plural(creditTotal(course.credits), 'credit')}) · Coordinator: ${course.coordinator?.name ?? 'not assigned'}`}
        actions={
          <>
            {course.canAssign && <CoordinatorDialog course={course} />}
            {course.canEdit && (
              <FormDialog
                trigger={
                  <Button variant="outline">
                    <PencilSimpleIcon weight="duotone" /> Edit details
                  </Button>
                }
                icon={<PageIcon name="course" className="size-8" />}
                title={`Edit ${course.code ?? course.title}`}
                description="A class keeps the credits it was made with; a change is for the classes made after it."
                action={saveCourse}
                submitLabel="Save changes"
                successMessage="Course updated."
              >
                <input type="hidden" name="id" value={course.id} />
                <CourseFields course={course} codeLocked={course.offered} />
              </FormDialog>
            )}
          </>
        }
      />
      <TabNav
        open={href(tab)}
        tabs={[
          { href: href('overview'), label: 'Overview' },
          { href: href('syllabus'), label: 'Syllabus' },
          ...(credit ? [{ href: href('outcomes'), label: 'Outcomes' }] : []),
          { href: href('sessions'), label: 'Session plan', count: course.sessionPlan.length },
        ]}
      />
      {tab === 'overview' && (
        <div className="grid gap-5">
          <dl className="surface grid grid-cols-2 gap-x-6 gap-y-4 p-5 md:grid-cols-3">
            <Fact label="Credits">
              Theory {course.credits.theory} · Practice {course.credits.practice} · Project {course.credits.project}
            </Fact>
            <Fact label="Kind">
              {credit ? 'Credit course' : 'Non-credit course'}
              <span className="text-muted-foreground block text-xs font-normal">
                {credit ? 'Outcomes, mapping, marks and exams' : 'Videos and quizzes; attendance from lessons'}
              </span>
            </Fact>
            <Fact label="Status">
              <Badge variant={statusTone(course.status)}>{wordLabel(course.status)}</Badge>
            </Fact>
          </dl>
          <Readiness course={course} />
          <Programmes course={course} />
        </div>
      )}
      {tab === 'syllabus' && <CourseSyllabus course={course} base={href('syllabus')} open={search.new} />}
      {tab === 'outcomes' && (
        <CourseOutcomes course={course} outcomes={OUTCOMES} base={href('outcomes')} open={search.new} />
      )}
      {tab === 'sessions' && <SessionPlan course={course} />}
    </>
  );
}

function Readiness({ course }: { course: CatalogCourse }) {
  const bloomed = course.cos.filter((co) => co.bloomLevels.length > 0).length;
  const mapped = new Set(Object.keys(course.cells).map((key) => key.split(':')[0])).size;
  const books = course.textbooks.length + course.references.length;
  const step: Record<ReadinessKey, { title: string; done: string; todo: string; action: string }> = {
    coordinator: {
      title: 'Course coordinator',
      done: course.coordinator?.name ?? '',
      todo: 'The faculty member who keeps this course up to date',
      action: 'Assign',
    },
    objectives: {
      title: 'Objectives',
      done: plural(course.objectives.length, 'objective'),
      todo: 'What the course sets out to do',
      action: 'Add objectives',
    },
    outcomes: {
      title: 'Course outcomes',
      done: plural(course.cos.length, 'outcome'),
      todo: 'What a student can do after the course',
      action: 'Add outcomes',
    },
    bloom: {
      title: 'Bloom levels',
      done: 'Every outcome has a level',
      todo: `${bloomed} of ${course.cos.length} outcomes have a confirmed level`,
      action: 'Confirm levels',
    },
    mapping: {
      title: 'CO–PO mapping',
      done: 'Every outcome is mapped',
      todo: `${mapped} of ${course.cos.length} outcomes mapped to PO or PSO`,
      action: 'Map outcomes',
    },
    syllabus: {
      title: 'Syllabus',
      done: [plural(course.modules.length, 'module'), course.syllabusFileKey ? 'PDF' : null]
        .filter(Boolean)
        .join(' + '),
      todo: 'Modules with their topics and hours',
      action: 'Add syllabus',
    },
    books: {
      title: 'Books',
      done: plural(books, 'book'),
      todo: 'Textbooks and references',
      action: 'Add books',
    },
    sessions: {
      title: 'Session plan',
      done: plural(course.sessionPlan.length, 'session'),
      todo: 'One line per class; teachers start their calendars from it',
      action: 'Add sessions',
    },
  };
  const steps: ChecklistStep[] = course.readiness.map(({ key, done }) => {
    const canDo = key === 'coordinator' ? course.canAssign : course.canEdit;
    const early = course.cos.length === 0 && (key === 'bloom' || key === 'mapping');
    return {
      title: step[key].title,
      detail: done ? step[key].done : step[key].todo,
      done,
      href: canDo && !early ? EDITOR[key] : null,
      action: step[key].action,
      waiting:
        key === 'coordinator'
          ? 'An administrator assigns it'
          : canDo
            ? 'After the outcomes'
            : 'Waiting for the course coordinator',
    };
  });
  return (
    <Checklist
      icon={<PageIcon name="overview" className="size-8" />}
      title="Course readiness"
      readyTitle="This course is complete"
      steps={steps}
      hint={course.canEdit ? 'Each step opens the place where it is done.' : undefined}
    />
  );
}

function SessionPlan({ course }: { course: CatalogCourse }) {
  return (
    <Section
      icon={<PageIcon name="session" className="size-8" />}
      title="Session plan"
      description="The classes in order. A teacher fills a class's calendar from it by choosing the first date and the weekdays."
      action={
        course.canEdit && (
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                Edit
              </Button>
            }
            openParam="sessions"
            size="wide"
            icon={<PageIcon name="session" className="size-8" />}
            title="Session plan"
            description="The sessions in order, each a theory, practice or project session."
            action={saveSessionPlan}
            submitLabel="Save session plan"
            successMessage="Saved."
          >
            <input type="hidden" name="courseId" value={course.id} />
            <ListEditor
              name="sessions"
              label="Sessions"
              noun="session"
              initial={course.sessionPlan.map((s) => ({ text: s.topic, kind: s.kind }))}
              kinds={SESSION_KIND_CHOICES}
              max={CATALOG_LIMITS.sessions}
              maxLength={CATALOG_LIMITS.sessionTopic}
            />
          </FormDialog>
        )
      }
    >
      {course.sessionPlan.length === 0 ? (
        <EmptyState icon={<PageIcon name="session" className="size-8" />} text="No sessions yet." />
      ) : (
        <ol className="grid gap-x-8 gap-y-1.5 text-sm lg:grid-cols-2">
          {course.sessionPlan.map((s, i) => (
            <li key={i} className="flex items-baseline gap-3">
              <span className="text-muted-foreground w-7 shrink-0 text-right text-xs tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1">{s.topic}</span>
              {s.kind !== 'theory' && <Badge variant="outline">{wordLabel(s.kind)}</Badge>}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function Programmes({ course }: { course: CatalogCourse }) {
  return (
    <Section
      icon={<PageIcon name="programmes" className="size-8" />}
      title="Used in programmes"
      description="The programmes whose curriculum lists this course."
    >
      {course.programmes.length === 0 ? (
        <EmptyState
          icon={<PageIcon name="programmes" className="size-8" />}
          text="No programme lists this course yet."
        />
      ) : (
        <ul className="surface grid gap-2 p-4 text-sm">
          {course.programmes.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2">
              {course.linksProgrammes ? (
                <Link href={`/structure/programmes/${p.id}`} className="font-medium hover:underline">
                  {p.code} · {p.name}
                </Link>
              ) : (
                <span className="font-medium">
                  {p.code} · {p.name}
                </span>
              )}
              <span className="text-muted-foreground">{p.basket ?? 'No basket'}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function CoordinatorDialog({ course }: { course: CatalogCourse }) {
  const { coordinator } = course;
  return (
    <FormDialog
      trigger={<Button variant="outline">{coordinator ? 'Change coordinator' : 'Assign coordinator'}</Button>}
      icon={<PageIcon name="profile" className="size-8" />}
      title="Course coordinator"
      description="The teacher who keeps this course's outcomes, mapping, syllabus and sessions up to date."
      openParam="coordinator"
      action={setCoordinator}
      submitLabel="Save coordinator"
      successMessage="Coordinator saved."
    >
      <input type="hidden" name="courseId" value={course.id} />
      <PeoplePicker
        name="coordinatorId"
        label="Coordinator"
        hint="With nobody chosen, only administrators can edit the course."
        initial={
          coordinator ? [{ id: coordinator.id, name: coordinator.name, detail: 'Coordinator now', staff: true }] : []
        }
        max={1}
        scope="heir"
        placeholder="Search by name or e-mail"
      />
    </FormDialog>
  );
}
