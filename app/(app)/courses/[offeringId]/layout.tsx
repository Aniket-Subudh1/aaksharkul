import type { ReactNode } from 'react';
import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import { EyeIcon, ImageIcon } from '@phosphor-icons/react/ssr';
import { clearOfferingCover, setOfferingCover } from '../actions';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { CourseCover } from '@/components/course-cover';
import { FileUpload } from '@/components/file-upload';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { TabNav } from '@/components/tab-nav';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { getClassroom, type Classroom } from '@/lib/data/classroom';
import { creditTotal, formatCredits } from '@/lib/domain/catalog';
import { tabOn } from '@/lib/domain/modules';
import { wordsFor } from '@/lib/domain/words';
import { formatDuration, initials, statusTone } from '@/lib/format';
import type { CourseTab } from '@/lib/schemas/modules';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Design "Frame A" (chosen by Aniket from three mock-ups, 17 Oct 2026): a cover strip with the course's title,
// teachers and stat chips, the same on every tab, then the tabs.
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
  const all: [CourseTab, { href: string; label: string; icon: ReactNode }, boolean][] = [
    ['overview', { href: base, label: 'Overview', icon: mark('overview') }, true],
    ['content', { href: `${base}/content`, label: 'Lessons', icon: mark('lessons') }, true],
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
    ['people', { href: `${base}/people`, label: words.peoplePage, icon: mark('people') }, !learn && !build],
  ];
  const modules = viewer.workspace?.modules ?? [];
  const tabs = all.flatMap(([key, tab, shown]) => (shown && tabOn(key, modules) ? [tab] : []));
  return (
    <>
      <header className="mb-5 flex flex-col gap-4 sm:flex-row">
        <CourseCover
          code={classroom.code}
          coverKey={classroom.coverKey}
          className="h-24 shrink-0 rounded-sm px-3 py-2.5 sm:h-[5.5rem] sm:w-40"
        >
          <span className="relative text-sm font-semibold tracking-tight">{classroom.code}</span>
        </CourseCover>
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid min-w-0 gap-1.5">
              {structure && (
                <p className="text-muted-foreground text-xs">
                  {[classroom.code, classroom.termName, classroom.section && `Section ${classroom.section}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              <h1 className="font-display text-xl leading-tight text-balance sm:text-[1.375rem]">
                {classroom.courseTitle}
              </h1>
              <div className="text-muted-foreground flex flex-wrap items-center gap-2.5 text-[0.8125rem]">
                {classroom.faculty.length > 0 ? (
                  classroom.faculty.map(({ id, name }) => (
                    <span key={id} className="inline-flex items-center gap-1.5">
                      <Avatar className="size-5">
                        <AvatarFallback className="bg-primary/10 text-primary text-[0.5625rem] font-semibold">
                          {initials(name)}
                        </AvatarFallback>
                      </Avatar>
                      {name}
                    </span>
                  ))
                ) : (
                  <span>{words.noTeacher}</span>
                )}
                <Badge variant={statusTone(classroom.status)} className="capitalize">
                  {classroom.status}
                </Badge>
              </div>
            </div>
            {classroom.canTeach && <CoverDialog classroom={classroom} />}
          </div>
          <Chips classroom={classroom} structure={structure} />
        </div>
      </header>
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
      <TabNav tabs={tabs} />
    </>
  );
}

function Chips({ classroom, structure }: { classroom: Classroom; structure: boolean }) {
  const { stats } = classroom;
  const credits = creditTotal(classroom.credits);
  const chips = [
    { icon: <PageIcon name="modules" className="size-3.5" />, text: plural(stats.modules, 'module') },
    { icon: <PageIcon name="lessons" className="size-3.5" />, text: plural(stats.lessons, 'lesson') },
    ...(stats.videoSec > 0
      ? [{ icon: <PageIcon name="session" className="size-3.5" />, text: `${formatDuration(stats.videoSec)} of video` }]
      : []),
    ...(classroom.access === 'learn' || classroom.access === 'build'
      ? []
      : [{ icon: <PageIcon name="students" className="size-3.5" />, text: plural(stats.students, 'student') }]),
    ...(structure
      ? [
          {
            icon: <PageIcon name="credits" className="size-3.5" />,
            text: credits > 0 ? `${plural(credits, 'credit')} · ${formatCredits(classroom.credits)}` : 'Non-credit',
          },
        ]
      : []),
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {chips.map((chip) => (
        <li key={chip.text} className="text-muted-foreground inline-flex items-center gap-1.5 text-xs [&_svg]:size-3.5">
          {chip.icon}
          {chip.text}
        </li>
      ))}
    </ul>
  );
}

function CoverDialog({ classroom }: { classroom: Classroom }) {
  return (
    <FormDialog
      openParam="cover"
      trigger={
        <Button variant="outline" size="sm" className="print:hidden">
          <ImageIcon /> {classroom.coverKey ? 'Change cover' : 'Add a cover'}
        </Button>
      }
      icon={<PageIcon name="cover" className="size-8" />}
      title="Course cover"
      description="Shown on this class’s course card and at the top of every tab. It is cropped to a wide strip before it uploads."
      action={setOfferingCover}
      submitLabel="Use this picture"
      successMessage="Cover saved."
      preface={
        classroom.coverKey && (
          <ActionForm
            action={clearOfferingCover}
            submitLabel="Remove the picture"
            submitVariant="outline"
            submitSize="sm"
          >
            <input type="hidden" name="offeringId" value={classroom.id} />
          </ActionForm>
        )
      }
    >
      <input type="hidden" name="offeringId" value={classroom.id} />
      <FileUpload name="cover" purpose="offering-cover" contextId={classroom.id} required />
      <FieldErrors name="cover[]" />
    </FormDialog>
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
