import { saveExamMarks } from '../actions';
import { DataTable } from '@/components/data-table';
import { MarkBox, MarksForm } from '@/components/marks-form';
import type { ExamGrid } from '@/lib/data/exams';
import { COMPONENT_LABEL, formatMarks } from '@/lib/format';
import { pageSize } from '@/lib/schemas/common';

// The exam marks of one class, typed from the exam section's list: ten students a page, saved together. AB, as on that
// list, is someone who was absent. On a phone it stays a list with the boxes beside the names, where they have room.
export function ExamMarksForm({
  grid,
  page,
  query,
  path,
  back,
}: {
  grid: ExamGrid;
  page: number;
  query: Record<string, string>;
  path: string;
  back: string;
}) {
  const cards = grid.papers.length > 2;
  return (
    <MarksForm
      action={saveExamMarks}
      submitLabel="Save exam marks"
      successMessage="Saved."
      parts={grid.papers.map(({ component }) => component)}
      back={{ href: back, label: 'Cancel' }}
    >
      <input type="hidden" name="offeringId" value={grid.id} />
      <div className="grid gap-0.5 pt-1">
        <h2 className="text-base font-semibold tracking-tight">
          Exam marks of {grid.title}
          {grid.section && `, section ${grid.section}`}
        </h2>
        <p className="text-muted-foreground text-sm">
          Type AB for a student who was absent. A box left empty is a mark still to come.
        </p>
      </div>
      <DataTable
        bare
        cards={cards}
        columns={[
          {
            header: 'Student',
            className: cards ? 'max-sm:col-span-full' : 'max-sm:px-1!',
            cell: (one) => (
              <span className="grid min-w-0 leading-snug">
                <span className="text-sm font-semibold">{one.name}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{one.rollNo}</span>
                {one.kept && <span className="text-warning text-xs">May not sit the exam: too few internal marks</span>}
                <input type="hidden" name="student[]" value={one.id} />
              </span>
            ),
          },
          ...grid.papers.map(({ component, max }) => ({
            header: `${COMPONENT_LABEL[component]} exam`,
            note: `out of ${formatMarks(max)}`,
            className: cards ? undefined : 'max-sm:px-1!',
            cell: (one: ExamGrid['rows'][number]) => (
              <MarkBox
                student={{ id: one.id, name: one.name }}
                part={{ key: component, name: `${COMPONENT_LABEL[component]} exam`, max }}
                mark={one.marks[component]}
                absent
                cards={cards}
              />
            ),
          })),
        ]}
        rows={grid.rows}
        rowKey={(one) => one.id}
        total={grid.total}
        page={page}
        pageSize={pageSize}
        query={query}
        path={path}
        empty="Nobody is in this class."
      />
    </MarksForm>
  );
}
