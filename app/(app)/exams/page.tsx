import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { CheckCircleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { ExamSteps } from './steps';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { getExamsTerm, type ExamsTerm } from '@/lib/data/exams';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Exams' };

const Search = z.object({ page: pageParam.catch(1), term: objectId.optional().catch(undefined) });
const n = (count: number) => count.toLocaleString('en-IN');
const many = (count: number, one: string, more = `${one}s`) => `${n(count)} ${count === 1 ? one : more}`;

type Batch = ExamsTerm['rows'][number];

// The one thing a batch waits for now, in the order of its steps; null once everything is out.
function waitsFor({ classes, locked, sent, back, marks, sheets }: Batch): string | null {
  if (locked < classes) return `${many(classes - locked, 'class', 'classes')} to lock`;
  if (!sent) return 'Marks to send';
  if (!back) return `${many(marks.of - marks.done, 'exam mark')} to come`;
  if (sheets.draft > 0) return `${many(sheets.draft, 'grade sheet')} to publish`;
  if (sheets.incomplete > 0) return `${many(sheets.incomplete, 'grade sheet')} not complete`;
  return sheets.published > 0 ? null : 'Grade sheets to work out';
}

// M08, M24 (J3 step 1): a term's batches and how far each is on its way from the marks teachers gave to grade sheets; a
// batch's own page does the work.
export default async function ExamsPage({ searchParams }: PageProps<'/exams'>) {
  await connection();
  const { page, term } = Search.parse(await searchParams);
  const view = await getExamsTerm(term, page);
  const { totals } = view;
  const query: Record<string, string> = view.termId ? { term: view.termId } : {};
  const left = (done: number, of: number, words: string) => (done < of ? `${n(of - done)} ${words}` : 'All of them');
  return (
    <PageHeader
      icon={<PageIcon name="exams" />}
      title="Exams"
      description="From the marks teachers gave to grade sheets, a batch at a time."
      actions={
        <>
          <FilterForm action="/exams">
            <FilterChoice
              name="term"
              label="Term"
              options={view.terms.map((one) => ({ value: one.id, label: one.label }))}
              defaultValue={view.termId ?? undefined}
            />
          </FilterForm>
          <Button asChild variant="outline">
            <Link href="/settings/marking-policy">Marking policies</Link>
          </Button>
        </>
      }
    >
      {totals.intakes > 0 && (
        <ExamSteps
          steps={[
            {
              key: 'lock',
              label: 'Marks locked',
              value: totals.locked,
              of: totals.classes,
              unit: 'classes',
              line: left(totals.locked, totals.classes, 'still open'),
              done: totals.locked === totals.classes,
            },
            {
              key: 'send',
              label: 'Sent to the exam section',
              value: totals.sent,
              of: totals.intakes,
              unit: 'batches',
              line: left(totals.sent, totals.intakes, 'not sent yet'),
              done: totals.sent === totals.intakes,
            },
            {
              key: 'marks',
              label: 'Exam marks back',
              value: totals.back,
              of: totals.intakes,
              unit: 'batches',
              line: left(totals.back, totals.intakes, 'to come'),
              done: totals.back === totals.intakes,
            },
            {
              key: 'sheets',
              label: 'Grade sheets',
              value: totals.published,
              of: totals.due,
              unit: 'published',
              line: left(totals.published, totals.due, 'to publish'),
              done: totals.published >= totals.due,
            },
          ]}
        />
      )}
      <DataTable
        bare
        cards
        columns={[
          {
            header: 'Batch',
            cell: (one) => (
              <Link
                href={`/exams/${one.id}${view.termId ? `?term=${view.termId}` : ''}`}
                className="group grid min-w-0 leading-snug outline-none pointer-coarse:min-h-11 pointer-coarse:content-center"
              >
                <span className="text-sm font-semibold whitespace-nowrap group-hover:underline group-focus-visible:underline">
                  {one.name}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">{many(one.students, 'student')}</span>
              </Link>
            ),
          },
          {
            header: 'Marks locked',
            className: 'max-sm:hidden',
            cell: (one) => <Count value={one.locked} of={one.classes} />,
          },
          {
            header: 'Exam marks back',
            className: 'max-md:hidden',
            cell: (one) =>
              one.marks.of > 0 ? (
                <Count value={one.marks.done} of={one.marks.of} />
              ) : (
                <span className="text-muted-foreground">No exam yet</span>
              ),
          },
          {
            header: 'Grade sheets published',
            className: 'max-md:hidden',
            cell: (one) => <Count value={one.sheets.published} of={one.due} />,
          },
          {
            header: 'What is next',
            className: 'max-sm:text-right',
            cell: (one) =>
              waitsFor(one) ?? (
                <span className="text-success inline-flex items-center gap-1.5 font-medium">
                  <CheckCircleIcon weight="fill" /> Done
                </span>
              ),
          },
        ]}
        rows={view.rows}
        rowKey={(one) => one.id}
        total={view.total}
        page={page}
        pageSize={pageSize}
        query={query}
        path="/exams"
        empty="No batch has a class with credits that is open to its students this term."
      />
    </PageHeader>
  );
}

const Count = ({ value, of }: { value: number; of: number }) => (
  <span className="grid max-w-32 gap-1.5">
    <span className="tabular-nums">
      {n(value)} <span className="text-muted-foreground">of {n(of)}</span>
    </span>
    <Progress value={of > 0 ? (100 * value) / of : 0} aria-hidden="true" className="bg-border h-1" />
  </span>
);
