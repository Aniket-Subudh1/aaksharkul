import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowRightIcon,
  DownloadSimpleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  VideoCameraIcon,
} from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { renameCourse } from '../actions';
import { BatchCard } from './batch-card';
import { deleteAnnouncement, postAnnouncement, restoreAnnouncement } from './actions';
import { answerQuestion } from './content/actions';
import { answerSurvey } from './outcomes/actions';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { Sparkline, StatTile } from '@/components/charts';
import { Checklist } from '@/components/checklist';
import { BloomChip } from '@/components/bloom-chip';
import { CopyButton } from '@/components/copy-button';
import { PageNav } from '@/components/data-table';
import { DateTile } from '@/components/date-tile';
import { FormDialog } from '@/components/form-dialog';
import { LessonThumb } from '@/components/lesson-thumb';
import { LinkSpinner } from '@/components/link-spinner';
import { NewLink } from '@/components/new-link';
import { PageIcon } from '@/components/page-icon';
import { ProgressRing } from '@/components/progress-ring';
import { RichTextEditor } from '@/components/rich-text-editor';
import { RichTextView } from '@/components/rich-text-view';
import { RowMenu } from '@/components/row-menu';
import { Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { SurveySteps } from '@/components/survey-steps';
import { Badge } from '@/components/ui/badge';
import { RateCourse } from '@/components/rate-course';
import { Stars } from '@/components/review';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { keeps } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cn } from '@/lib/cn';
import { listAnnouncements, type AnnouncementRow } from '@/lib/data/announcements';
import { getContent, getMyProgress, type ContentModule, type LearnerProgress } from '@/lib/data/content';
import { getMyCourseExtras } from '@/lib/data/purchases';
import { getOfferingCourse, type OfferingCourse } from '@/lib/data/courses';
import {
  getClassProgress,
  getClassroom,
  getCourseChecklist,
  getCourseNumbers,
  getCourseSetup,
  getNextUp,
  type ClassProgress,
  type Classroom,
  type CourseNumbers,
  type CourseSetup,
  type NextUp,
} from '@/lib/data/classroom';
import { getJoinLink } from '@/lib/data/join';
import { listWaitingQuestions } from '@/lib/data/lesson-questions';
import { getRunFacts } from '@/lib/data/runs';
import { getMySurvey, type MySurvey } from '@/lib/data/surveys';
import type { ReadinessKey } from '@/lib/domain/catalog';
import type { CourseChecklist } from '@/lib/domain/course-checklist';
import { plainText } from '@/lib/domain/rich-text';
import { formatDate, formatDateTime, formatDuration, formatPct, formatTime } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Course overview' };

const Search = z.object({
  new: z.string().max(20).optional().catch(undefined),
  announcements: z.literal('1').optional().catch(undefined),
  // A notice in the bell opens the panel on its own post.
  announcement: objectId.optional().catch(undefined),
  // The questions waiting for an answer, in a panel.
  questions: z.literal('1').optional().catch(undefined),
  page: pageParam.catch(1),
});

export default function OverviewPage({ params, searchParams }: PageProps<'/courses/[offeringId]'>) {
  return <Overview params={params} searchParams={searchParams} />;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A few cards that each lead somewhere, instead of one long page. With the academic structure the teacher has the
// university's checklist, the course plan and the outcomes; without it (M20) what a course made from its title needs,
// its numbers once it is published, its announcements and its join link (mock-ups approved 18 Dec 2026).
async function Overview({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]'>['params'];
  searchParams: PageProps<'/courses/[offeringId]'>['searchParams'];
}) {
  await connection();
  const { offeringId } = await params;
  const { new: open, announcements, announcement, questions, page } = Search.parse(await searchParams);
  const viewer = await requireViewer('member');
  const classroom = await getClassroom(offeringId);
  const { access, canTeach, status } = classroom;
  const structure = viewerHas(viewer, 'structure');
  const learner = access === 'learn';
  const draft = status === 'draft';
  // Whoever only builds the course's lessons is told nothing of its people, its announcements included.
  const build = access === 'build';
  const panel = Boolean(announcements || announcement) && !build;
  const batches = !structure && viewerHas(viewer, 'batches');
  // M23: whoever fills the run, which its keeper does beside its teachers.
  const keeper = !structure && (await keeps(viewer, offeringId));
  const answers = (canTeach || access === 'assist') && !build && !draft;
  const [
    course,
    setup,
    progress,
    nextUp,
    cls,
    checklist,
    numbers,
    content,
    link,
    posts,
    all,
    waiting,
    extras,
    run,
    survey,
  ] = await Promise.all([
    structure ? getOfferingCourse(offeringId) : null,
    structure ? getCourseSetup(offeringId) : null,
    getMyProgress(offeringId),
    !build && (structure || viewerHas(viewer, 'live')) ? getNextUp(offeringId) : null,
    structure && !build ? getClassProgress(offeringId) : null,
    !structure && draft && canTeach ? getCourseChecklist(offeringId) : null,
    !structure && !draft && !learner && !build ? getCourseNumbers(offeringId) : null,
    !structure && !learner ? getContent(offeringId) : null,
    keeper ? getJoinLink(offeringId) : null,
    build || draft ? null : listAnnouncements(offeringId, { page: 1, size: SHOWN }),
    panel ? listAnnouncements(offeringId, { page, size: pageSize }) : null,
    answers ? listWaitingQuestions(offeringId, questions ? page : 1) : null,
    // M21: a learner's certificate, their rating, and whether the access they paid for has run out. The enrolment
    // is the one the access check has read; an order is looked for only where one gave them the course.
    learner ? getMyCourseExtras(viewer.id, offeringId) : null,
    batches && !learner && !build ? getRunFacts(offeringId) : null,
    learner && viewerHas(viewer, 'outcomes') ? getMySurvey(offeringId) : null,
  ]);
  const base = `/courses/${offeringId}`;
  return (
    <>
      {numbers && <Numbers numbers={numbers} />}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          {extras?.ended && <AccessEnded at={extras.ended} again={extras.again} />}
          {progress?.finishedAt && <Finished at={progress.finishedAt} certificate={extras?.certificate ?? null} />}
          {survey && <SurveyCard survey={survey} offeringId={offeringId} />}
          {learner && progress && !extras?.ended && <Resume progress={progress} base={base} />}
          {learner && progress && progress.published > 0 && <MyProgress progress={progress} structure={structure} />}
          {extras?.rating && viewerHas(viewer, 'store') && (
            <MyRating rating={extras.rating} title={classroom.courseTitle} />
          )}
          {checklist && <Ready checklist={checklist} classroom={classroom} base={base} />}
          {setup && course && <Setup setup={setup} base={base} canTeach={canTeach} course={course} />}
          {posts && (
            <Announcements
              posts={posts}
              base={base}
              offeringId={offeringId}
              canPost={canTeach || access === 'assist'}
              quiet={Boolean(setup)}
            />
          )}
          {cls && <ClassCard cls={cls} live={viewerHas(viewer, 'live')} />}
        </div>
        {/* A class live now comes first on a phone, with the way into it. */}
        <div className={cn('grid min-w-0 gap-4', nextUp?.live?.status === 'live' && 'max-lg:order-first')}>
          {run && <BatchCard run={run} link={link} faculty={classroom.faculty} />}
          {nextUp && (
            <UpNextCard nextUp={nextUp} base={base} learner={learner} canTeach={canTeach} structure={structure} />
          )}
          {waiting && waiting.total > 0 && (
            <section className="surface flex flex-wrap items-center gap-3 p-5">
              <PageIcon name="notifications" className="size-9" />
              <p className="min-w-0 flex-1 text-[0.9375rem] font-semibold">
                {waiting.total === 1 ? '1 question waits' : `${waiting.total} questions wait`} for an answer
              </p>
              <Button asChild size="sm">
                <Link href={`${base}?questions=1`} scroll={false}>
                  Answer
                </Link>
              </Button>
            </section>
          )}
          {content && <FirstModule modules={content.modules} base={base} />}
          {!run && link?.url && <JoinCard url={link.url} open={link.open} draft={link.draft} base={base} />}
          {course && course.mode === 'credit' && viewerHas(viewer, 'outcomes') && (
            <WhatYoullLearn course={course} learner={learner} base={base} />
          )}
        </div>
      </div>
      {open === 'rename' && canTeach && !structure && (
        <FormDialog
          key={open}
          openParam="rename"
          icon={<PageIcon name="course" className="size-8" />}
          title="Course name"
          action={renameCourse}
          submitLabel="Save changes"
          successMessage="Saved."
        >
          <input type="hidden" name="offeringId" value={offeringId} />
          <Field name="title" label="Course title">
            <Input name="title" required minLength={3} maxLength={160} defaultValue={classroom.courseTitle} />
          </Field>
        </FormDialog>
      )}
      {questions && waiting && (
        <SidePanel title="Questions" description="Waiting for an answer, the oldest first." closeHref={base}>
          {waiting.rows.length === 0 && <p className="text-muted-foreground text-sm">Every question is answered.</p>}
          {waiting.rows.map((q) => (
            <article key={q.id} className="grid gap-2 border-b pb-5 last:border-0">
              <p className="text-muted-foreground text-[0.8125rem]">
                {q.asker} ·{' '}
                <Link href={`${base}/content/${q.lessonId}`} className="text-brand-ink font-medium hover:underline">
                  {q.lesson}
                </Link>{' '}
                · {formatDateTime(q.createdAt)}
              </p>
              <p className="text-[0.9375rem] whitespace-pre-line">{q.text}</p>
              <ActionForm action={answerQuestion} submitLabel="Answer" submitSize="sm" successMessage="Answered.">
                <input type="hidden" name="questionId" value={q.id} />
                <Field name="text" label="Your answer">
                  <Textarea name="text" required maxLength={2000} rows={3} />
                </Field>
              </ActionForm>
            </article>
          ))}
          {waiting.total > waiting.rows.length && (
            <PageNav
              shown={waiting.rows.length}
              total={waiting.total}
              page={page}
              pageSize={10}
              query={{ questions: '1' }}
              path={base}
            />
          )}
        </SidePanel>
      )}
      {all && (
        <SidePanel title="Announcements" description={classroom.courseTitle} closeHref={base}>
          {all.rows.length === 0 && <p className="text-muted-foreground text-sm">No announcements yet.</p>}
          {all.rows.map((post) => (
            <article
              key={post.id}
              className={cn(
                'grid gap-2 border-b pb-5 last:border-0',
                post.id === announcement && 'bg-muted rounded-xl p-4',
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-semibold">{post.title}</h3>
                {post.canDelete && <PostMenu post={post} />}
              </div>
              <p className="text-muted-foreground text-sm">
                {post.author} · {formatDateTime(post.createdAt)}
              </p>
              {post.body && <RichTextView doc={post.body} />}
            </article>
          ))}
          {all.total > pageSize && (
            <PageNav
              shown={all.rows.length}
              total={all.total}
              page={page}
              pageSize={pageSize}
              query={{ announcements: '1' }}
              path={base}
            />
          )}
        </SidePanel>
      )}
    </>
  );
}

// How many announcements the Overview shows before "See all".
const SHOWN = 3;

// A published course's numbers: Swaraloka's tiles (approved 15 Dec 2026), two to a row on a phone.
function Numbers({ numbers: n }: { numbers: CourseNumbers }) {
  const share = (part: number) => (
    <span className="text-muted-foreground text-sm">
      {formatPct(n.students === 0 ? 0 : Math.round((100 * part) / n.students))}
    </span>
  );
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 max-lg:[&>*:first-child]:col-span-2">
      <StatTile
        label="Students"
        value={n.students.toLocaleString('en-IN')}
        change={n.joinedThisWeek > 0 ? `+${n.joinedThisWeek.toLocaleString('en-IN')} this week` : undefined}
        trend={<Sparkline values={n.weeks} label="Students at the end of each of the last 12 weeks" />}
      />
      <StatTile
        label="Learned this week"
        value={n.learnedThisWeek.toLocaleString('en-IN')}
        trend={share(n.learnedThisWeek)}
      />
      <StatTile label="Finished the course" value={n.finished.toLocaleString('en-IN')} trend={share(n.finished)} />
    </div>
  );
}

// What a course made from its title needs; publishing it is at the top of every tab.
function Ready({ checklist, classroom, base }: { checklist: CourseChecklist; classroom: Classroom; base: string }) {
  const done = checklist.steps.find((step) => step.key === 'lesson')?.done ?? false;
  return (
    <Checklist
      title="Get your course ready"
      readyTitle="Get your course ready"
      line={
        checklist.canPublish
          ? 'All done. Publish it when you like, from the top of the page.'
          : 'One thing left. Students see nothing until you publish.'
      }
      steps={[
        {
          title: 'Name your course',
          detail: classroom.courseTitle,
          done: true,
          href: `${base}?new=rename`,
          action: 'Rename',
          again: 'Rename',
        },
        {
          title: 'Add a lesson',
          detail: done
            ? `${plural(classroom.stats.lessons, 'lesson')}, ready to go live with the course.`
            : 'A video, PDF notes, a link or a quiz.',
          done,
          href: `${base}/content${done ? '' : '?new=lesson-video'}`,
          action: 'Add a lesson',
          again: 'Add more',
        },
        // M21 (J1 step 1): where the course is sold, by whoever may sell it.
        ...checklist.steps.flatMap((step) =>
          step.key === 'price'
            ? [
                {
                  title: 'Set a price or make it free',
                  detail: 'What a learner pays, GST included.',
                  done: step.done,
                  href: `${base}/selling?new=page`,
                  action: 'Set a price',
                  again: 'Change',
                },
              ]
            : step.key === 'summary'
              ? [
                  {
                    title: 'Write a short summary (optional)',
                    detail: 'One or two sentences on the course’s page.',
                    done: step.done,
                    href: `${base}/selling?new=page`,
                    action: 'Write it',
                    again: 'Change',
                  },
                ]
              : step.key === 'previews'
                ? [
                    {
                      title: 'Choose free previews (optional)',
                      detail: 'A lesson anyone can watch before buying, from its menu on the Lessons tab.',
                      done: step.done,
                      href: `${base}/content`,
                      action: 'Open Lessons',
                      again: 'Open Lessons',
                    },
                  ]
                : step.key === 'sell'
                  ? [
                      {
                        title: 'Publish the course page',
                        detail: 'On the Selling tab, once the course itself is published.',
                        done: step.done,
                        href: `${base}/selling`,
                        action: 'Open Selling',
                        again: 'Open Selling',
                      },
                    ]
                  : [],
        ),
      ]}
    />
  );
}

// The course's first module with lessons, and the way to the rest.
function FirstModule({ modules, base }: { modules: ContentModule[]; base: string }) {
  const first = modules.find((m) => m.lessons.length > 0);
  if (!first) return null;
  const sec = first.lessons.reduce((sum, lesson) => sum + (lesson.durationSec ?? 0), 0);
  return (
    <Section
      icon={<PageIcon name="lessons" className="size-8" />}
      title={first.title}
      description={[plural(first.lessons.length, 'lesson'), sec > 0 && formatDuration(sec)].filter(Boolean).join(' · ')}
      action={
        <Link href={`${base}/content`} className="more-link">
          Open Lessons <ArrowRightIcon />
        </Link>
      }
    >
      <ul className="grid divide-y">
        {first.lessons.slice(0, 5).map((lesson) => (
          <li key={lesson.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
            <LessonThumb kind={lesson.kind} thumb={lesson.thumb} className="w-14" />
            <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{lesson.title}</span>
            {lesson.durationSec ? (
              <span className="text-muted-foreground text-sm tabular-nums">{formatDuration(lesson.durationSec)}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// The link in a tinted box with its button inside: Ishika's "Invite Modal UI" (Dribbble), approved 18 Dec 2026.
function JoinCard({ url, open, draft, base }: { url: string; open: boolean; draft: boolean; base: string }) {
  return (
    <Section
      icon={<PageIcon name="link" className="size-8" />}
      title="Join link"
      description={
        !open
          ? 'Turned off: nobody can join with it.'
          : draft
            ? 'It works once you publish the course.'
            : 'Anyone with this link can join the course.'
      }
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={`${base}/people?new=students`}>
            <PlusIcon /> Add students
          </Link>
        </Button>
      }
    >
      <div className="bg-muted ring-border flex items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3.5 ring-1">
        <span className="text-brand-ink min-w-0 flex-1 truncate text-sm font-medium">
          {url.replace('https://', '')}
        </span>
        <CopyButton value={url} label="Copy link" />
      </div>
    </Section>
  );
}

// Deleted at once, with the way back: the e-mail already sent stays sent.
function PostMenu({ post }: { post: AnnouncementRow }) {
  const fields = { announcementId: post.id };
  return (
    <RowMenu
      label={post.title}
      items={[
        {
          kind: 'action',
          label: 'Delete',
          icon: <TrashIcon />,
          destructive: true,
          action: deleteAnnouncement,
          fields,
          undo: { message: 'Announcement deleted.', action: restoreAnnouncement, fields },
        },
      ]}
    />
  );
}

function Announcements({
  posts,
  base,
  offeringId,
  canPost,
  quiet,
}: {
  posts: { rows: AnnouncementRow[]; total: number };
  base: string;
  offeringId: string;
  canPost: boolean;
  // Beside a checklist, whose next step is the page's main button.
  quiet: boolean;
}) {
  return (
    <Section
      icon={<PageIcon name="notifications" className="size-8" />}
      title="Announcements"
      description={canPost ? 'Students get it here and by e-mail.' : 'Notices from your teacher.'}
      action={
        canPost && (
          <FormDialog
            trigger={
              <Button size="sm" variant={quiet ? 'outline' : 'default'}>
                Post announcement
              </Button>
            }
            icon={<PageIcon name="notifications" className="size-8" />}
            title="Post an announcement"
            description="Every student of this course sees it here and gets it by e-mail."
            action={postAnnouncement}
            submitLabel="Post announcement"
            successMessage="Posted. Your students are being told."
          >
            <input type="hidden" name="offeringId" value={offeringId} />
            <Field name="title" label="Title">
              <Input name="title" required minLength={3} maxLength={120} autoComplete="off" />
            </Field>
            <div className="grid gap-2">
              <span className="text-sm font-medium">Message</span>
              <RichTextEditor name="body" label="Message" placeholder="Write the message…" />
              <FieldErrors name="body" />
            </div>
          </FormDialog>
        )
      }
    >
      {posts.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {canPost ? 'No announcements yet. Post one to tell every student at once.' : 'No announcements yet.'}
        </p>
      ) : (
        <ul className="grid divide-y">
          {posts.rows.map((post) => (
            <li key={post.id} className="flex items-start gap-2 py-3 first:pt-0 last:pb-0">
              <Link
                href={`${base}?announcement=${post.id}`}
                scroll={false}
                className="group grid min-w-0 flex-1 gap-0.5"
              >
                <span className="text-[0.9375rem] font-semibold group-hover:underline">{post.title}</span>
                <span className="text-muted-foreground line-clamp-2 text-sm">{plainText(post.body)}</span>
                <span className="text-muted-foreground mt-0.5 text-[0.8125rem]">
                  {post.author} · {formatDateTime(post.createdAt)}
                </span>
              </Link>
              {post.canDelete && <PostMenu post={post} />}
            </li>
          ))}
        </ul>
      )}
      {posts.total > posts.rows.length && (
        <Link href={`${base}?announcements=1`} scroll={false} className="more-link justify-self-start">
          See all {posts.total} announcements
        </Link>
      )}
    </Section>
  );
}

// M21 (STO-16): what was bought for a time has closed. What they did stays; the lessons and tests not yet taken open
// again when it is bought again, while it is on sale.
function AccessEnded({ at, again }: { at: Date; again: string | null }) {
  return (
    <section className="bg-brand-soft flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-2xl px-5 py-4">
      <PageIcon name="deadline" className="size-9" />
      <p className="min-w-0 flex-1 basis-56 text-[0.9375rem]">
        <b className="font-semibold">Your access ended on {formatDate(at)}.</b> Your results and certificate stay.
        Lessons and tests you had not taken are closed.
      </p>
      {again && (
        <Button asChild>
          <a href={again}>Buy again</a>
        </Button>
      )}
    </section>
  );
}

// M21 (STO-12, J11): where the workspace sells, the certificate of a finished course is downloaded here once made.
function Finished({ at, certificate }: { at: Date; certificate: string | null }) {
  return (
    <section className="bg-brand-soft flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-2xl px-5 py-4">
      <PageIcon name="trophy" className="size-9" />
      <p className="min-w-0 flex-1 basis-56 text-[0.9375rem] font-semibold">
        You finished this course on {formatDate(at)}.
      </p>
      {certificate && (
        <Button asChild>
          <a href={`/api/files/${certificate}`}>
            <DownloadSimpleIcon aria-hidden="true" />
            Download certificate
          </a>
        </Button>
      )}
    </section>
  );
}

// UNI-04: the survey at the end of a course, for as long as it can be answered.
function SurveyCard({ survey: { closesAt, answeredAt, cos }, offeringId }: { survey: MySurvey; offeringId: string }) {
  if (answeredAt) {
    return (
      <section className="surface flex items-center gap-3.5 px-5 py-4">
        <PageIcon name="complete" className="size-9" />
        <p className="text-[0.9375rem] font-semibold">
          Thank you. You answered the course survey on {formatDate(answeredAt)}.
        </p>
      </section>
    );
  }
  // It closes at midnight, when its last day ends.
  const lastDay = formatDate(new Date(closesAt.getTime() - 1));
  return (
    <section className="bg-brand-soft flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-2xl px-5 py-4">
      <PageIcon name="quiz" className="size-9" />
      <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
        <h2 className="text-[0.9375rem] font-semibold">How well did this course teach you?</h2>
        <p className="text-sm">
          {plural(cos.length, 'question')}, about a minute. Open until {lastDay}.
        </p>
      </div>
      <Button asChild className="max-sm:w-full">
        <NewLink href={`/courses/${offeringId}?new=survey`}>Answer the survey</NewLink>
      </Button>
      <FormDialog
        openParam="survey"
        icon={<PageIcon name="quiz" className="size-8" />}
        title="Course survey"
        description="Your teacher sees only the class’s averages, never your answers."
        steps={cos.length}
        action={answerSurvey}
        submitLabel="Send my answers"
        successMessage="Thank you. Your answers are in."
      >
        <input type="hidden" name="offeringId" value={offeringId} />
        <SurveySteps cos={cos} />
      </FormDialog>
    </section>
  );
}

// M21 (STO-11, J10): whoever bought the course rates it from its own page, once, and changes it here.
function MyRating({
  rating,
  title,
}: {
  rating: { ref: string; review: { rating: number; text: string; status: string } | null };
  title: string;
}) {
  const { review } = rating;
  return (
    <section className="surface flex flex-wrap items-center gap-x-3.5 gap-y-3 px-5 py-4">
      <p className="min-w-0 flex-1 basis-56 text-[0.9375rem]">
        {review ? (
          <>
            <span className="font-semibold">Your rating</span>{' '}
            <span className="inline-block align-[-0.125em]">
              <Stars rating={review.rating} className="size-4" />
            </span>
            {review.status === 'held' && <span className="text-muted-foreground"> · shown after a quick check</span>}
            {review.status === 'hidden' && (
              <span className="text-muted-foreground"> · not shown on the course’s page</span>
            )}
          </>
        ) : (
          'How is this course? Your rating helps other learners choose.'
        )}
      </p>
      {review?.status !== 'hidden' && (
        <RateCourse
          orderRef={rating.ref}
          title={title}
          review={review}
          trigger={<Button variant={review ? 'outline' : 'default'}>{review ? 'Edit' : 'Rate this course'}</Button>}
        />
      )}
    </section>
  );
}

// The teacher's path, in the order students need it. The catalogue course is kept by its coordinator (CRS-07), so a
// teacher who is not the coordinator waits for that step.
function Setup({
  setup,
  base,
  canTeach,
  course,
}: {
  setup: CourseSetup;
  base: string;
  canTeach: boolean;
  course: OfferingCourse;
}) {
  const ready = course.readiness.filter((step) => step.done).length;
  const link = (href: string) => (canTeach ? href : null);
  // The first missing part opens where it is done: the Syllabus and Outcomes tabs (M03b), or the catalogue page for
  // what only it holds (the coordinator, the course's session plan).
  const missing = course.readiness.find((step) => !step.done)?.key;
  const where: Record<ReadinessKey, string> = {
    coordinator: `/catalog/${course.id}`,
    objectives: `${base}/syllabus?new=objectives`,
    outcomes: `${base}/outcomes?new=co`,
    bloom: `${base}/outcomes?view=outcomes`,
    mapping: `${base}/outcomes?new=mapping`,
    syllabus: `${base}/syllabus?new=module`,
    books: `${base}/syllabus?new=books`,
    sessions: `/catalog/${course.id}?new=sessions`,
  };
  return (
    <Checklist
      icon={<PageIcon name="overview" className="size-8" />}
      title="Get this course ready"
      readyTitle="This course is ready"
      hint={canTeach ? 'Each step opens where it is done.' : undefined}
      steps={[
        {
          title: 'Catalogue course ready',
          done: ready === course.readiness.length,
          detail:
            ready === course.readiness.length
              ? 'Outcomes, syllabus and session plan are in place'
              : `${ready} of ${course.readiness.length} parts ready`,
          href: course.canEdit ? (missing ? where[missing] : `${base}/syllabus`) : null,
          action: 'Complete it',
          waiting: 'Waiting for the course coordinator',
        },
        {
          ...setup.plan,
          title: 'Write the course plan',
          detail: setup.plan.done ? setup.plan.detail : 'Describe how the course will run.',
          href: link(`${base}/plan`),
          action: 'Write plan',
        },
        {
          ...setup.calendar,
          title: 'Schedule the sessions',
          detail: setup.calendar.done ? setup.calendar.detail : 'Date each session, or start from the session plan.',
          href: link(`${base}/plan`),
          action: 'Add sessions',
        },
        {
          ...setup.published,
          title: 'Publish to students',
          detail: setup.published.done ? setup.published.detail : 'Students are notified and emailed the plan.',
          href: link(`${base}/plan`),
          action: 'Publish',
        },
        {
          ...setup.content,
          title: 'Add and publish lessons',
          detail: setup.content.done ? setup.content.detail : 'Upload lecture videos, PDF notes or links.',
          href: link(`${base}/content`),
          action: 'Add lessons',
        },
      ]}
    />
  );
}

function ClassCard({ cls, live }: { cls: ClassProgress; live: boolean }) {
  const tallest = Math.max(1, ...cls.buckets);
  const labels = ['Under 25%', '25–50%', '50–75%', '75% and more'];
  return (
    <Section
      fold
      icon={<PageIcon name="chart" className="size-8" />}
      title="How the class is doing"
      description={
        cls.published === 0
          ? 'Students appear here once lessons are published.'
          : `Share of the ${cls.published} published lessons each of ${cls.students} students has finished.`
      }
    >
      {cls.published > 0 && (
        <>
          <ol className="flex h-36 items-end gap-3 border-b px-1" aria-label="Students by lessons finished">
            {cls.buckets.map((count, i) => (
              <li key={labels[i]} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span className="text-xs font-semibold tabular-nums">{count}</span>
                <span
                  className="bg-primary w-full max-w-14 rounded-t-lg rounded-b-sm"
                  style={{ height: `${Math.max(4, (100 * count) / tallest)}%` }}
                />
                <span className="sr-only">
                  {count} students finished {labels[i]}
                </span>
              </li>
            ))}
          </ol>
          <div aria-hidden="true" className="text-muted-foreground -mt-3 flex gap-3 px-1 text-center text-xs">
            {labels.map((label) => (
              <span key={label} className="flex-1">
                {label}
              </span>
            ))}
          </div>
        </>
      )}
      <dl className={cn('grid gap-2', live ? 'grid-cols-3' : 'grid-cols-2')}>
        <Stat label="average finished" value={formatPct(Math.round(cls.averagePct))} />
        {live && (
          <Stat
            label="live attendance"
            value={cls.attendancePct === null ? '—' : formatPct(Math.round(cls.attendancePct))}
          />
        )}
        <Stat label="yet to finish a lesson" value={String(cls.notStarted)} />
      </dl>
    </Section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-muted/70 flex flex-col-reverse rounded-md px-3 py-2.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Resume({ progress, base }: { progress: LearnerProgress; base: string }) {
  const next = progress.next;
  if (!next) {
    return (
      <section className="surface flex items-center gap-4 p-5">
        <PageIcon name="lessons" className="size-12" />
        <p className="text-muted-foreground text-sm">
          {progress.published === 0
            ? 'Your teacher has not published any lessons yet. You will be notified when they do.'
            : 'You have finished every published lesson. Well done.'}
        </p>
      </section>
    );
  }
  const starting = progress.completed === 0 && next.progressPct === 0;
  return (
    <section className="surface flex flex-wrap items-center gap-4 p-3 sm:flex-nowrap sm:p-4">
      <LessonThumb kind={next.kind} thumb={next.thumb} className="w-full sm:w-56" />
      <div className="grid min-w-0 flex-1 gap-1.5">
        <p className="text-primary text-xs font-semibold">{starting ? 'Start here' : 'Continue where you left off'}</p>
        <h2 className="text-lg leading-snug font-semibold tracking-tight text-balance">{next.title}</h2>
        {next.progressPct > 0 && <Progress value={next.progressPct} className="bg-muted h-1.5" aria-label="Watched" />}
        <div className="mt-1">
          <Button asChild>
            <Link href={`${base}/content/${next.id}`}>
              <PlayIcon weight="fill" /> {starting ? 'Start' : 'Resume'}
              <LinkSpinner />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function MyProgress({ progress, structure }: { progress: LearnerProgress; structure: boolean }) {
  const pct = progress.published === 0 ? 0 : (100 * progress.completed) / progress.published;
  return (
    <Section
      icon={<PageIcon name="lessons" className="size-8" />}
      title="Your progress"
      description={`${progress.completed} of ${progress.published} lessons done · ${progress.watchedMin} min watched${structure && progress.attendancePct !== null ? ` · attendance ${formatPct(Math.round(progress.attendancePct))}` : ''}.`}
      action={<ProgressRing value={pct} label={`${Math.round(pct)}% of the lessons done`} />}
    >
      <ol className="grid gap-2.5">
        {progress.modules.map((m, i) => (
          <li key={m.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_6rem_2.5rem] items-center gap-3 text-sm">
            <span className="bg-muted text-muted-foreground grid size-6 place-items-center rounded-md text-xs font-bold">
              {i + 1}
            </span>
            <span className="truncate">{m.title}</span>
            <span className="bg-brand-soft h-1.5 overflow-hidden rounded-full">
              <span
                className="bg-brand block h-full rounded-full"
                style={{ width: `${m.total ? (100 * m.done) / m.total : 0}%` }}
              />
            </span>
            <span className="text-muted-foreground text-right text-xs tabular-nums">
              {m.done}/{m.total}
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function UpNextCard({
  nextUp,
  base,
  learner,
  canTeach,
  structure,
}: {
  nextUp: NextUp;
  base: string;
  learner: boolean;
  canTeach: boolean;
  // Only with it is there a course plan to take the next session from.
  structure: boolean;
}) {
  const { live, session } = nextUp;
  return (
    <Section
      icon={<PageIcon name="session" className="size-8" />}
      title="Up next"
      description={structure ? 'The next live class and the next session of the course plan.' : 'The next live class.'}
    >
      {!live && !session ? (
        <p className="text-muted-foreground text-sm">
          Nothing scheduled yet.{' '}
          {canTeach && (
            <>
              <Link href={`${base}/live`} className="text-primary font-medium hover:underline">
                Schedule a class
              </Link>
              {structure && (
                <>
                  {' '}
                  or{' '}
                  <Link href={`${base}/plan`} className="text-primary font-medium hover:underline">
                    add sessions to the plan
                  </Link>
                </>
              )}
              .
            </>
          )}
        </p>
      ) : (
        <ul className="grid divide-y">
          {live && (
            <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
              <DateTile date={live.start} />
              <div className="grid min-w-0 flex-1 basis-40 gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span className="truncate">Live class · {live.title}</span>
                  {live.status === 'live' && <Badge variant="danger">Live now</Badge>}
                </span>
                <span className="text-muted-foreground text-xs">
                  {formatTime(live.start)} – {formatTime(live.end)}
                </span>
              </div>
              <Button asChild size="sm" variant={live.status === 'live' ? 'default' : 'outline'}>
                <Link href={`${base}/live/${live.id}`}>
                  <VideoCameraIcon />
                  {live.status === 'live' ? (learner ? 'Join' : 'Open') : 'Details'}
                  <LinkSpinner />
                </Link>
              </Button>
            </li>
          )}
          {session && (
            <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <DateTile date={session.date} tone="plan" />
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="truncate text-sm font-semibold">{session.topic}</span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground text-xs">Course plan</span>
                  {session.cos.map((code) => (
                    <span key={code} className="bg-primary/10 text-primary rounded-md px-1.5 text-xs font-semibold">
                      {code}
                    </span>
                  ))}
                </span>
              </div>
            </li>
          )}
        </ul>
      )}
    </Section>
  );
}

function WhatYoullLearn({ course, learner, base }: { course: OfferingCourse; learner: boolean; base: string }) {
  const shown = course.cos.slice(0, 4);
  return (
    <Section
      fold
      icon={<PageIcon name="outcomes" className="size-8" />}
      title={learner ? 'What you will learn' : 'What students will learn'}
      description={
        course.cos.length === 0
          ? 'The course outcomes have not been written yet.'
          : `The course outcomes${course.cos.length > shown.length ? `, ${shown.length} of ${course.cos.length}` : ''}.`
      }
    >
      {shown.length > 0 && (
        <ul className="grid gap-2">
          {shown.map((co) => (
            <li key={co.id} className="ring-border/80 flex items-start gap-3 rounded-md px-3 py-2.5 text-sm ring-1">
              <span className="bg-primary/10 text-primary shrink-0 rounded-md px-1.5 py-0.5 text-xs font-bold">
                {co.code}
              </span>
              <span className="min-w-0 flex-1 leading-relaxed">{co.statement}</span>
              {co.bloomLevels[0] && <BloomChip level={co.bloomLevels[0]} />}
            </li>
          ))}
        </ul>
      )}
      {course.cos.length > 0 && (
        <Link href={`${base}/outcomes?view=outcomes`} className="more-link">
          All outcomes and their map <ArrowRightIcon />
        </Link>
      )}
    </Section>
  );
}
