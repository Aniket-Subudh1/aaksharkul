import Image from 'next/image';
import { cn } from '@/lib/cn';
import assignment from '@/public/icons/assignment.webp';
import attainment from '@/public/icons/attainment.webp';
import attendance from '@/public/icons/attendance.webp';
import audit from '@/public/icons/audit.webp';
import badge from '@/public/icons/badge.webp';
import bank from '@/public/icons/bank.webp';
import baskets from '@/public/icons/baskets.webp';
import batches from '@/public/icons/batches.webp';
import blank from '@/public/icons/blank.webp';
import books from '@/public/icons/books.webp';
import catalog from '@/public/icons/catalog.webp';
import chart from '@/public/icons/chart.webp';
import chat from '@/public/icons/chat.webp';
import code from '@/public/icons/code.webp';
import complete from '@/public/icons/complete.webp';
import completed from '@/public/icons/completed.webp';
import course from '@/public/icons/course.webp';
import cover from '@/public/icons/cover.webp';
import courses from '@/public/icons/courses.webp';
import credits from '@/public/icons/credits.webp';
import curriculum from '@/public/icons/curriculum.webp';
import dashboard from '@/public/icons/dashboard.webp';
import deadline from '@/public/icons/deadline.webp';
import departments from '@/public/icons/departments.webp';
import devices from '@/public/icons/devices.webp';
import diploma from '@/public/icons/diploma.webp';
import document from '@/public/icons/document.webp';
import draft from '@/public/icons/draft.webp';
import dropping from '@/public/icons/dropping.webp';
import engagement from '@/public/icons/engagement.webp';
import envelope from '@/public/icons/envelope.webp';
import evaluation from '@/public/icons/evaluation.webp';
import exams from '@/public/icons/exams.webp';
import faculty from '@/public/icons/faculty.webp';
import fileq from '@/public/icons/fileq.webp';
import github from '@/public/icons/github.webp';
import globe from '@/public/icons/globe.webp';
import guests from '@/public/icons/guests.webp';
import handin from '@/public/icons/handin.webp';
import history from '@/public/icons/history.webp';
import imports from '@/public/icons/imports.webp';
import integrations from '@/public/icons/integrations.webp';
import key from '@/public/icons/key.webp';
import lab from '@/public/icons/lab.webp';
import labtest from '@/public/icons/labtest.webp';
import lesson from '@/public/icons/lesson.webp';
import lessons from '@/public/icons/lessons.webp';
import link from '@/public/icons/link.webp';
import live from '@/public/icons/live.webp';
import locked from '@/public/icons/locked.webp';
import mapping from '@/public/icons/mapping.webp';
import marks from '@/public/icons/marks.webp';
import matching from '@/public/icons/matching.webp';
import mcq from '@/public/icons/mcq.webp';
import meetings from '@/public/icons/meetings.webp';
import missing from '@/public/icons/missing.webp';
import modules from '@/public/icons/modules.webp';
import msq from '@/public/icons/msq.webp';
import notifications from '@/public/icons/notifications.webp';
import numeric from '@/public/icons/numeric.webp';
import offerings from '@/public/icons/offerings.webp';
import ordering from '@/public/icons/ordering.webp';
import outcomes from '@/public/icons/outcomes.webp';
import overview from '@/public/icons/overview.webp';
import people from '@/public/icons/people.webp';
import plan from '@/public/icons/plan.webp';
import profile from '@/public/icons/profile.webp';
import proctoring from '@/public/icons/proctoring.webp';
import programmes from '@/public/icons/programmes.webp';
import projects from '@/public/icons/projects.webp';
import quiz from '@/public/icons/quiz.webp';
import records from '@/public/icons/records.webp';
import reports from '@/public/icons/reports.webp';
import results from '@/public/icons/results.webp';
import session from '@/public/icons/session.webp';
import settings from '@/public/icons/settings.webp';
import signin from '@/public/icons/signin.webp';
import sparkle from '@/public/icons/sparkle.webp';
import structure from '@/public/icons/structure.webp';
import students from '@/public/icons/students.webp';
import task from '@/public/icons/task.webp';
import terms from '@/public/icons/terms.webp';
import tests from '@/public/icons/tests.webp';
import textq from '@/public/icons/textq.webp';
import today from '@/public/icons/today.webp';
import trophy from '@/public/icons/trophy.webp';
import truefalse from '@/public/icons/truefalse.webp';
import users from '@/public/icons/users.webp';
import video from '@/public/icons/video.webp';
import warning from '@/public/icons/warning.webp';
import week from '@/public/icons/week.webp';

export const pageIcons = {
  assignment,
  attainment,
  attendance,
  audit,
  badge,
  bank,
  baskets,
  batches,
  blank,
  books,
  catalog,
  chart,
  chat,
  code,
  complete,
  completed,
  course,
  cover,
  courses,
  credits,
  curriculum,
  dashboard,
  deadline,
  departments,
  devices,
  diploma,
  document,
  draft,
  dropping,
  engagement,
  envelope,
  evaluation,
  exams,
  faculty,
  fileq,
  github,
  globe,
  guests,
  handin,
  history,
  imports,
  integrations,
  key,
  lab,
  labtest,
  lesson,
  lessons,
  link,
  live,
  locked,
  mapping,
  marks,
  matching,
  mcq,
  meetings,
  missing,
  modules,
  msq,
  notifications,
  numeric,
  offerings,
  ordering,
  outcomes,
  overview,
  people,
  plan,
  profile,
  proctoring,
  programmes,
  projects,
  quiz,
  records,
  reports,
  results,
  session,
  settings,
  signin,
  sparkle,
  structure,
  students,
  task,
  terms,
  tests,
  textq,
  today,
  trophy,
  truefalse,
  users,
  video,
  warning,
  week,
} as const;

export type PageIconName = keyof typeof pageIcons;

// The page's own mark. Decorative: the heading beside it is the accessible name. M19b (EDG-07): each file is already
// 128 pixels, enough for the largest place it is shown (64), so it goes out as it is: the server resizes nothing, and
// only its address travels in the page, not a placeholder and a list of sizes.
export function PageIcon({ name, className }: { name: PageIconName; className?: string }) {
  return (
    <Image
      src={pageIcons[name].src}
      width={128}
      height={128}
      unoptimized
      alt=""
      className={cn('size-10 object-contain', className)}
    />
  );
}
