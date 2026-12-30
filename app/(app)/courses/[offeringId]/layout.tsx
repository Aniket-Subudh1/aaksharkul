import type { ReactNode } from 'react';
import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import { EyeIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react/ssr';
import { clearOfferingCover, publishCourse } from '../actions';
import { CourseBanner } from './course-banner';
import { CourseCover } from '@/components/course-cover';
import { FormDialog } from '@/components/form-dialog';
import { LessonUploads } from '@/components/lesson-uploads';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { WorkspaceTile } from '@/components/school-art';
import { TabNav } from '@/components/tab-nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cn } from '@/lib/cn';
import { getClassroom, type Classroom } from '@/lib/data/classroom';
import { creditTotal, formatCredits } from '@/lib/domain/catalog';
import { courseChecklist } from '@/lib/domain/course-checklist';
import { tabOn } from '@/lib/domain/modules';
import { wordsFor } from '@/lib/domain/words';
import { CLASS_STATUS, COURSE_STATUS, formatDuration, statusTone } from '@/lib/format';
import type { CourseTab } from '@/lib/schemas/modules';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

// Approved by Aniket on 18 Dec 2026: one card with the cover across the top on the Overview, the workspace's logo over its
// edge, the course's title and facts, what is left before it can be published, and the tabs at its foot.
async function ClassroomHeader({ params }: { params: LayoutProps<'/courses/[offeringId]'>['params'] }) {
  'use cache: private';
  cacheLife('screen');
  const classroom = await getClassroom((await params).offeringId);
  const viewer = await requireViewer('member');
  const structure = viewerHas(viewer, 'structure');
  const words = wordsFor(viewer.workspace?.kind ?? 'university');
  const base = `/courses/${classroom.id}`;
  const learn = classroom.access === 'learn';
  const mark = (name: PageIconName) => <PageIcon name={name} className="size-4" />;
  const build = classroom.access === 'build';
  const credit = classroom.category === 'ugc';
  // Each tab with whether this course and this viewer have one; its module decides the rest (M20, SMP-01).
  const all: [CourseTab, { href: string; label: string; icon: ReactNode; count?: number }, boolean][] = [
    ['overview', { href: base, label: 'Overview', icon: mark('overview') }, true],
    [
      'content',
      {
        href: `${base}/content`,
        label: 'Lessons',
        icon: mark('lessons'),
        count: learn ? undefined : classroom.stats.lessons,
      },
      true,
    ],
    ['plan', { href: `${base}/plan`, label: 'Course plan', icon: mark('plan') }, !build],
    ['live', { href: `${base}/live`, label: 'Live', icon: mark('live') }, !build],
    ['syllabus', { href: `${base}/syllabus`, label: 'Syllabus', icon: mark('books') }, !build],
    // A non-credit course has no outcomes.
    ['outcomes', { href: `${base}/outcomes`, label: 'Outcomes', icon: mark('outcomes') }, credit && !build],
    ['assessments', { href: `${base}/assessments`, label: 'Assessments', icon: mark('evaluation') }, !build],
    // M04b (TP-05): the course's question bank, for whoever teaches, oversees or builds it.
    ['bank', { href: `${base}/bank`, label: 'Question bank', icon: mark('bank') }, !learn],
    // REC-01, REC-02: learning records for theory, lab records for practice.
    [
      'records',
      { href: `${base}/records`, label: 'Records', icon: mark('records') },
      credit && !build && (classroom.credits.theory > 0 || classroom.credits.practice > 0),
    ],
    // M06 (CE-09, DSH-02): internal marks, for a credit course.
    ['marks', { href: `${base}/marks`, label: 'Marks', icon: mark('marks') }, credit && !build],
    // M07 (PRJ-01): the class's teams, for a course with project credits.
    [
      'projects',
      { href: `${base}/projects`, label: 'Projects', icon: mark('projects') },
      credit && !build && classroom.credits.project > 0,
    ],
    [
      'people',
      { href: `${base}/people`, label: words.peoplePage, icon: mark('people'), count: classroom.stats.students },
      !learn && !build,
    ],
    // M21 (STO-01): the page that sells the course, for whoever teaches it and may sell.
    [
      'selling',
      { href: `${base}/selling`, label: 'Selling', icon: mark('baskets') },
      classroom.canTeach && viewer.permissions.has('store.manage'),
    ],
  ];
  const modules = viewer.workspace?.modules ?? [];
  const tabs = all.flatMap(([key, tab, shown]) => (shown && tabOn(key, modules) ? [tab] : []));
  const { stats, faculty, canTeach } = classroom;
  const simple = !structure;
  const publishing = simple && canTeach && classroom.status === 'draft';
  const teachers = faculty.map((f) => f.name);
  // Someone who teaches a course alone knows who teaches it.
  const alone = faculty.length === 1 && faculty[0]?.id === viewer.id;
  // M23: whoever looks after a batch sees which one this is; its students see their course.
  const batches = simple && !learn && viewerHas(viewer, 'batches');
  const name = batches ? classroom.title : classroom.courseTitle;
  const facts = [
    ...(batches ? [classroom.courseTitle] : []),
    // M24: "BTCSE 2026–30 A" tells one class of a course from another.
    ...(structure
      ? [classroom.code, [classroom.batch, classroom.section].filter(Boolean).join(' '), classroom.termName]
      : []),
    ...(alone ? [] : [teachers.length > 0 ? teachers.join(', ') : words.noTeacher]),
    ...(structure || stats.modules > 1 ? [plural(stats.modules, 'module')] : []),
    stats.lessons > stats.quizzes ? plural(stats.lessons - stats.quizzes, 'lesson') : 'No lessons yet',
    ...(stats.quizzes > 0 ? [plural(stats.quizzes, 'quiz', 'quizzes')] : []),
    ...(stats.videoSec > 0 ? [`${formatDuration(stats.videoSec)} of video`] : []),
    ...(learn || build ? [] : [stats.students > 0 ? plural(stats.students, 'student') : 'No students yet']),
    ...(structure ? [creditLine(classroom)] : []),
  ].filter(Boolean);
  const menu: RowMenuItem[] = canTeach
    ? [
        {
          kind: 'link' as const,
          label: 'See it as a student',
          href: `${base}/preview`,
          icon: <EyeIcon />,
          newTab: true,
        },
        ...(simple
          ? [
              {
                kind: 'link' as const,
                label: batches ? 'Rename the course' : 'Rename',
                href: `${base}?new=rename`,
                icon: <PencilSimpleIcon />,
              },
            ]
          : []),
        ...(classroom.coverKey
          ? [
              {
                kind: 'action' as const,
                label: 'Remove the cover photo',
                icon: <TrashIcon />,
                action: clearOfferingCover,
                fields: { offeringId: classroom.id },
              },
            ]
          : []),
      ]
    : [];
  return (
    <>
      <section className="group surface mb-5 lg:mb-6">
        <CourseBanner
          key={classroom.coverKey ?? 'none'}
          offeringId={classroom.id}
          label={canTeach ? (classroom.coverKey ? 'Change cover' : 'Add a cover photo') : null}
        >
          {simple && canTeach && !classroom.coverKey && classroom.status === 'draft' ? (
            <span className="bg-brand-soft text-brand-ink flex size-full items-center justify-center gap-2.5 pb-4 text-[0.9375rem]">
              <PageIcon name="cover" className="size-6.5 max-sm:hidden" />
              <span className="max-sm:hidden">Drop a wide photo here, or add one</span>
            </span>
          ) : (
            <CourseCover
              code={classroom.code}
              title={classroom.courseTitle}
              coverKey={classroom.coverKey}
              className="size-full"
            />
          )}
        </CourseBanner>
        <div className="grid gap-2 px-4 pt-3.5 sm:px-5">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-3 sm:items-center">
            <WorkspaceTile
              kind={viewer.workspace?.kind ?? 'university'}
              logoKey={viewer.workspace?.logoKey}
              className="ring-card relative size-13 rounded-2xl ring-4 group-has-data-banner:-mt-9 group-has-data-banner:size-19 sm:group-has-data-banner:-mt-12 sm:group-has-data-banner:size-21"
            />
            <div className="min-w-0 flex-1 basis-40 sm:basis-56">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="font-display text-xl leading-tight text-balance sm:text-[1.375rem]">{name}</h1>
                {(!learn || classroom.status === 'completed') && (
                  <Badge variant={statusTone(classroom.status)} className="normal-case">
                    {(structure ? CLASS_STATUS : COURSE_STATUS)[classroom.status]}
                  </Badge>
                )}
              </div>
              <p className="text-muted-foreground mt-1 text-sm max-sm:line-clamp-2">{facts.join(' · ')}</p>
            </div>
            <div className={cn('flex items-center gap-2 print:hidden', publishing && 'max-sm:w-full')}>
              {publishing && <PublishBar classroom={classroom} />}
              {menu.length > 0 && <RowMenu label={name} items={menu} />}
            </div>
          </div>
          <TabNav tabs={tabs} inCard />
        </div>
      </section>
      {!learn && classroom.access !== 'oversee' && <LessonUploads offeringId={classroom.id} />}
      {classroom.access === 'oversee' && !classroom.canTeach && (
        <p className="text-muted-foreground mb-4 flex items-center gap-2 text-[0.8125rem]">
          <EyeIcon className="size-4 shrink-0" />
          You are overseeing this {words.run}. Its teachers make the changes.
        </p>
      )}
      {classroom.access === 'assist' && (
        <p className="text-muted-foreground mb-4 flex items-center gap-2 text-[0.8125rem]">
          <EyeIcon className="size-4 shrink-0" />
          You are a teaching assistant: lessons, live classes, assessments and projects are yours to run. Enrolment, the
          course plan, rubric marks and publishing results stay with the teachers.
        </p>
      )}
    </>
  );
}

const creditLine = ({ credits }: Classroom) =>
  creditTotal(credits) > 0 ? `${plural(creditTotal(credits), 'credit')} · ${formatCredits(credits)}` : 'Non-credit';

// What a course still needs, beside the button that publishes it: on every tab, so it is there when the last thing is
// done (Aniket, 18 Dec 2026). The button wakes up when nothing is missing; the server checks the same rule.
function PublishBar({ classroom }: { classroom: Classroom }) {
  const { published, drafts, students } = classroom.stats;
  const { steps, missing, canPublish } = courseChecklist({
    published,
    drafts,
    activeStudents: students,
    status: classroom.status,
  });
  const needed = steps.filter((step) => step.required && step.key !== 'publish');
  const done = needed.length - missing.length;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3.5">
      <div className="grid min-w-32 flex-1 gap-1.5">
        <p id="publish-needs" className="text-sm leading-tight whitespace-nowrap">
          <b className="font-semibold">{canPublish ? 'Ready to publish' : `${done} of ${needed.length}`}</b>
          {missing.includes('lesson') && <span className="text-muted-foreground"> · add a lesson</span>}
        </p>
        <span aria-hidden="true" className="flex gap-1">
          {needed.map((step, i) => (
            <i key={step.key} className={cn('h-1.25 flex-1 rounded-full', i < done ? 'bg-brand' : 'bg-input')} />
          ))}
        </span>
      </div>
      {canPublish ? (
        <FormDialog
          trigger={<Button>Publish course</Button>}
          icon={<PageIcon name="course" className="size-8" />}
          title={`Publish “${classroom.courseTitle}”?`}
          description={`${drafts > 0 ? `${plural(drafts, 'lesson goes', 'lessons go')} live with it. ` : ''}Students you add, and anyone with the join link, can then open it. You can keep adding lessons.`}
          action={publishCourse}
          submitLabel="Publish course"
          successMessage="Published. Your students can open it."
        >
          <input type="hidden" name="offeringId" value={classroom.id} />
        </FormDialog>
      ) : (
        <Button disabled aria-describedby="publish-needs" className="bg-input text-foreground/75 disabled:opacity-100">
          Publish course
        </Button>
      )}
    </div>
  );
}

export default function ClassroomLayout({ children, params }: LayoutProps<'/courses/[offeringId]'>) {
  return (
    <>
      <Preload>
        <ClassroomHeader params={params} />
      </Preload>
      {children}
    </>
  );
}
