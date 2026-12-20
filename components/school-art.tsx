import Image, { type StaticImageData } from 'next/image';
import individual from '@/public/art/individual.webp';
import institute from '@/public/art/institute.webp';
import plot from '@/public/art/plot.webp';
import tileIndividual from '@/public/art/tile-individual.webp';
import tileInstitute from '@/public/art/tile-institute.webp';
import tileUniversity from '@/public/art/tile-university.webp';
import university from '@/public/art/university.webp';
import walls from '@/public/art/walls.webp';
import { cn } from '@/lib/cn';
import type { WorkspaceKind, WorkspaceUses } from '@/lib/schemas/modules';
import tileBoth from '@/public/art/tile-both.webp';
import tileCourses from '@/public/art/tile-courses.webp';
import tileTests from '@/public/art/tile-tests.webp';

// Aaksharkul's own artwork (17 Dec 2026, rendered by scripts/art/school.py): a school on a ruled notebook, built as its
// owner signs up, then one building for each kind of workspace. `board` is where the camera saw the top left corner of
// the building's name board; every board has the same size and slope.
const SCENES: Record<'plot' | 'walls' | WorkspaceKind, { src: StaticImageData; board?: string }> = {
  plot: { src: plot },
  walls: { src: walls },
  individual: { src: individual, board: 'top-[40.04%] left-[34.34%]' },
  institute: { src: institute, board: 'top-[28.59%] left-[37.16%]' },
  university: { src: university },
};

// Every size is a share of the picture's width, so the name stays on the board at any size.
const lettering = (name: string) =>
  name.length <= 14
    ? 'text-[2.7cqw]'
    : name.length <= 24
      ? 'text-[2.05cqw]'
      : name.length <= 44
        ? 'text-[1.8cqw]'
        : 'text-[1.3cqw]';

// The picture says nothing the page does not say in words, so it is decorative.
export function SchoolArt({
  scene,
  name,
  sizes,
  priority = false,
  className,
}: {
  scene: keyof typeof SCENES;
  name?: string;
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  const { src, board } = SCENES[scene];
  return (
    <span aria-hidden="true" className={cn('@container block aspect-[7/6]', className)}>
      <span className="relative block size-full">
        <Image src={src} alt="" fill sizes={sizes} loading={priority ? 'eager' : 'lazy'} />
        {board && name && (
          <span
            className={cn(
              'text-foreground absolute grid h-[6.52%] w-[27.16%] origin-top-left skew-y-[14.68deg] place-items-center overflow-hidden px-[0.8cqw] text-center leading-[1.08] font-semibold break-words',
              board,
              lettering(name),
            )}
          >
            {name}
          </span>
        )}
      </span>
    </span>
  );
}

const TILES: Record<WorkspaceKind, StaticImageData> = {
  individual: tileIndividual,
  institute: tileInstitute,
  university: tileUniversity,
};

// A workspace's mark, small, beside its name: its own logo (M20, SMP-11), else its building. M19b (EDG-07): the
// building's file is 128 pixels, enough for the largest place it is shown (84), and goes out as it is, like the page
// icons.
export function WorkspaceTile({
  kind,
  logoKey,
  className,
}: {
  kind: WorkspaceKind;
  logoKey?: string | null;
  className?: string;
}) {
  if (logoKey) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes
      <img
        src={`/api/files/${logoKey}`}
        alt=""
        className={cn('bg-card size-10 shrink-0 rounded-xl object-cover', className)}
      />
    );
  }
  return (
    <span className={cn('bg-brand-soft grid size-10 shrink-0 place-items-center rounded-xl', className)}>
      <Image src={TILES[kind].src} width={128} height={128} unoptimized alt="" className="size-[90%] object-contain" />
    </span>
  );
}

// M20b (TST-01, J1): what a workspace is for, chosen when it is made (sign-up's last step and the switcher's "Create a
// workspace") and changed by its Owner in Settings: each answer's words and its picture of the school (scripts/art).
export const USES: readonly { value: WorkspaceUses; title: string; line: string; art: StaticImageData }[] = [
  {
    value: 'both',
    title: 'Courses and tests',
    line: 'Lessons, live classes, quizzes and tests. You can sell them.',
    art: tileBoth,
  },
  {
    value: 'courses',
    title: 'Only courses',
    line: 'Lessons, live classes and the quizzes inside them. No separate tests.',
    art: tileCourses,
  },
  {
    value: 'tests',
    title: 'Only tests',
    line: 'Tests and test series, nothing about courses. You can sell them too.',
    art: tileTests,
  },
];
