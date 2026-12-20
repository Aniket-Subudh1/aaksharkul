import { Fragment } from 'react';
import { connection } from 'next/server';
import Link from 'next/link';
import {
  ChecksIcon,
  CopySimpleIcon,
  DownloadSimpleIcon,
  PencilSimpleIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  approveBankDrafts,
  copyToShared,
  deleteBankItem,
  draftWithAi,
  importBankCsv,
  saveBankItem,
} from '@/app/(app)/tests/bank/actions';
import { ActionForm, Field } from '@/components/action-form';
import { AiDraftDialog } from '@/components/ai-draft-dialog';
import { BloomChip } from '@/components/bloom-chip';
import { Choice, FilterChoice, Several } from '@/components/choice';
import { DataTable, PageNav } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { MoreOptions } from '@/components/more-options';
import { PageIcon } from '@/components/page-icon';
import { QuestionDialog, TYPE_ICON } from '@/components/question-dialog';
import { RowMenu } from '@/components/row-menu';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { getBank, getBankItem, pickFromBank, type BankRow } from '@/lib/data/bank';
import { ITEM_LABEL } from '@/lib/format';
import { DIFFICULTIES, ITEM_TYPES } from '@/lib/schemas/assessment';
import { BANK_LIMITS, BankFilter, DRAFT_TYPES } from '@/lib/schemas/bank';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

const CSV_COLUMNS = [
  ['type', 'one answer, several answers, true or false, number, or written answer'],
  ['question', 'the question as students read it'],
  ['options', 'the options, with | between two'],
  ['answer', 'the number of the right option (two of them: 1|3), true or false, or a number, like 4 ± 0.5'],
  ['marks', 'the marks for a right answer'],
  ['difficulty', 'easy, medium or hard; may be empty'],
  ['topic', 'a word to find it by; may be empty'],
  ['cos', 'the course outcomes it tests, with | between two; may be empty'],
  ['negative', 'the marks taken off for a wrong answer; may be empty'],
];

const Search = BankFilter.extend({
  page: pageParam.catch(1),
  new: z.string().max(40).optional().catch(undefined),
  // M20b (J8): **Copy to the shared bank**'s own search and page.
  cq: z.string().trim().max(80).optional().catch(undefined),
  cpage: pageParam.catch(1),
});

const LEVEL_TONE = { easy: 'success', medium: 'warning', hard: 'danger' } as const;
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// TP-05 (mock-up "Question bank"): a course's bank, shared by every offering of the course in any term, or a member of
// staff's own for their standalone tests. Questions are tagged so papers can be drawn by outcome, level and topic;
// they come one by one, from a CSV, from a test ("Save to the bank"), or drafted by the AI (TP-10, mock-up C2: kept as AI
// drafts until a teacher reviews each or approves them all). Shared by the classroom tab and /tests/bank, where M20b
// (TST-03, J8) adds the workspace's shared bank beside one's own, and copying one's own questions into it.
export async function QuestionBank({
  offeringId,
  base,
  searchParams,
}: {
  offeringId: string | null;
  base: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { page, new: open, cq, cpage, ...filter } = Search.parse(await searchParams);
  const bank = await getBank(offeringId ?? undefined, filter, page);
  const query = Object.fromEntries(Object.entries(filter).flatMap(([k, v]) => (v ? [[k, v]] : [])));
  const here = (name: string) => `${base}?${new URLSearchParams({ ...query, new: name })}`;
  const editId = open?.startsWith('edit-') ? open.slice(5) : undefined;
  const editing = editId ? await getBankItem(offeringId ?? undefined, editId, bank.shared) : undefined;
  const types = ITEM_TYPES.filter((type) => type !== 'code' || bank.has.lab);
  const newType = types.find((type) => `item-${type}` === open);
  const scope = offeringId ? (
    <input type="hidden" name="offeringId" value={offeringId} />
  ) : bank.shared ? (
    <input type="hidden" name="shared" value="true" />
  ) : null;
  const copying =
    bank.copiesToShared && open === 'share' ? await pickFromBank(null, types, { q: cq, page: cpage }, pageSize) : null;
  const share = (n: number) => (bank.stats.total === 0 ? 0 : Math.round((100 * n) / bank.stats.total));
  const tiles = [
    { label: 'Questions', value: bank.stats.total.toLocaleString('en-IN') },
    {
      label: 'Easy / medium / hard %',
      value: `${share(bank.stats.easy)} / ${share(bank.stats.medium)} / ${share(bank.stats.hard)}`,
    },
    bank.courseTitle && bank.has.outcomes
      ? { label: 'Without an outcome', value: bank.stats.untagged.toLocaleString('en-IN') }
      : { label: 'Topics', value: bank.topics.length.toLocaleString('en-IN') },
    {
      label: 'Without a level',
      value: (bank.stats.total - bank.stats.easy - bank.stats.medium - bank.stats.hard).toLocaleString('en-IN'),
    },
    ...(bank.stats.drafts > 0
      ? [{ label: 'AI drafts to review', value: bank.stats.drafts.toLocaleString('en-IN'), draft: true }]
      : []),
  ];
  const filtered = Object.keys(query).some((key) => key !== 'bank');
  return (
    <>
      <Section
        icon={<PageIcon name="bank" className="size-8" />}
        title={
          bank.courseTitle
            ? `Question bank · ${bank.courseTitle}`
            : bank.shared
              ? 'Shared question bank'
              : 'Your question bank'
        }
        description={
          bank.courseTitle
            ? bank.has.outcomes
              ? 'For every offering of this course, in any term. Tag questions so papers can be drawn by outcome, level and topic.'
              : 'The questions of this course, for its quizzes and tests. Papers can be drawn by level and topic.'
            : bank.shared
              ? `The workspace’s questions, for everyone who makes tests here.${bank.canEdit ? '' : ' Those who manage the bank change it.'}`
              : 'For the tests you make yourself. Tag questions so papers can be drawn by level and topic.'
        }
        action={
          bank.canEdit && (
            <>
              {bank.copiesToShared && (
                <Button asChild variant="outline" size="sm">
                  <Link href={here('share')} scroll={false}>
                    <CopySimpleIcon /> Copy to the shared bank
                  </Link>
                </Button>
              )}
              {bank.stats.drafts > 0 && (
                <ActionForm
                  action={approveBankDrafts}
                  submitLabel={`Approve all AI drafts (${bank.stats.drafts})`}
                  submitVariant="outline"
                  submitSize="sm"
                  submitIcon={<ChecksIcon />}
                  confirm={{
                    title: `Approve all AI drafts (${bank.stats.drafts})?`,
                    message:
                      'Every AI draft in this bank, on any page or hidden by a search, goes into use exactly as the AI wrote it, answers included. You can still edit or delete any question afterwards.',
                  }}
                >
                  {scope}
                  <input type="hidden" name="drafts" value={bank.stats.drafts} />
                </ActionForm>
              )}
              <Button asChild variant="outline" size="sm">
                <Link href={here('import')} scroll={false}>
                  <UploadSimpleIcon /> Import CSV
                </Link>
              </Button>
              {bank.has.ai && (
                <Button asChild size="sm">
                  <Link href={here('ai')} scroll={false}>
                    <SparkleIcon /> Create with AI
                  </Link>
                </Button>
              )}
            </>
          )
        }
      >
        {bank.seesShared && (
          <FilterForm action={base}>
            <Choice
              name="bank"
              label="Bank"
              none="Mine"
              options={[{ value: 'shared', label: 'Shared' }]}
              defaultValue={bank.shared ? 'shared' : ''}
            />
          </FilterForm>
        )}
        <dl className={cn('grid grid-cols-2 gap-3', tiles.length > 4 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
          {tiles.map((tile) => (
            <div key={tile.label} className="ring-border/70 flex items-center gap-3 rounded-md px-3.5 py-3 ring-1">
              <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md">
                {'draft' in tile ? (
                  <PageIcon name="sparkle" className="size-7" />
                ) : (
                  <PageIcon name="bank" className="size-7" />
                )}
              </span>
              <div className="grid min-w-0">
                <dd className={cn('text-lg leading-tight font-semibold tabular-nums', 'draft' in tile && 'text-gold')}>
                  {tile.value}
                </dd>
                <dt className="text-muted-foreground order-first text-xs leading-snug">{tile.label}</dt>
              </div>
            </div>
          ))}
        </dl>
        {bank.canEdit && (
          <div className="grid gap-2 rounded-md border border-dashed p-3">
            <p className="text-muted-foreground flex items-center gap-2 text-[0.8125rem]">
              <PlusIcon className="size-4" /> Add a question
            </p>
            <div className="flex flex-wrap gap-2">
              {types.map((type) => (
                <Button key={type} asChild variant="outline" size="sm">
                  <Link href={here(`item-${type}`)} scroll={false}>
                    <PageIcon name={TYPE_ICON[type]} className="size-4" /> {ITEM_LABEL[type]}
                  </Link>
                </Button>
              ))}
            </div>
          </div>
        )}
        <FilterForm
          action={base}
          submitLabel="Search"
          search={{ name: 'q', label: 'Search questions', placeholder: 'Search questions', defaultValue: filter.q }}
        >
          <FilterChoice
            name="type"
            label="Type"
            all="Any type"
            options={types.map((type) => ({ value: type, label: ITEM_LABEL[type] }))}
            defaultValue={filter.type}
          />
          {bank.cos.length > 0 && (
            <FilterChoice
              name="coId"
              label="Outcome"
              all="Any outcome"
              options={bank.cos.map((co) => ({ value: co.id, label: co.code }))}
              defaultValue={filter.coId}
            />
          )}
          <FilterChoice
            name="difficulty"
            label="Level"
            all="Any level"
            options={DIFFICULTIES.map((level) => ({ value: level, label: cap(level) }))}
            defaultValue={filter.difficulty}
          />
          {bank.topics.length > 0 && (
            <FilterChoice
              name="topic"
              label="Topic"
              all="Any topic"
              options={bank.topics.map((topic) => ({ value: topic, label: topic }))}
              defaultValue={filter.topic}
            />
          )}
        </FilterForm>
        <DataTable
          bare
          columns={[
            {
              header: 'Question',
              cell: (row: BankRow) => (
                <span className="grid max-w-xl min-w-56 gap-0.5">
                  <span className="line-clamp-2 font-medium">{row.question}</span>
                  <span className="text-muted-foreground text-xs">
                    {[row.topic && `Topic: ${row.topic}`, row.detail].filter(Boolean).join(' · ') || ' '}
                  </span>
                  {row.aiDraft && (
                    <span className="bg-gold/10 text-gold flex w-fit items-center gap-1 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium">
                      <PageIcon name="sparkle" className="size-3.5" /> AI draft · review it
                    </span>
                  )}
                </span>
              ),
            },
            {
              header: 'Type',
              cell: (row: BankRow) => (
                <span className="bg-muted rounded-sm px-1.5 py-0.5 text-[0.6875rem] font-medium whitespace-nowrap">
                  {ITEM_LABEL[row.type]}
                </span>
              ),
            },
            {
              header: 'Tags',
              cell: (row: BankRow) => (
                <span className="flex flex-wrap items-center gap-1">
                  {row.coCodes.map((code) => (
                    <span
                      key={code}
                      className="bg-primary/8 text-primary ring-primary/15 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium ring-1"
                    >
                      {code}
                    </span>
                  ))}
                  {bank.has.outcomes && row.bloomLevel && <BloomChip level={row.bloomLevel} />}
                </span>
              ),
            },
            {
              header: 'Level',
              cell: (row: BankRow) =>
                row.difficulty ? (
                  <Badge variant={LEVEL_TONE[row.difficulty]}>{row.difficulty}</Badge>
                ) : (
                  <span className="text-muted-foreground">—</span>
                ),
            },
            {
              header: 'Used',
              cell: (row: BankRow) =>
                row.usedCount > 0 ? (
                  <span className="tabular-nums">
                    {row.usedCount} paper{row.usedCount === 1 ? '' : 's'}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                ),
            },
            ...(bank.canEdit
              ? [
                  {
                    header: '',
                    className: 'w-10',
                    cell: (row: BankRow) => (
                      <span className="flex items-center justify-end gap-1">
                        {row.aiDraft && (
                          <Button asChild variant="outline" size="sm">
                            <Link href={here(`edit-${row.id}`)} scroll={false}>
                              Review
                            </Link>
                          </Button>
                        )}
                        <RowMenu
                          label={row.question}
                          items={[
                            { kind: 'link', label: 'Edit', href: here(`edit-${row.id}`), icon: <PencilSimpleIcon /> },
                            { kind: 'separator' },
                            {
                              kind: 'action',
                              label: 'Delete',
                              icon: <TrashIcon />,
                              destructive: true,
                              action: deleteBankItem,
                              fields: {
                                ...(offeringId ? { offeringId } : {}),
                                ...(bank.shared ? { shared: 'true' } : {}),
                                bankItemId: row.id,
                              },
                              confirm: {
                                title: 'Delete this question from the bank?',
                                message: 'Papers already drawn keep their own copy; new papers cannot draw it.',
                                confirmLabel: 'Delete',
                                destructive: true,
                              },
                            },
                          ]}
                        />
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
          rows={bank.rows}
          rowKey={(row) => row.id}
          total={bank.total}
          page={page}
          pageSize={pageSize}
          query={query}
          path={base}
          empty={
            filtered
              ? 'Nothing matches. Clear the search or the filters.'
              : bank.shared
                ? 'No shared questions yet. Those who manage the bank add them, or copy their own in.'
                : 'No questions yet. Add one, import a CSV, or save questions from a test with “Save to the bank”.'
          }
        />
      </Section>

      {bank.canEdit && (newType || editing) && (
        <QuestionDialog
          key={open}
          openParam={open ?? ''}
          title={
            editing
              ? `${editing.aiDraft ? 'Review the AI draft' : 'Edit'} · ${ITEM_LABEL[editing.type]}`
              : `New question · ${ITEM_LABEL[newType ?? 'mcq']}`
          }
          type={editing?.type ?? newType ?? 'mcq'}
          item={editing}
          action={saveBankItem}
          hidden={
            <>
              {scope}
              {editing && <input type="hidden" name="bankItemId" value={editing.id} />}
            </>
          }
          outcomes={bank.has.outcomes}
          cos={offeringId && bank.has.outcomes ? bank.cos : null}
          credit={false}
          sections={[]}
          languages={bank.languages}
          ai={bank.aiReady}
        />
      )}
      {bank.has.ai && bank.canEdit && open === 'ai' && (
        <AiDraftDialog
          key={open}
          action={draftWithAi}
          hidden={scope}
          description="AI writes drafts with keys and explanations. Nothing is used until you approve it, one at a time or all together."
          successMessage="Creating them now. The drafts appear here marked “AI draft” in a minute or two, and you get a notification."
          types={DRAFT_TYPES}
          max={BANK_LIMITS.draft}
          cos={bank.cos}
          aiReady={bank.aiReady}
        />
      )}
      {copying && (
        <FormDialog
          openParam="share"
          size="wide"
          icon={<PageIcon name="bank" className="size-8" />}
          title="Copy to the shared bank"
          description="Copies of the questions you tick go into the workspace’s shared bank, for everyone who makes tests. Yours stay as they are."
          preface={
            (cq || copying.total > pageSize) && (
              <FilterForm
                action={base}
                submitLabel="Search"
                search={{
                  name: 'cq',
                  label: 'Search your questions',
                  placeholder: 'Words of the question',
                  defaultValue: cq,
                }}
              >
                {Object.entries({ ...query, new: 'share' }).map(([key, value]) => (
                  <input key={key} type="hidden" name={key} value={value} />
                ))}
              </FilterForm>
            )
          }
          action={copying.total > 0 ? copyToShared : undefined}
          submitLabel="Copy questions"
          successMessage="Copied to the shared bank."
        >
          {copying.total === 0 ? (
            <p className="text-muted-foreground text-sm">
              {cq ? 'Nothing of yours matches this search.' : 'Your bank has no reviewed questions yet.'}
            </p>
          ) : (
            <>
              <Several
                name="bankItemIds[]"
                label="Questions"
                hint="The newest first. AI drafts are left out until you review them."
                options={copying.rows.map((row) => ({
                  value: row.id,
                  label: row.question,
                  detail: [ITEM_LABEL[row.type], row.difficulty, row.topic, row.detail].filter(Boolean).join(' · '),
                }))}
                single
              />
              {copying.total > pageSize && (
                <PageNav
                  shown={copying.rows.length}
                  total={copying.total}
                  page={cpage}
                  pageSize={pageSize}
                  query={{ ...query, new: 'share', ...(cq && { cq }) }}
                  path={base}
                  param="cpage"
                />
              )}
            </>
          )}
        </FormDialog>
      )}
      {bank.canEdit && open === 'import' && (
        <FormDialog
          key={open}
          openParam="import"
          icon={<PageIcon name="imports" className="size-8" />}
          title="Import questions from a CSV"
          description={`Up to ${BANK_LIMITS.csvRows} questions at a time. Every row is checked first; nothing is saved unless all are right.`}
          action={importBankCsv}
          submitLabel="Import"
          successMessage="Questions imported."
        >
          {scope}
          {/* A personal bank has no course outcomes, so its sample has no cos column. */}
          <Button asChild variant="outline" size="sm" className="w-fit">
            <a href={bank.courseTitle ? '/samples/question-bank.csv' : '/samples/my-question-bank.csv'} download>
              <DownloadSimpleIcon /> Download sample CSV
            </a>
          </Button>
          <Field name="file" label="CSV file">
            <Input name="file" type="file" accept=".csv,text/csv" required />
          </Field>
          <MoreOptions title="What each column holds" note="the sample shows one of each type">
            <dl className="grid gap-x-4 gap-y-2 text-[0.8125rem] sm:grid-cols-[7rem_minmax(0,1fr)]">
              {CSV_COLUMNS.filter(([column]) => column !== 'cos' || bank.courseTitle).map(([column, holds]) => (
                <Fragment key={column}>
                  <dt className="font-medium">{column}</dt>
                  <dd className="text-muted-foreground">{holds}</dd>
                </Fragment>
              ))}
            </dl>
          </MoreOptions>
        </FormDialog>
      )}
    </>
  );
}
