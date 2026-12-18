import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveTerm } from '../actions';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { EmptyState, PageNav } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requireModule } from '@/lib/auth/modules';
import { cn } from '@/lib/cn';
import { istDateToDate } from '@/lib/domain/time';
import { listTerms, type TermRow } from '@/lib/data/structure';
import { formatDate, statusTone, wordLabel } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';
import { TERM_STATUSES } from '@/lib/schemas/structure';

export const metadata: Metadata = { title: 'Terms' };

const Search = z.object({ page: pageParam.catch(1) });

export default function TermsPage({ searchParams }: PageProps<'/admin/terms'>) {
  return (
    <Preload>
      <Terms searchParams={searchParams} />
    </Preload>
  );
}

async function Terms({ searchParams }: { searchParams: PageProps<'/admin/terms'>['searchParams'] }) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { page } = Search.parse(await searchParams);
  const { rows, total } = await listTerms(page);
  return (
    <>
      <PageHeader
        icon={<PageIcon name="terms" />}
        title="Terms"
        description="Exactly one term is current. Making another current closes the previous one."
        actions={<TermDialog />}
      />
      {rows.length === 0 ? (
        <EmptyState icon={<PageIcon name="terms" />} text="Add the first term with Add term." />
      ) : (
        <div className="grid gap-5">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
            {rows.map((t) => (
              <li
                key={t.id}
                className={cn('surface flex items-start gap-4 p-5', t.status === 'current' && 'ring-primary/40')}
              >
                <span className="icon-chip size-11">
                  <PageIcon name="terms" className="size-8" />
                </span>
                <div className="grid min-w-0 flex-1 gap-1">
                  <p className="text-muted-foreground text-xs font-semibold tracking-wide">
                    {t.code} · {t.academicYear}
                  </p>
                  <p className="leading-snug font-medium">{t.name}</p>
                  <p className="text-muted-foreground text-sm">
                    {formatDate(istDateToDate(t.startsOn))} – {formatDate(istDateToDate(t.endsOn))}
                  </p>
                  <Badge variant={statusTone(t.status)} className="mt-1">
                    {wordLabel(t.status)}
                  </Badge>
                </div>
                <TermDialog term={t} />
              </li>
            ))}
          </ul>
          <PageNav shown={rows.length} total={total} page={page} pageSize={pageSize} query={{}} path="/admin/terms" />
        </div>
      )}
    </>
  );
}

function TermDialog({ term }: { term?: TermRow }) {
  return (
    <FormDialog
      trigger={
        term ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${term.code}`}>
            Edit
          </Button>
        ) : (
          <Button>
            <PlusIcon weight="bold" /> Add term
          </Button>
        )
      }
      icon={<PageIcon name="terms" className="size-8" />}
      title={term ? `Edit ${term.code}` : 'Add a term'}
      description="Offerings run in a term. Making this term current closes the one that is current now."
      openParam={term ? undefined : 'term'}
      action={saveTerm}
      submitLabel={term ? 'Save changes' : 'Add term'}
      successMessage={term ? 'Term updated.' : 'Term added.'}
    >
      {term && <input type="hidden" name="id" value={term.id} />}
      <Field name="name" label="Name">
        <Input name="name" required maxLength={80} defaultValue={term?.name} placeholder="Odd semester 2026" />
      </Field>
      <Field name="code" label="Code">
        <Input
          name="code"
          required
          maxLength={20}
          defaultValue={term?.code}
          placeholder="2026-27-ODD"
          className="sm:w-56"
        />
      </Field>
      <Field name="academicYear" label="Academic year">
        <Input
          name="academicYear"
          required
          pattern="\d{4}-\d{2}"
          title="Write both years, like 2026-27."
          defaultValue={term?.academicYear}
          placeholder="2026-27"
          className="sm:w-40"
        />
      </Field>
      <div role="group" aria-label="When it runs" className="grid grid-cols-2 gap-4">
        <Field name="startsOn" label="Starts on">
          <Input name="startsOn" type="date" required defaultValue={term?.startsOn} />
        </Field>
        <Field name="endsOn" label="Ends on">
          <Input name="endsOn" type="date" required defaultValue={term?.endsOn} />
        </Field>
      </div>
      <Choice
        name="status"
        label="Status"
        options={TERM_STATUSES.map((status) => ({ value: status, label: wordLabel(status) }))}
        defaultValue={term?.status ?? 'upcoming'}
      />
    </FormDialog>
  );
}
