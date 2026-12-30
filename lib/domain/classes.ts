// M24 (UNI-10): a term's classes, worked out from what a university has said about itself: the ones a batch has yet to
// get, and which of them each of its students belongs in.

type ClassOf = { courseId: string; section: string | null };

const endOf = (intake: string, section: string | null) => ` · ${intake}${section ? ` ${section}` : ''}`;

// What a class is called: its batch and its section tell it from the others that take the course that term.
export const classTitle = (
  course: { code?: string | null; title: string },
  term: { code: string },
  intake: { name: string },
  section: string | null,
) => `${course.code} · ${course.title} · ${term.code}${endOf(intake.name, section)}`;

// What it is called once its batch has another name. A title from before they named their batch stays: the same letters
// elsewhere in it are the term's or the course's.
export function retitled(title: string, before: string, now: string, section: string | null): string {
  const end = endOf(before, section);
  return title.endsWith(end) ? title.slice(0, -end.length) + endOf(now, section) : title;
}

// The classes a batch has yet to get for the courses of a semester: one for each of its sections, or one for all of it
// where it has none, or where its students choose the course and are added by hand. A course that has a class for the
// whole batch has one for every section.
export function classesToMake(
  sections: readonly string[],
  courses: readonly { courseId: string; elective: boolean }[],
  there: readonly ClassOf[],
): (ClassOf & { elective: boolean })[] {
  return courses.flatMap(({ courseId, elective }) => {
    const has = there.filter((one) => one.courseId === courseId).map((one) => one.section);
    if (has.includes(null) || ((elective || sections.length === 0) && has.length > 0)) return [];
    const wanted = elective || sections.length === 0 ? [null] : sections.filter((section) => !has.includes(section));
    return wanted.map((section) => ({ courseId, section, elective }));
  });
}

// A class of a term that is not over and that has not been closed.
export type OpenClass = ClassOf & { id: string; termId: string; intakeId: string | null; elective: boolean };
// Someone's row in a class: dropped from it or not, and whether their batch and section put them there.
export type Seat = { classId: string; active: boolean; bySection: boolean };
export type Place = { intakeId: string | null; section: string | null };

const belongs = (place: Place, one: OpenClass) =>
  !one.elective &&
  one.intakeId !== null &&
  one.intakeId === place.intakeId &&
  (one.section === null || one.section === place.section);

// The classes someone's batch or section put them in, and no longer does. Where a person put them, they stay.
export const toLeave = <C extends OpenClass>(place: Place, classes: readonly C[], seats: readonly Seat[]): C[] =>
  classes.filter(
    (one) => !belongs(place, one) && seats.some((seat) => seat.classId === one.id && seat.active && seat.bySection),
  );

// The classes someone belongs in and is not in yet. Never one they were dropped from, nor a second class of a course
// they take that term already.
export function toJoin<C extends OpenClass>(place: Place, classes: readonly C[], seats: readonly Seat[]): C[] {
  const courseOf = ({ courseId, termId }: OpenClass) => `${courseId} ${termId}`;
  const taken = new Set(
    classes.filter((one) => seats.some((seat) => seat.classId === one.id && seat.active)).map(courseOf),
  );
  return classes
    .filter((one) => belongs(place, one))
    .toSorted((a, b) => Number(a.section === null) - Number(b.section === null))
    .filter((one) => {
      if (taken.has(courseOf(one)) || seats.some((seat) => seat.classId === one.id)) return false;
      taken.add(courseOf(one));
      return true;
    });
}
