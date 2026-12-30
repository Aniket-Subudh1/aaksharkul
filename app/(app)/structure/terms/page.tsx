import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveTerm } from '../actions';
import { AddTerms } from '../lists';
import { StructureTabs } from '../tabs';
import { Field } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { FactRow } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { can } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listTerms, type TermRow } from '@/lib/data/structure';
import { runDates, runStands } from '@/lib/domain/run-words';
import { istDayKey } from '@/lib/domain/time';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Terms' };

const Search = z.object({
  page: pageParam.catch(1),
  // The term open in the side panel.
  term: objectId.optional().catch(undefined),
});

const STATUS = { upcoming: 'To come', current: 'Running', closed: 'Over' } as const;
const TONE = { upcoming: 'warning', current: 'success', closed: 'outline' } as const;

// How many classes a term has is counted from the classes as they are, so this is live, as `/classes` is.
export default async function TermsPage({ searchParams }: PageProps<'/structure/terms'>) {
  await connection();
  await requireModule('structure');
  // Terms are the whole university's: someone who looks after a part of it sees them and changes none.
  const viewer = await requireViewer('structure.manage');
  const whole = can(viewer, 'structure.manage', {});
  const looks = viewer.permissions.has('courses.manage') || viewer.permissions.has('courses.view');
  const { page, term } = Search.parse(await searchParams);
  const { rows, total } = await listTerms(page);
  const today = istDayKey(new Date());
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `/structure/terms?${params}` : '/structure/terms';
  };
  const open = rows.find((row) => row.id === term);
  const stands = (one: TermRow) => {
    const { line, pct } = runStands(one, today);
    return (
      <span className="text-muted-foreground flex items-center gap-2 text-xs whitespace-nowrap">
        {pct !== null && <Progress value={pct} aria-hidden="true" className="bg-muted h-1 w-16" />}
        {line}
      </span>
    );
  };
  return (
    <>
      <PageHeader
        icon={<PageIcon name="structure" />}
        title="Academic structure"
        description="Departments, programmes, batches and terms that classes and marks hang from."
        actions={
          whole && (
            <Button asChild>
              <NewLink href={at({ new: 'terms' })}>
                <PlusIcon /> Add terms
              </NewLink>
            </Button>
          )
        }
      >
        <StructureTabs whole={whole} />
        <DataTable
          bare
          cards
          current={term}
          columns={[
            {
              header: 'Term',
              cell: (one) => (
                <Link
                  href={at({ term: one.id })}
                  scroll={false}
                  className="group grid min-w-0 content-center leading-snug outline-none pointer-coarse:min-h-11"
                >
                  <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                    {one.name}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {one.code}
                    <span className="sm:hidden"> · {runDates(one)}</span>
                  </span>
                </Link>
              ),
            },
            { header: 'Academic year', className: 'max-sm:hidden', cell: (one) => one.academicYear },
            {
              header: 'Dates',
              className: 'max-sm:hidden',
              cell: (one) => (
                <span className="grid gap-0.5">
                  <span className="whitespace-nowrap">{runDates(one)}</span>
                  {stands(one)}
                </span>
              ),
            },
            {
              header: 'Classes',
              className: 'max-sm:hidden',
              cell: (one) => <span className="tabular-nums">{one.classes === 0 ? '—' : one.classes}</span>,
            },
            {
              header: 'Status',
              className: 'max-sm:text-right',
              cell: (one) => (
                <Badge variant={TONE[one.status]} className="normal-case">
                  {STATUS[one.status]}
                </Badge>
              ),
            },
          ]}
          rows={rows}
          rowKey={(one) => one.id}
          total={total}
          page={page}
          pageSize={pageSize}
          query={{}}
          path="/structure/terms"
          empty={whole ? 'No terms yet. Add this year’s terms, with their first and last days.' : 'No terms yet.'}
        />
      </PageHeader>
      {/* The latest one is first on the first page: the next is named after it. */}
      {whole && <AddTerms today={today} lastTerm={(page === 1 && rows.at(0)?.startsOn) || null} />}
      {open && (
        <SidePanel key={open.id} title={open.name} description={open.code} closeHref={at({})}>
          <div className="flex flex-wrap gap-2">
            {looks && (
              <Button asChild>
                <Link href={`/classes?term=${open.id}`}>See its classes</Link>
              </Button>
            )}
            {whole && <TermWindow term={open} />}
          </div>
          <div className="bg-brand-soft/70 grid gap-2.5 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-3">
              <b className="font-semibold">{runDates(open)}</b>
              <Badge variant={TONE[open.status]} className="normal-case">
                {STATUS[open.status]}
              </Badge>
            </div>
            <p className="text-muted-foreground text-sm">{runStands(open, today).line}</p>
          </div>
          <dl className="grid text-sm">
            <FactRow label="Academic year">{open.academicYear}</FactRow>
            <FactRow label="Classes">{open.classes}</FactRow>
          </dl>
        </SidePanel>
      )}
    </>
  );
}

function TermWindow({ term }: { term: TermRow }) {
  return (
    <FormDialog
      trigger={<Button variant="outline">Edit</Button>}
      icon={<PageIcon name="terms" className="size-8" />}
      title={`Edit ${term.name}`}
      description="Its academic year, and whether it is running, follow from its days."
      action={saveTerm}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="id" value={term.id} />
      <Field name="name" label="Name">
        <Input name="name" required maxLength={80} autoComplete="off" defaultValue={term.name} />
      </Field>
      <Field name="code" label="Short code" hint="New classes carry it in their titles.">
        <Input
          name="code"
          required
          maxLength={20}
          autoComplete="off"
          defaultValue={term.code}
          className="uppercase sm:w-56"
        />
      </Field>
      <div role="group" aria-label="When it runs" className="grid grid-cols-2 gap-4">
        <Field name="startsOn" label="First day">
          <Input name="startsOn" type="date" required defaultValue={term.startsOn} />
        </Field>
        <Field name="endsOn" label="Last day">
          <Input name="endsOn" type="date" required defaultValue={term.endsOn} />
        </Field>
      </div>
    </FormDialog>
  );
}
