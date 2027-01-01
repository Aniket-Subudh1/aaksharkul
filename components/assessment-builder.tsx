import { connection } from 'next/server';
import Link from 'next/link';
import Form from 'next/form';
import { notFound } from 'next/navigation';
import {
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  CalendarPlusIcon,
  CheckCircleIcon,
  CheckSquareIcon,
  ChecksIcon,
  DatabaseIcon,
  EnvelopeSimpleIcon,
  EyeIcon,
  InfoIcon,
  LockIcon,
  LockSimpleIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  PowerIcon,
  PulseIcon,
  SparkleIcon,
  TrashIcon,
  WarningIcon,
  WrenchIcon,
  XIcon,
} from '@phosphor-icons/react/ssr';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  addFromBank,
  deleteItem,
  deleteSection,
  approveTestDrafts,
  draftIntoTest,
  publishAssessment,
  reorderItems,
  reorderSections,
  saveInstructions,
  saveItem,
  saveProctoring,
  saveResultRules,
  saveSection,
  setExtraTime,
  updateAssessmentSettings,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { copyToBank } from '@/app/(app)/tests/bank/actions';
import { createLink, deleteLink, giveTest, setHelpers, setLinkActive } from '@/app/(app)/tests/actions';
import { correctItem, giveChance, takeBackChance, takeBackCorrection } from '@/app/(app)/tests/[aid]/actions';
import { CorrectionPreview } from '@/components/correction-preview';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { AiDraftDialog } from '@/components/ai-draft-dialog';
import { ModeChip, STATE_LABEL } from '@/components/assessment-lists';
import { BloomChip } from '@/components/bloom-chip';
import { Choice, Several } from '@/components/choice';
import { CopyButton } from '@/components/copy-button';
import { FilterForm } from '@/components/filter-form';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { InviteToTest } from '@/components/invite-to-test';
import { MoreOptions } from '@/components/more-options';
import { MoreRows } from '@/components/more-rows';
import { CountsTowardField } from '@/components/new-assessment-dialog';
import { NumberInput } from '@/components/number-input';
import { PeoplePicker } from '@/components/people-picker';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { QuestionDialog, TYPE_ICON } from '@/components/question-dialog';
import { RichTextEditor } from '@/components/rich-text-editor';
import { RichTextView } from '@/components/rich-text-view';
import { RowMenu } from '@/components/row-menu';
import { Section } from '@/components/section';
import { SortableList } from '@/components/sortable-list';
import { TabNav } from '@/components/tab-nav';
import { WhoTakesDialog } from '@/components/who-takes-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/cn';
import { requireViewer } from '@/lib/auth/session';
import { getBuilder, type Builder, type BuilderSection, type TeacherItem } from '@/lib/data/assessments';
import { pickFromBank, type BankRow } from '@/lib/data/bank';
import { listGroups, type GroupRow } from '@/lib/data/groups';
import { listLinks, type ShareLink } from '@/lib/data/test-links';
import { listChances, namedPeople, runsToGive, whoTakes, type WhoTakes } from '@/lib/data/test-people';
import { correctionKinds } from '@/lib/domain/corrections';
import { PAPERS_CAP } from '@/lib/domain/papers';
import { plainText } from '@/lib/domain/rich-text';
import { istLocal } from '@/lib/domain/time';
import { wordsFor } from '@/lib/domain/words';
import { formatDateTime, formatDuration, formatWindow, ITEM_LABEL, ordinal, statusTone } from '@/lib/format';
import {
  ASSESSMENT_LIMITS,
  LATE_RULES,
  MODE_ITEM_TYPES,
  PROCTOR_LIMITS,
  RELEASE_RULES,
  RESULT_LIMITS,
  type LateRule,
} from '@/lib/schemas/assessment';
import { BRAND, type RichTextDoc } from '@/lib/schemas/common';
import { BANK_LIMITS, DRAFT_TYPES } from '@/lib/schemas/bank';
import { LANGUAGES } from '@/lib/schemas/languages';
import { TEST_LIMITS } from '@/lib/schemas/tests';

const plain = (doc: RichTextDoc | null) => plainText(doc) || 'Untitled question';

const Search = z.object({
  new: z.string().max(40).optional().catch(undefined),
  // The "Add from the bank" dialog's own search (TP-05).
  bq: z.string().trim().max(80).optional().catch(undefined),
  btopic: z.string().trim().max(60).optional().catch(undefined),
  // M20b (J8): a standalone test's picker shows the workspace's shared bank in place of one's own.
  bfrom: z.enum(['shared']).optional().catch(undefined),
  tab: z.enum(['settings', 'share']).optional().catch(undefined),
});

// The tab a dialog belongs to, so that a link to the dialog alone opens it over its own.
const tabOf = (dialog: string | undefined) =>
  dialog === undefined
    ? undefined
    : ['settings', 'proctoring', 'results', 'instructions'].includes(dialog)
      ? 'settings'
      : ['link', 'extra', 'who', 'helpers', 'chance'].includes(dialog) || dialog.startsWith('invite-')
        ? 'share'
        : undefined;

// T4 ("Builder A", M04 decision 3): questions are rows, each edited in its own dialog; Settings and Instructions beside
// them; a readiness strip above Publish. A head of department reads it with no controls. Shared by a course's
// assessments and standalone tests (M04b), so the route's course must be the assessment's own.
export async function AssessmentBuilder({
  params,
  searchParams,
}: {
  params: Promise<{ offeringId?: string; aid: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { offeringId, aid } = await params;
  const { new: open, bq, btopic, bfrom, tab: asked } = Search.parse(await searchParams);
  const tab = asked ?? tabOf(open);
  const b = await getBuilder(aid);
  if (b.offeringId !== (offeringId ?? null)) notFound();
  const a = b.assessment;
  const base = `${b.path}/edit`;
  const here = (name: string) => `${base}?${new URLSearchParams({ ...(tab && { tab }), new: name })}`;
  const editQuestions = b.canEdit && !b.locked;
  const ref = <input type="hidden" name="assessmentId" value={aid} />;
  const course = b.offeringId !== null;
  const links = b.canEdit ? await listLinks(aid) : [];
  // M20b (TST-02, TST-03, TST-06): who takes a test on its own, its helpers and the second chances of any test.
  const sharing = tab === 'share' && b.canEdit;
  const viewer = await requireViewer('member');
  const workspace = viewer.workspace?.name ?? 'this workspace';
  // M21 (STO-15): a test on its own is sold from its Selling page, by whoever runs it and may sell here.
  const sells =
    !course &&
    b.canEdit &&
    viewer.permissions.has('store.manage') &&
    viewer.workspace?.modules.includes('store') === true;
  const [who, chances, groups, named, batches] = await Promise.all([
    sharing && !course ? whoTakes(aid, 1) : null,
    sharing && a.status !== 'draft' ? listChances(aid) : [],
    b.canEdit && (open === 'who' || open === 'chance') ? listGroups() : [],
    b.canEdit && !course && open === 'who' ? namedPeople({ assessmentId: aid }) : [],
    b.canEdit && !course && open === 'who' ? runsToGive({ assessmentId: aid }) : [],
  ]);
  const qr = await Promise.all(links.map((link) => QRCode.toString(link.url, { type: 'svg', margin: 1 })));
  const inviting = open?.startsWith('invite-') ? links.find((link) => link.id === open.slice(7)) : undefined;
  const editing = open?.startsWith('item-') ? open.slice(5) : undefined;
  const editItem = a.items.find((item) => item.id === editing);
  const types = MODE_ITEM_TYPES[a.mode].filter((type) => type !== 'code' || b.has.lab);
  const newType = types.find((type) => type === editing);
  const editingSection = open?.startsWith('section-') ? b.sections.find((s) => s.id === open.slice(8)) : undefined;
  // M20b (TST-04): the question being put right.
  const fixing =
    b.canEdit && b.locked && open?.startsWith('fix-') ? a.items.find((item) => item.id === open.slice(4)) : undefined;
  const picking =
    editQuestions && open === 'bank'
      ? (await pickFromBank(b.offeringId, types, { q: bq, topic: btopic, shared: !course && bfrom === 'shared' })).rows
      : null;
  const sectionTitle = new Map(b.sections.map((section) => [section.id, section.title]));
  // TP-10: the AI drafts into a test only before it is published, and only the kinds of question it uses.
  const aiTypes = DRAFT_TYPES.filter((type) => MODE_ITEM_TYPES[a.mode].includes(type));
  const aiRoom = Math.min(BANK_LIMITS.draft, ASSESSMENT_LIMITS.items - a.items.length);
  const createWithAi = b.has.ai && editQuestions && a.status === 'draft' && aiTypes.length > 0 && aiRoom > 0;
  const approveAll = editQuestions && b.aiDrafts.length > 0;

  const rows = a.items.map((item, i) => ({
    id: item.id,
    label: `Question ${i + 1}`,
    node: (
      <QuestionRow
        key={item.id}
        item={item}
        n={i + 1}
        b={b}
        aiDraft={b.aiDrafts.includes(i + 1)}
        editable={editQuestions}
        here={here}
        section={item.sectionId ? (sectionTitle.get(item.sectionId) ?? null) : null}
      />
    ),
  }));
  // What ought to be looked at stands between what is done and what stops publishing (M27).
  const notes = b.problems.flatMap(({ text, stops }) => (stops ? [] : [text]));
  const checks: { ok: boolean; note?: boolean; text: string }[] = [
    {
      ok: a.questions > 0,
      text:
        a.questions > 0
          ? `${a.questions} question${a.questions === 1 ? '' : 's'} · ${a.maxMarks} marks`
          : 'No questions yet',
    },
    // TP-05: every section's draw must be possible from the bank.
    ...b.bank.shortfalls.map((text) => ({ ok: false, text })),
    ...(b.credit
      ? [
          {
            ok: b.missingCos.length === 0,
            text:
              b.missingCos.length === 0
                ? 'Every question has a course outcome'
                : `Question${b.missingCos.length === 1 ? '' : 's'} ${b.missingCos.join(', ')} ${b.missingCos.length === 1 ? 'has' : 'have'} no outcome`,
          },
        ]
      : []),
    ...(b.aiDrafts.length > 0
      ? [
          {
            ok: false,
            text: `Question${b.aiDrafts.length === 1 ? '' : 's'} ${b.aiDrafts.join(', ')} ${b.aiDrafts.length === 1 ? 'is an AI draft' : 'are AI drafts'} to review`,
          },
        ]
      : []),
    ...b.problems.map(({ text, stops }) => ({ ok: false, note: !stops, text })),
    { ok: true, text: `Opens ${formatDateTime(a.opensAt)}` },
  ];

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href={b.offeringId ? `/courses/${b.offeringId}/assessments` : '/tests'}>
          <ArrowLeftIcon /> {course ? 'All assessments' : 'All tests'}
        </Link>
      </Button>
      <section className="surface mb-4 grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid min-w-0 gap-1.5">
            <ModeChip mode={a.mode} />
            <h1 className="font-display text-xl text-balance">{a.title}</h1>
            <p className="text-muted-foreground text-[0.8125rem]">
              Opens {formatDateTime(a.opensAt)} · closes {formatDateTime(a.closesAt)} ·{' '}
              {a.durationMin ? formatDuration(a.durationMin * 60) : 'no time limit'} · {a.attemptsAllowed} attempt
              {a.attemptsAllowed === 1 ? '' : 's'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={statusTone(a.state)}>{STATE_LABEL[a.state]}</Badge>
            {a.status !== 'draft' && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${b.path}/monitor`}>
                  <PulseIcon /> Live monitor
                  {b.counts.inProgress > 0 && (
                    <span className="text-success tabular-nums">· {b.counts.inProgress} writing</span>
                  )}
                </Link>
              </Button>
            )}
            {a.status !== 'draft' && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${b.path}/results`}>
                  <PageIcon name="results" className="size-4" /> Results
                </Link>
              </Button>
            )}
            {a.status !== 'draft' && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${b.path}/grade`}>
                  <CheckSquareIcon /> Hand-ins
                  {b.counts.toGrade > 0 && (
                    <span className="text-warning tabular-nums">· {b.counts.toGrade} to grade</span>
                  )}
                </Link>
              </Button>
            )}
            {sells && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${b.path}/selling`}>
                  <PageIcon name="baskets" className="size-4" /> Selling
                </Link>
              </Button>
            )}
            {b.canEdit && a.status === 'draft' && (
              <ActionForm
                action={publishAssessment}
                submitLabel="Publish"
                submitSize="sm"
                submitIcon={<PaperPlaneTiltIcon />}
                confirm={{
                  title: `Publish “${a.title}”?`,
                  message: [
                    ...notes.map((text) => `${text}.`),
                    course
                      ? `Enrolled students are told now and can start it from ${formatDateTime(a.opensAt)}.`
                      : `People with one of its links can start it from ${formatDateTime(a.opensAt)}.`,
                  ].join(' '),
                }}
              >
                {ref}
              </ActionForm>
            )}
            {b.canEdit && b.assessment.items.length > 0 && (
              <RowMenu
                label={a.title}
                items={[
                  {
                    kind: 'link',
                    label: 'See it as a student',
                    href: `${b.path}/preview`,
                    icon: <EyeIcon />,
                    newTab: true,
                  },
                  // M20b (TST-06, J5).
                  ...(a.status !== 'draft'
                    ? [
                        {
                          kind: 'link' as const,
                          label: 'Give a second chance',
                          href: here('chance'),
                          icon: <CalendarPlusIcon />,
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </div>
        </div>
        {a.status === 'draft' && (
          <ul className="grid gap-2 border-t pt-4 text-[0.8125rem] sm:grid-cols-3">
            {checks.map((check) => (
              <li
                key={check.text}
                className={cn(
                  'flex items-center gap-2 [&>svg]:shrink-0',
                  !check.ok && !check.note && 'text-warning font-medium',
                )}
              >
                {check.ok ? (
                  <CheckCircleIcon weight="fill" className="text-success size-4" />
                ) : check.note ? (
                  <InfoIcon weight="fill" className="text-muted-foreground size-4" />
                ) : (
                  <WarningIcon weight="fill" className="size-4" />
                )}
                {check.text}
              </li>
            ))}
          </ul>
        )}
        {b.locked && (
          <p className="text-muted-foreground bg-muted/60 flex items-center gap-2 rounded-md px-3 py-2 text-[0.8125rem]">
            <LockIcon className="size-4 shrink-0" />
            {course ? 'Students' : 'People'} have started, so the questions are fixed. You can still change the title,
            instructions and dates.
          </p>
        )}
      </section>

      <TabNav
        open={tab ? `${base}?tab=${tab}` : base}
        tabs={[
          { href: base, label: 'Questions', count: a.questions },
          { href: `${base}?tab=settings`, label: 'Settings' },
          ...(b.canEdit
            ? [
                {
                  href: `${base}?tab=share`,
                  label: course ? 'Sharing' : 'Who takes it',
                  count: course ? links.length : undefined,
                },
              ]
            : []),
        ]}
      />
      {tab === undefined && (
        <div className="grid min-w-0 gap-4">
          <Sections b={b} editable={editQuestions} here={here} />
          <Section
            icon={<PageIcon name="evaluation" className="size-8" />}
            title="Questions"
            description={
              !course || !b.has.outcomes
                ? 'Drag to reorder.'
                : b.credit
                  ? 'Drag to reorder. Each question needs at least one course outcome.'
                  : 'Drag to reorder. Course outcomes are optional on a non-credit course.'
            }
            action={
              (approveAll || createWithAi) && (
                <>
                  {approveAll && (
                    <ActionForm
                      action={approveTestDrafts}
                      submitLabel={`Approve all AI drafts (${b.aiDrafts.length})`}
                      submitVariant="outline"
                      submitSize="sm"
                      submitIcon={<ChecksIcon />}
                      confirm={{
                        title: `Approve all AI drafts (${b.aiDrafts.length})?`,
                        message:
                          'Every AI draft in this test stays exactly as the AI wrote it, answers included, and no longer holds up publishing. You can still edit or delete any question before you publish.',
                      }}
                    >
                      {ref}
                      <input type="hidden" name="drafts" value={b.aiDrafts.length} />
                    </ActionForm>
                  )}
                  {createWithAi && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={here('ai')} scroll={false}>
                        <SparkleIcon /> Create with AI
                      </Link>
                    </Button>
                  )}
                </>
              )
            }
          >
            {a.items.length === 0 && !editQuestions ? (
              <p className="text-muted-foreground text-[0.8125rem]">No questions yet.</p>
            ) : editQuestions && a.items.length > 0 ? (
              <SortableList items={rows} action={reorderItems} fields={{ assessmentId: aid }} noun="question" />
            ) : (
              <ol className="grid gap-2">
                {rows.map((row) => (
                  <li key={row.id}>{row.node}</li>
                ))}
              </ol>
            )}
            {editQuestions && a.items.length < ASSESSMENT_LIMITS.items && (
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
                  <Button asChild variant="secondary" size="sm">
                    <Link href={here('bank')} scroll={false}>
                      <PageIcon name="bank" className="size-4" /> From the bank
                    </Link>
                  </Button>
                </div>
              </div>
            )}
          </Section>
        </div>
      )}
      {tab === 'settings' && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Section
            icon={<PageIcon name="settings" className="size-8" />}
            title="Settings"
            description="When it runs and how it is attempted."
            action={
              b.canEdit && (
                <Button asChild variant="outline" size="sm">
                  <Link href={here('settings')} scroll={false}>
                    <PencilSimpleIcon /> Edit
                  </Link>
                </Button>
              )
            }
          >
            <dl className="grid gap-2 text-[0.8125rem]">
              {[
                ...(b.parts.length > 0
                  ? [['Counts toward', b.parts.find((part) => part.value === a.countsToward)?.label ?? 'Not counted']]
                  : []),
                ['Opens', formatDateTime(a.opensAt)],
                ['Closes', formatDateTime(a.closesAt)],
                ['Late hand-ins', a.lateUntil ? `Until ${formatDateTime(a.lateUntil)}` : 'Not allowed'],
                ['Time limit', a.durationMin ? formatDuration(a.durationMin * 60) : 'None'],
                ['Attempts', attemptsText(a)],
                ['Shuffle', shuffleText(a)],
                ['Answers after the end', LATE[a.lateAnswers]],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="border-border/70 flex justify-between gap-3 border-b pb-2 last:border-0 last:pb-0"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </Section>
          {b.has.proctoring && <Proctoring b={b} here={here} />}
          <ResultRules b={b} here={here} />
          <Section
            fold
            icon={<PageIcon name="plan" className="size-8" />}
            title="Instructions"
            description={course ? 'Shown to students before they start.' : 'Shown to everyone before they start.'}
            action={
              b.canEdit && (
                <Button asChild variant="outline" size="sm">
                  <Link href={here('instructions')} scroll={false}>
                    <PencilSimpleIcon /> Edit
                  </Link>
                </Button>
              )
            }
          >
            {a.instructions ? (
              <RichTextView doc={a.instructions} />
            ) : (
              <p className="text-muted-foreground text-[0.8125rem]">No instructions yet.</p>
            )}
          </Section>
        </div>
      )}
      {tab === 'share' && b.canEdit && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {who && <WhoTakesSection who={who} here={here} workspace={workspace} />}
          {a.status !== 'draft' && <ChancesSection chances={chances} here={here} aid={aid} />}
          {who && <HelpersSection who={who} here={here} />}
          <ShareLinks links={links} qr={qr} here={here} aid={aid} draft={a.status === 'draft'} course={course} />
          <ExtraTime b={b} here={here} />
        </div>
      )}

      {b.canEdit && open === 'settings' && <SettingsDialog key={open} b={b} />}
      {b.has.proctoring && editQuestions && open === 'proctoring' && <ProctoringDialog key={open} b={b} />}
      {b.canRelease && open === 'results' && <ResultRulesDialog key={open} b={b} />}
      {b.canEdit && open === 'instructions' && (
        <FormDialog
          key={open}
          openParam="instructions"
          icon={<PageIcon name="plan" className="size-8" />}
          title="Instructions"
          description="What students read before they start: what to bring, how long it takes, how it is marked."
          action={saveInstructions}
          submitLabel="Save changes"
          successMessage="Instructions saved."
        >
          {ref}
          <RichTextEditor
            name="instructions"
            label="Instructions"
            initial={a.instructions}
            placeholder="Answer all questions…"
          />
          <FieldErrors name="instructions" />
        </FormDialog>
      )}
      {b.canEdit && open === 'link' && <NewLinkDialog aid={aid} course={course} />}
      {b.canEdit && open === 'extra' && <ExtraTimeDialog aid={aid} />}
      {who && open === 'who' && (
        <WhoTakesDialog
          action={giveTest}
          thing={ref}
          to={who.to}
          batches={batches}
          inBatches={who.batches.map((run) => run.id)}
          words={wordsFor(viewer.workspace?.kind ?? 'institute')}
          groups={groups}
          chosen={who.groups.map((g) => g.id)}
          named={named}
          workspace={workspace}
          students={who.students}
          byLink
          description="Links stay a section of their own, and work beside any of these."
          successMessage="Saved. Those it is new for are told once it is published."
        />
      )}
      {who && open === 'helpers' && <HelpersDialog aid={aid} who={who} />}
      {b.canEdit && a.status !== 'draft' && open === 'chance' && (
        <ChanceDialog aid={aid} groups={groups} released={a.state === 'results'} />
      )}
      {b.canEdit && inviting && (
        <InviteToTest
          key={open}
          assessmentId={aid}
          link={{ id: inviting.id, label: inviting.label, accessCode: inviting.accessCode }}
          openParam={open ?? ''}
        />
      )}
      {editQuestions && open && (editItem || newType) && (
        <QuestionDialog
          key={open}
          openParam={open}
          title={`${editItem && b.aiDrafts.includes(a.items.indexOf(editItem) + 1) ? 'Review the AI draft · ' : ''}Question ${editItem ? a.items.indexOf(editItem) + 1 : a.items.length + 1} · ${ITEM_LABEL[editItem?.type ?? newType ?? 'text']}`}
          type={editItem?.type ?? newType ?? 'text'}
          item={editItem}
          action={saveItem}
          hidden={
            <>
              {ref}
              {editItem && <input type="hidden" name="itemId" value={editItem.id} />}
            </>
          }
          outcomes={b.has.outcomes}
          cos={course && b.has.outcomes ? b.cos : null}
          credit={b.credit}
          sections={b.sections}
          languages={b.languages}
          ai={b.aiReady}
        />
      )}
      {fixing && open && (
        <PutItRightDialog key={open} b={b} item={fixing} n={a.items.indexOf(fixing) + 1} openParam={open} />
      )}
      {editQuestions && (open === 'section' || editingSection) && (
        <SectionDialog key={open} b={b} section={editingSection} openParam={open ?? 'section'} />
      )}
      {createWithAi && open === 'ai' && (
        <AiDraftDialog
          key={open}
          action={draftIntoTest}
          hidden={ref}
          description="AI writes drafts with keys and explanations into this test, marked “AI draft”. Open and save each to accept it, or approve them all; the test cannot be published until you have."
          successMessage="Creating them now. They appear below marked “AI draft” in a minute or two, and you get a notification."
          types={aiTypes}
          max={aiRoom}
          cos={course ? b.cos : []}
          aiReady={b.aiReady}
        />
      )}
      {picking && (
        <BankPicker
          key={`${bfrom}-${bq}-${btopic}`}
          b={b}
          rows={picking}
          base={base}
          bq={bq}
          shared={!course && bfrom === 'shared'}
        />
      )}
    </>
  );
}

function QuestionRow({
  item,
  n,
  b,
  aiDraft,
  editable,
  here,
  section,
}: {
  item: TeacherItem;
  n: number;
  b: Builder;
  aiDraft: boolean;
  editable: boolean;
  here: (name: string) => string;
  section: string | null;
}) {
  const codes = item.coIds.flatMap((id) => b.cos.find((co) => co.id === id)?.code ?? []);
  const corrected = b.corrections.find((c) => c.itemId === item.id);
  const how =
    item.type === 'text' || item.type === 'file'
      ? item.rubric
        ? `Rubric · ${item.rubric.length} criteria`
        : item.type === 'file'
          ? 'Photo or PDF · you mark it'
          : 'You mark it'
      : item.key && 'tolerance' in item.key
        ? `Marked automatically · ±${item.key.tolerance}`
        : 'Marked automatically';
  return (
    <div className="flex min-w-0 items-center gap-3 py-1">
      <span className="bg-muted grid size-6 shrink-0 place-items-center rounded-sm text-xs font-semibold tabular-nums">
        {n}
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="truncate text-[0.8125rem] font-medium">{plain(item.prompt)}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="bg-muted rounded-sm px-1.5 py-px text-[0.6875rem] font-medium">{ITEM_LABEL[item.type]}</span>
          {codes.map((code) => (
            <span
              key={code}
              className="bg-primary/8 text-primary ring-primary/15 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium ring-1"
            >
              {code}
            </span>
          ))}
          {b.credit && codes.length === 0 && (
            <span className="bg-warning/10 text-warning inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium">
              <WarningIcon className="size-3" /> No outcome
            </span>
          )}
          {b.has.outcomes && item.bloomLevel && <BloomChip level={item.bloomLevel} />}
          {aiDraft && (
            <span className="bg-gold/10 text-gold inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium">
              <PageIcon name="sparkle" className="size-3.5" /> AI draft · review it
            </span>
          )}
          {section && <span className="text-muted-foreground text-xs">{section} ·</span>}
          <span className="text-muted-foreground text-xs">
            {how}
            {item.second && ` · in ${LANGUAGES[item.second.first]} and ${LANGUAGES[item.second.language]}`}
          </span>
          {corrected && (
            <span
              className="bg-primary/8 text-primary rounded-sm px-1.5 py-px text-[0.6875rem] font-medium"
              title={corrected.reason}
            >
              Put right · {CORRECTION_LABEL[corrected.kind]}
            </span>
          )}
        </div>
      </div>
      <span className="text-[0.8125rem] font-medium whitespace-nowrap tabular-nums">
        {item.maxMarks} mark{item.maxMarks === 1 ? '' : 's'}
      </span>
      {aiDraft && editable && (
        <Button asChild variant="outline" size="sm">
          <Link href={here(`item-${item.id}`)} scroll={false}>
            Review
          </Link>
        </Button>
      )}
      {b.canEdit && (
        <RowMenu
          label={`Question ${n}`}
          move={{
            id: item.id,
            ids: b.assessment.items.map((i) => i.id),
            action: reorderItems,
            fields: { assessmentId: b.assessment.id },
          }}
          items={[
            ...(editable
              ? ([
                  { kind: 'link', label: 'Edit', href: here(`item-${item.id}`), icon: <PencilSimpleIcon /> },
                  { kind: 'moves' },
                ] as const)
              : []),
            // M20b (TST-04, J4): once anyone has started, a wrong key is put right here, and taken back.
            ...(b.locked && !corrected
              ? ([{ kind: 'link', label: 'Put it right', href: here(`fix-${item.id}`), icon: <WrenchIcon /> }] as const)
              : []),
            ...(b.locked && corrected
              ? ([
                  {
                    kind: 'action',
                    label: 'Take this back',
                    icon: <ArrowCounterClockwiseIcon />,
                    action: takeBackCorrection,
                    fields: { assessmentId: b.assessment.id, itemId: item.id },
                    confirm: {
                      title: `Take back the correction of question ${n}?`,
                      message: 'Everyone is marked again as before, and told if their total changes.',
                      confirmLabel: 'Take it back',
                    },
                  },
                ] as const)
              : []),
            {
              kind: 'action',
              label: 'Save to the bank',
              icon: <DatabaseIcon />,
              action: copyToBank,
              fields: { assessmentId: b.assessment.id, 'itemIds[]': [item.id] },
            },
            ...(editable
              ? ([
                  { kind: 'separator' },
                  {
                    kind: 'action',
                    label: 'Delete',
                    icon: <TrashIcon />,
                    destructive: true,
                    action: deleteItem,
                    fields: { assessmentId: b.assessment.id, itemId: item.id },
                    confirm: {
                      title: `Delete question ${n}?`,
                      message: 'Its marks come off the assessment’s total.',
                      confirmLabel: 'Delete',
                      destructive: true,
                    },
                  },
                ] as const)
              : []),
          ]}
        />
      )}
    </div>
  );
}

const attemptsText = ({ attemptsAllowed, attemptPolicy }: Builder['assessment']) =>
  attemptsAllowed === 1 ? '1' : `${attemptsAllowed} · ${attemptPolicy} counts`;

const shuffleText = ({ shuffleItems, shuffleOptions }: Builder['assessment']) =>
  shuffleItems && shuffleOptions
    ? 'Questions and options'
    : shuffleItems
      ? 'Questions'
      : shuffleOptions
        ? 'Options'
        : 'No';

const LATE: Record<LateRule, string> = { ask: 'Ask me', count: 'Count them' };

function SettingsDialog({ b }: { b: Builder }) {
  const a = b.assessment;
  // Once students have started only the title and dates change; the rest is text on the page behind.
  const fixed = b.locked;
  const when = (
    <>
      <Field name="title" label="Title">
        <Input name="title" required minLength={3} maxLength={160} defaultValue={a.title} />
      </Field>
      <div role="group" aria-label="When it is open" className="grid gap-5 sm:grid-cols-2">
        <Field name="opensAt" label="Opens">
          <Input name="opensAt" type="datetime-local" required defaultValue={istLocal(a.opensAt)} />
        </Field>
        <Field name="closesAt" label="Closes">
          <Input name="closesAt" type="datetime-local" required defaultValue={istLocal(a.closesAt)} />
        </Field>
      </div>
      <Field name="lateUntil" label="Late hand-ins until" hint="Late hand-ins are flagged. Leave it empty for none.">
        <Input
          name="lateUntil"
          type="datetime-local"
          defaultValue={a.lateUntil ? istLocal(a.lateUntil) : ''}
          className="sm:max-w-60"
        />
      </Field>
      {b.parts.length > 0 && <CountsTowardField parts={b.parts} value={a.countsToward} />}
    </>
  );
  const late = (
    <Choice
      name="lateAnswers"
      label="Answers that arrive after the end"
      hint="A phone can lose its connection in the last minutes. Its answers arrive later."
      options={LATE_RULES.map((value) => ({ value, label: LATE[value] }))}
      defaultValue={a.lateAnswers}
    />
  );
  return (
    <FormDialog
      openParam="settings"
      steps={fixed ? 1 : 2}
      icon={<PageIcon name="settings" className="size-8" />}
      title="Settings"
      description={
        fixed
          ? `Students have started, so only the title, the dates${b.parts.length > 0 ? ', what it counts toward' : ''} and what becomes of late answers can change.`
          : 'Times are Indian Standard Time.'
      }
      action={updateAssessmentSettings}
      submitLabel="Save changes"
      successMessage="Settings saved."
    >
      <input type="hidden" name="assessmentId" value={a.id} />
      {fixed ? (
        <>
          {when}
          {late}
        </>
      ) : (
        <>
          <DialogStep n={1}>{when}</DialogStep>
          <DialogStep n={2}>
            <Field
              name="durationMin"
              label="Time limit"
              hint="It runs from when each student starts. Leave it empty for none."
            >
              <NumberInput name="durationMin" min={1} max={600} unit="minutes" defaultValue={a.durationMin ?? ''} />
            </Field>
            <div className="group/attempts grid gap-5">
              <Choice
                name="attemptsAllowed"
                label="Attempts"
                options={Array.from({ length: 10 }, (_, i) => ({
                  value: String(i + 1),
                  label: String(i + 1),
                  flag: i > 0 ? true : undefined,
                }))}
                defaultValue={String(a.attemptsAllowed)}
              />
              <div className="hidden group-has-[[data-flag]:is(:checked,[data-state=checked])]/attempts:block">
                <Choice
                  name="attemptPolicy"
                  label="Which attempt counts"
                  options={[
                    { value: 'best', label: 'The best one' },
                    { value: 'last', label: 'The last one' },
                  ]}
                  defaultValue={a.attemptPolicy}
                />
              </div>
            </div>
            <div className="grid gap-2.5 text-sm">
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  name="shuffleItems"
                  defaultChecked={a.shuffleItems}
                  className="accent-foreground size-4"
                />
                Shuffle the questions for each student
              </label>
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  name="shuffleOptions"
                  defaultChecked={a.shuffleOptions}
                  className="accent-foreground size-4"
                />
                Shuffle the options of each question
              </label>
            </div>
            {late}
          </DialogStep>
        </>
      )}
    </FormDialog>
  );
}

const RELEASE: Record<Builder['results']['release'], { label: string; hint: string }> = {
  manual: { label: 'By hand', hint: 'You publish them once it closes and every hand-in is marked.' },
  on_close: {
    label: 'By themselves once it closes',
    hint: 'Published within the hour after it closes, once nobody is writing and every hand-in is marked.',
  },
  instant: {
    label: 'Each person’s at once',
    hint: 'Each person sees their marks as soon as their attempt is marked; ranks wait for the published results.',
  },
};

// TP-11: when the results go out and what they show. They change no mark, so they can change at any time.
function ResultRules({ b, here }: { b: Builder; here: (name: string) => string }) {
  const r = b.results;
  const rows: [string, string][] = [
    ['Released', RELEASE[r.release].label],
    [
      'Shows',
      r.showAnswers && r.showExplanations
        ? 'Marks, answers and explanations'
        : r.showAnswers
          ? 'Marks and the right answers'
          : r.showExplanations
            ? 'Marks and explanations'
            : 'Marks only',
    ],
    ['Leaderboard', r.leaderboard ? `The first ${RESULT_LIMITS.leaderboard}` : 'Off'],
    ['Bands', r.bands.length > 0 ? r.bands.map((band) => `${band.label} ${band.minPct} %+`).join(' · ') : 'None'],
    ['Certificates', r.certificateFromPct === null ? 'None' : `From ${r.certificateFromPct} %`],
  ];
  return (
    <Section
      fold
      icon={<PageIcon name="results" className="size-8" />}
      title="Results"
      description="When they go out and what people see."
      action={
        b.canRelease && (
          <Button asChild variant="outline" size="sm">
            <Link href={here('results')} scroll={false}>
              <PencilSimpleIcon /> Edit
            </Link>
          </Button>
        )
      }
    >
      <dl className="grid gap-2 text-[0.8125rem]">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="border-border/70 flex justify-between gap-3 border-b pb-2 last:border-0 last:pb-0"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function ResultRulesDialog({ b }: { b: Builder }) {
  const r = b.results;
  const check = (name: string, label: string, on: boolean) => (
    <label className="flex items-center gap-2.5 text-sm">
      <input type="checkbox" name={name} value="true" defaultChecked={on} className="accent-foreground size-4" />
      {label}
    </label>
  );
  return (
    <FormDialog
      openParam="results"
      steps={2}
      icon={<PageIcon name="results" className="size-8" />}
      title="Results"
      description="None of this changes a mark."
      action={saveResultRules}
      submitLabel="Save changes"
      successMessage="Results settings saved."
    >
      <input type="hidden" name="assessmentId" value={b.assessment.id} />
      <DialogStep n={1}>
        <Choice
          name="release"
          label="When they go out"
          options={RELEASE_RULES.map((rule) => ({
            value: rule,
            label: RELEASE[rule].label,
            detail: RELEASE[rule].hint,
          }))}
          defaultValue={r.release}
        />
        <fieldset className="grid gap-2.5">
          <legend className="mb-2.5 text-sm font-medium">With the marks, show</legend>
          {check('showAnswers', 'The right answers', r.showAnswers)}
          {check('showExplanations', 'The explanations', r.showExplanations)}
          {check('leaderboard', `A leaderboard of the first ${RESULT_LIMITS.leaderboard}, by name`, r.leaderboard)}
        </fieldset>
      </DialogStep>
      <DialogStep n={2}>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">
            Bands<span className="text-muted-foreground font-normal"> (optional)</span>
          </legend>
          <p className="text-muted-foreground mb-1 text-xs">
            A name for each score from a percentage up. Each person sees the highest band they reach.
          </p>
          <MoreRows
            start={Math.max(2, r.bands.length)}
            noun="a band"
            rows={Array.from({ length: Math.max(RESULT_LIMITS.bands, r.bands.length) }, (_, row) => (
              <div key={row} className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                <Input
                  name="bandLabel[]"
                  defaultValue={r.bands[row]?.label ?? ''}
                  maxLength={RESULT_LIMITS.bandLabel}
                  placeholder={['Recommended', 'Waitlist'][row]}
                  aria-label={`Band ${row + 1} name`}
                />
                <NumberInput
                  name="bandMin[]"
                  min={0}
                  max={100}
                  step="any"
                  unit="%"
                  defaultValue={r.bands[row]?.minPct ?? ''}
                  aria-label={`Band ${row + 1}, from this percentage`}
                />
              </div>
            ))}
          />
          <FieldErrors name="bandLabel[]" />
        </fieldset>
        <Field
          name="certificateFrom"
          label="Certificate from"
          hint={`Everyone who reaches this can download a certificate, with a code anyone can check on ${BRAND.product}. Leave it empty for none.`}
        >
          <NumberInput
            name="certificateFrom"
            min={0}
            max={100}
            step="any"
            unit="%"
            defaultValue={r.certificateFromPct ?? ''}
          />
        </Field>
      </DialogStep>
    </FormDialog>
  );
}

// TP-08: how the test is proctored. Like the other settings it is fixed once anyone has started.
function Proctoring({ b, here }: { b: Builder; here: (name: string) => string }) {
  const p = b.proctoring;
  const rows: [string, string][] = p
    ? [
        ['Full screen', p.fullscreen ? 'Required' : 'Not required'],
        ['Camera snapshots', p.camera ? `Every ${p.snapshotEverySec} s` : 'Off'],
        ['Copy, paste, right-click', p.blockCopy ? 'Blocked' : 'Allowed, and recorded'],
        ['Serious warnings', p.hardLimit > 0 ? `Handed in at the ${ordinal(p.hardLimit)}` : 'Recorded only'],
        ['Penalty', p.penaltyEach > 0 ? `${p.penaltyEach} mark${p.penaltyEach === 1 ? '' : 's'} each` : 'None'],
      ]
    : [];
  return (
    <Section
      fold
      icon={<PageIcon name="signin" className="size-8" />}
      title="Proctoring"
      description={
        p
          ? 'Leaving the page, a second tab or device and lost connections are recorded.'
          : 'Off: nothing is watched while people write.'
      }
      action={
        b.canEdit &&
        !b.locked && (
          <Button asChild variant="outline" size="sm">
            <Link href={here('proctoring')} scroll={false}>
              <PencilSimpleIcon /> {p ? 'Edit' : 'Turn on'}
            </Link>
          </Button>
        )
      }
    >
      {p && (
        <dl className="grid gap-2 text-[0.8125rem]">
          {rows.map(([label, value]) => (
            <div
              key={label}
              className="border-border/70 flex justify-between gap-3 border-b pb-2 last:border-0 last:pb-0"
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Section>
  );
}

function ProctoringDialog({ b }: { b: Builder }) {
  const p = b.proctoring;
  const check = (name: string, label: string, hint: string, on: boolean) => (
    <label className="flex items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        name={name}
        defaultChecked={on}
        data-flag
        className="accent-foreground mt-0.5 size-4 shrink-0"
      />
      <span className="grid gap-0.5">
        {label}
        <span className="text-muted-foreground text-xs">{hint}</span>
      </span>
    </label>
  );
  return (
    <FormDialog
      openParam="proctoring"
      icon={<PageIcon name="signin" className="size-8" />}
      title="Proctoring"
      description="Everyone sees what is watched before they start. It cannot change once someone has."
      action={saveProctoring}
      submitLabel="Save changes"
      successMessage="Proctoring saved."
    >
      <input type="hidden" name="assessmentId" value={b.assessment.id} />
      <div className="group/proctor grid gap-5">
        {check(
          'enabled',
          'Proctor this test',
          'Records leaving the page, opening it in a second tab or on another device, and lost connections.',
          p !== null,
        )}
        <div className="hidden gap-5 border-t pt-5 group-has-[[name=enabled]:checked]/proctor:grid">
          {check(
            'fullscreen',
            'Require full screen',
            'Leaving it is a serious warning. Phones that cannot go full screen cannot take the test.',
            p?.fullscreen ?? true,
          )}
          {check(
            'blockCopy',
            'Block copy, paste and right-click',
            'Tries are recorded as minor warnings.',
            p?.blockCopy ?? true,
          )}
          <div className="group/camera grid gap-4">
            {check(
              'camera',
              'Take camera snapshots',
              'A still picture now and then, no video or sound. Only the test’s staff see them.',
              p?.camera ?? false,
            )}
            <div className="hidden pl-6.5 group-has-[[name=camera]:checked]/camera:block">
              <Field name="snapshotEverySec" label="One every">
                <NumberInput
                  name="snapshotEverySec"
                  min={30}
                  max={600}
                  unit="seconds"
                  required
                  defaultValue={p?.snapshotEverySec ?? 60}
                />
              </Field>
            </div>
          </div>
          <div role="group" aria-label="Serious warnings" className="grid grid-cols-2 items-start gap-5">
            <Field name="hardLimit" label="Hand in at serious warning" hint="0 only records them.">
              <NumberInput
                name="hardLimit"
                min={0}
                max={PROCTOR_LIMITS.hardLimit}
                required
                defaultValue={p?.hardLimit ?? 3}
              />
            </Field>
            <Field name="penaltyEach" label="Marks off for each" hint="0 for none. A grader can waive it.">
              <NumberInput
                name="penaltyEach"
                min={0}
                max={1000}
                step={0.01}
                required
                defaultValue={p?.penaltyEach ?? 0}
              />
            </Field>
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

// TP-05, TP-06 (mock-up "Sections and papers"): each section's rules as chips with its ⋮, and how many different
// papers the bank can make — or what it is short of.
function Sections({ b, editable, here }: { b: Builder; editable: boolean; here: (name: string) => string }) {
  if (b.sections.length === 0 && !editable) return null;
  const codeOf = new Map(b.cos.map((co) => [co.id, co.code]));
  const chip = 'bg-muted rounded-sm px-1.5 py-0.5 text-[0.6875rem] font-medium';
  return (
    <Section
      icon={<PageIcon name="lessons" className="size-8" />}
      title="Sections and papers"
      description={
        b.sections.length === 0
          ? 'Split the test into parts with their own time and order, or draw questions from the bank for each person.'
          : 'Each person gets their own paper by these rules.'
      }
      action={
        editable &&
        b.sections.length < ASSESSMENT_LIMITS.sections && (
          <Button asChild variant="outline" size="sm">
            <Link href={here('section')} scroll={false}>
              <PlusIcon /> Add section
            </Link>
          </Button>
        )
      }
    >
      {b.sections.length > 0 && (
        <ol className="grid gap-3">
          {b.sections.map((section, i) => {
            const draw = section.draw;
            const mix = draw && draw.easy + draw.medium + draw.hard > 0;
            return (
              <li key={section.id} className="ring-border/70 grid gap-2 rounded-md p-3 ring-1">
                <div className="flex items-center gap-2">
                  <b className="text-[0.875rem] font-semibold">
                    {i + 1} · {section.title}
                  </b>
                  {section.locked && (
                    <span className="bg-warning/10 text-warning inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium">
                      <LockSimpleIcon className="size-3" /> No going back
                    </span>
                  )}
                  {editable && (
                    <span className="ml-auto">
                      <RowMenu
                        label={section.title}
                        move={{
                          id: section.id,
                          ids: b.sections.map((s) => s.id),
                          action: reorderSections,
                          fields: { assessmentId: b.assessment.id },
                        }}
                        items={[
                          {
                            kind: 'link',
                            label: 'Edit',
                            href: here(`section-${section.id}`),
                            icon: <PencilSimpleIcon />,
                          },
                          { kind: 'moves' },
                          { kind: 'separator' },
                          {
                            kind: 'action',
                            label: 'Delete',
                            icon: <TrashIcon />,
                            destructive: true,
                            action: deleteSection,
                            fields: { assessmentId: b.assessment.id, sectionId: section.id },
                            confirm: {
                              title: `Delete “${section.title}”?`,
                              message: 'Only an empty section can go: move or delete its questions first.',
                              confirmLabel: 'Delete',
                              destructive: true,
                            },
                          },
                        ]}
                      />
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className={chip}>
                    {section.questions - (draw?.count ?? 0)} own question
                    {section.questions - (draw?.count ?? 0) === 1 ? '' : 's'}
                  </span>
                  {draw && (
                    <>
                      <span className={chip}>
                        {draw.count} drawn from{' '}
                        {b.offeringId ? 'the bank' : draw.from === 'shared' ? 'the shared bank' : 'your bank'}
                      </span>
                      <span className={chip}>
                        {mix ? `Easy ${draw.easy}% · medium ${draw.medium}% · hard ${draw.hard}%` : 'Any level'}
                      </span>
                      <span className={chip}>
                        {draw.marksEach} mark{draw.marksEach === 1 ? '' : 's'} each
                        {draw.negativeEach > 0 ? ` · −${draw.negativeEach} if wrong` : ''}
                      </span>
                      {draw.coIds.length > 0 && (
                        <span className={chip}>{draw.coIds.map((id) => codeOf.get(id) ?? '').join(', ')}</span>
                      )}
                      {draw.topics.length > 0 && <span className={chip}>Topics: {draw.topics.join(', ')}</span>}
                    </>
                  )}
                  <span className={chip}>
                    {section.durationMin
                      ? `${formatDuration(section.durationMin * 60)} of its own`
                      : 'Shares the test time'}
                  </span>
                  {section.passage && <span className={chip}>With a passage</span>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {b.bank.papers !== null &&
        (b.bank.shortfalls.length === 0 ? (
          <p className="text-success flex items-center gap-2 text-[0.8125rem] font-medium">
            <CheckCircleIcon weight="fill" className="size-4" />
            The bank can make {b.bank.papers >= PAPERS_CAP
              ? 'over a million'
              : b.bank.papers.toLocaleString('en-IN')}{' '}
            different paper
            {b.bank.papers === 1 ? '' : 's'} with these rules.
          </p>
        ) : (
          <ul className="text-warning grid gap-1 text-[0.8125rem] font-medium">
            {b.bank.shortfalls.map((text) => (
              <li key={text} className="flex items-center gap-2">
                <WarningIcon weight="fill" className="size-4" /> {text}.
              </li>
            ))}
          </ul>
        ))}
    </Section>
  );
}

function SectionDialog({
  b,
  section,
  openParam,
}: {
  b: Builder;
  section: BuilderSection | undefined;
  openParam: string;
}) {
  const draw = section?.draw;
  return (
    <FormDialog
      openParam={openParam}
      steps={2}
      icon={<PageIcon name="lessons" className="size-8" />}
      title={section ? `Section · ${section.title}` : 'New section'}
      description="A part of the test with its own time, its own text, or questions drawn from the bank."
      action={saveSection}
      submitLabel={section ? 'Save changes' : 'Add section'}
      successMessage="Section saved."
    >
      <input type="hidden" name="assessmentId" value={b.assessment.id} />
      {section && <input type="hidden" name="sectionId" value={section.id} />}
      <DialogStep n={1}>
        <Field name="title" label="Name">
          <Input
            name="title"
            required
            maxLength={ASSESSMENT_LIMITS.sectionTitle}
            defaultValue={section?.title ?? ''}
            placeholder="Aptitude"
          />
        </Field>
        <Field name="durationMin" label="Its own time" hint="Leave it empty to share the test’s time.">
          <NumberInput name="durationMin" min={1} max={600} unit="minutes" defaultValue={section?.durationMin ?? ''} />
        </Field>
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            name="locked"
            value="true"
            defaultChecked={section?.locked ?? false}
            className="accent-foreground mt-0.5 size-4 shrink-0"
          />
          <span className="grid">
            No going back
            <span className="text-muted-foreground text-xs">
              Once someone leaves it, its answers cannot change. The sections after it open only then.
            </span>
          </span>
        </label>
        <MoreOptions title="Passage" note="A text beside its questions" open={Boolean(section?.passage)}>
          <RichTextEditor
            name="passage"
            label="Passage"
            initial={section?.passage}
            placeholder="The text the questions are about…"
          />
          <FieldErrors name="passage" />
        </MoreOptions>
      </DialogStep>
      <DialogStep n={2}>
        <p className="text-muted-foreground text-sm">
          Each person can get their own questions from {b.offeringId ? 'the course’s bank' : 'a bank'}, besides the
          section’s own. Only questions marked automatically are drawn.
        </p>
        {/* M20b (J8): a standalone test draws from one's own bank or the workspace's shared one. */}
        {!b.offeringId && (
          <Choice
            name="drawFrom"
            label="Draw from"
            options={[
              { value: 'own', label: 'Your bank' },
              { value: 'shared', label: 'The shared bank' },
            ]}
            defaultValue={draw?.from ?? 'own'}
          />
        )}
        <Field name="drawCount" label="How many to draw" hint="Leave it empty to draw none.">
          <NumberInput name="drawCount" min={1} max={ASSESSMENT_LIMITS.items} defaultValue={draw?.count ?? ''} />
        </Field>
        <div role="group" aria-label="Marks for each drawn question" className="grid grid-cols-2 gap-5 sm:max-w-sm">
          <Field name="marksEach" label="Marks each">
            <NumberInput
              name="marksEach"
              min={0.01}
              max={1000}
              step={0.01}
              defaultValue={draw?.marksEach ?? ''}
              className="w-full"
            />
          </Field>
          <Field name="negativeEach" label="Taken off if wrong">
            <NumberInput
              name="negativeEach"
              min={0}
              max={1000}
              step={0.01}
              required
              defaultValue={draw?.negativeEach ?? 0}
              className="w-full"
            />
          </Field>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Mix of levels</legend>
          <div className="flex flex-wrap gap-5">
            {(['easy', 'medium', 'hard'] as const).map((level) => (
              <label key={level} className="grid gap-1.5 text-xs">
                <span className="text-muted-foreground capitalize">{level}</span>
                <NumberInput name={level} min={0} max={100} unit="%" required defaultValue={draw?.[level] ?? 0} />
              </label>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">They add up to 100. Leave all three at 0 for any level.</p>
          <FieldErrors name="easy" />
        </fieldset>
        <MoreOptions
          title="Only some questions"
          note={b.offeringId ? 'By outcome or topic' : 'By topic'}
          open={Boolean(draw && draw.coIds.length + draw.topics.length > 0)}
        >
          {b.offeringId && b.cos.length > 0 && (
            <Several
              name="drawCos[]"
              label="On these outcomes"
              optional
              options={b.cos.map((co) => ({ value: co.id, label: co.code, detail: co.statement }))}
              defaultValue={draw?.coIds}
            />
          )}
          <Field
            name="drawTopics"
            label="On these topics"
            hint={
              b.bank.topics.length > 0
                ? `Separated by commas. In the bank: ${b.bank.topics.map((t) => `${t.topic} (${t.questions})`).join(', ')}.`
                : 'Separated by commas.'
            }
          >
            <Input
              name="drawTopics"
              maxLength={400}
              defaultValue={draw?.topics.join(', ') ?? ''}
              placeholder="arrays, pointers"
            />
          </Field>
        </MoreOptions>
      </DialogStep>
    </FormDialog>
  );
}

// TP-05: questions copied from the bank into this test (its course's bank, or the owner's own for a standalone test).
function BankPicker({
  b,
  rows,
  base,
  bq,
  shared,
}: {
  b: Builder;
  rows: BankRow[];
  base: string;
  bq: string | undefined;
  shared: boolean;
}) {
  return (
    <FormDialog
      openParam="bank"
      size="wide"
      icon={<PageIcon name="bank" className="size-8" />}
      title="Add from the bank"
      description={`Copies questions from ${b.offeringId ? 'the course’s' : shared ? 'the shared' : 'your'} bank into this test. Changing them here leaves the bank as it is.`}
      preface={
        <>
          {/* M20b (J8): one's own bank, or the workspace's shared one. */}
          {!b.offeringId && (
            <FilterForm action={base}>
              <input type="hidden" name="new" value="bank" />
              <Choice
                name="bfrom"
                label="Bank"
                none="Mine"
                options={[{ value: 'shared', label: 'Shared' }]}
                defaultValue={shared ? 'shared' : ''}
              />
            </FilterForm>
          )}
          {(bq || rows.length === BANK_LIMITS.pick) && (
            <Form action={base} scroll={false} className="flex gap-2">
              <input type="hidden" name="new" value="bank" />
              {shared && <input type="hidden" name="bfrom" value="shared" />}
              <Input
                type="search"
                name="bq"
                defaultValue={bq}
                placeholder="Search the whole bank"
                aria-label="Search the whole bank"
              />
              <Button type="submit" variant="outline">
                Search
              </Button>
            </Form>
          )}
        </>
      }
      action={addFromBank}
      submitLabel="Add questions"
      successMessage="Questions added."
    >
      <input type="hidden" name="assessmentId" value={b.assessment.id} />
      {shared && <input type="hidden" name="shared" value="true" />}
      {b.sections.length > 0 && (
        <Choice
          name="sectionId"
          label="Into section"
          options={b.sections.map((section) => ({ value: section.id, label: section.title }))}
          defaultValue={b.sections[0].id}
        />
      )}
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-[0.8125rem]">
          Nothing in the bank fits this test{bq ? ' and that search' : ''}. Add questions on the{' '}
          <Link
            href={b.offeringId ? `/courses/${b.offeringId}/bank` : '/tests/bank'}
            className="text-primary underline"
          >
            question bank
          </Link>{' '}
          page.
        </p>
      ) : (
        <Several
          name="bankItemIds[]"
          label="Questions"
          options={rows.map((row) => ({
            value: row.id,
            label: row.question,
            detail: [ITEM_LABEL[row.type], row.difficulty, row.topic, row.coCodes.join(', '), row.detail]
              .filter(Boolean)
              .join(' · '),
          }))}
          searchLabel="Search these questions"
          single
        />
      )}
    </FormDialog>
  );
}

// TP-07: extra minutes for one person (an accommodation, or a lost connection): added to their time limit and to the
// closing time; a running attempt gets them at once.
function ExtraTime({ b, here }: { b: Builder; here: (name: string) => string }) {
  return (
    <Section
      icon={<PageIcon name="session" className="size-8" />}
      title="Extra time"
      description="For one person, added to their time and the closing time."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={here('extra')} scroll={false}>
            <PlusIcon /> Give extra time
          </Link>
        </Button>
      }
    >
      {b.extraTime.length === 0 ? (
        <p className="text-muted-foreground text-[0.8125rem]">Nobody has extra time.</p>
      ) : (
        <ul className="grid gap-2">
          {b.extraTime.map((entry) => (
            <li key={entry.userId} className="flex items-center gap-2 text-[0.8125rem]">
              <span className="grid min-w-0 flex-1">
                <b className="truncate font-medium">{entry.name}</b>
                <span className="text-muted-foreground truncate text-xs">{entry.contact}</span>
              </span>
              <span className="tabular-nums">+{entry.minutes} min</span>
              <ActionForm
                action={setExtraTime}
                submitLabel={`Take away ${entry.name}’s extra time`}
                submitVariant="outline"
                submitIcon={<XIcon />}
                iconOnly
              >
                <input type="hidden" name="assessmentId" value={b.assessment.id} />
                <input type="hidden" name="who" value={entry.who} />
                <input type="hidden" name="minutes" value="0" />
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ExtraTimeDialog({ aid }: { aid: string }) {
  return (
    <FormDialog
      openParam="extra"
      icon={<PageIcon name="session" className="size-8" />}
      title="Give extra time"
      description="Someone who is writing gets it at once."
      action={setExtraTime}
      submitLabel="Give extra time"
      successMessage="Extra time given."
    >
      <input type="hidden" name="assessmentId" value={aid} />
      <Field name="who" label="E-mail or roll number">
        <Input name="who" required maxLength={120} autoComplete="off" className="sm:max-w-sm" />
      </Field>
      <Field name="minutes" label="Extra time">
        <NumberInput name="minutes" min={1} max={600} unit="minutes" required />
      </Field>
    </FormDialog>
  );
}

const LINK_STATE: Record<ShareLink['state'], { label: string; tone: 'success' | 'warning' | 'secondary' }> = {
  open: { label: 'Open', tone: 'success' },
  off: { label: 'Turned off', tone: 'secondary' },
  expired: { label: 'Expired', tone: 'warning' },
  full: { label: 'Full', tone: 'warning' },
};

// TP-01: the test's share links, each with its address to copy, its QR code and its rules. "This class" lets LMS
// users in after they sign in; "Guests" lets outside people register with an email code.
function ShareLinks({
  links,
  qr,
  here,
  aid,
  draft,
  course,
}: {
  links: ShareLink[];
  qr: string[];
  here: (name: string) => string;
  aid: string;
  draft: boolean;
  course: boolean;
}) {
  return (
    <Section
      icon={<PageIcon name="globe" className="size-8" />}
      title="Share"
      description={draft ? 'Links work once you publish.' : 'Links that take people straight to this test.'}
      action={
        links.length < TEST_LIMITS.linksPerTest && (
          <Button asChild variant="outline" size="sm">
            <Link href={here('link')} scroll={false}>
              <PlusIcon /> New link
            </Link>
          </Button>
        )
      }
    >
      {links.length === 0 ? (
        <p className="text-muted-foreground text-[0.8125rem]">
          No links yet. Make one for your class, or one that outside people register through.
        </p>
      ) : (
        <ul className="grid gap-3">
          {links.map((link, i) => {
            const fields = { assessmentId: aid, linkId: link.id };
            const qrSrc = `data:image/svg+xml;utf8,${encodeURIComponent(qr[i] ?? '')}`;
            const audience: PageIconName = link.audience === 'guests' ? 'globe' : 'users';
            const rules = [
              link.audience === 'guests' ? 'Guests' : course ? 'This class' : `${BRAND.product} users`,
              link.accessCode && `code ${link.accessCode}`,
              `${link.uses}${link.maxUses ? ` of ${link.maxUses}` : ''} joined`,
              link.expiresAt && `until ${formatDateTime(link.expiresAt)}`,
              link.allowedDomains.length > 0 && link.allowedDomains.join(', '),
            ].filter(Boolean);
            return (
              <li key={link.id} className="ring-border/70 grid gap-2.5 rounded-md p-3 ring-1">
                <div className="flex items-start gap-2.5">
                  <span className="icon-chip size-8 shrink-0">
                    <PageIcon name={audience} className="size-7" />
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <b className="truncate text-[0.8125rem] font-semibold">{link.label}</b>
                    <span className="text-muted-foreground text-xs">{rules.join(' · ')}</span>
                  </span>
                  <Badge variant={LINK_STATE[link.state].tone}>{LINK_STATE[link.state].label}</Badge>
                  <RowMenu
                    label={link.label}
                    items={[
                      {
                        kind: 'link',
                        label: 'Invite by e-mail',
                        href: here(`invite-${link.id}`),
                        icon: <EnvelopeSimpleIcon />,
                      },
                      {
                        kind: 'action',
                        label: link.state === 'off' ? 'Turn on' : 'Turn off',
                        icon: <PowerIcon />,
                        action: setLinkActive,
                        fields: { ...fields, active: String(link.state === 'off') },
                      },
                      { kind: 'separator' },
                      link.uses === 0
                        ? {
                            kind: 'action',
                            label: 'Delete',
                            icon: <TrashIcon />,
                            destructive: true,
                            action: deleteLink,
                            fields,
                            confirm: {
                              title: `Delete “${link.label}”?`,
                              message: 'Its address stops working. Nobody has joined through it.',
                              confirmLabel: 'Delete',
                              destructive: true,
                            },
                          }
                        : {
                            kind: 'disabled',
                            label: 'Delete',
                            icon: <TrashIcon />,
                            reason: 'People joined through it. Turn it off instead.',
                          },
                    ]}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="bg-muted min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 text-xs">
                    {link.url.replace('https://', '')}
                  </span>
                  <CopyButton value={link.url} label="Copy" />
                </div>
                <details className="text-xs">
                  <summary className="text-muted-foreground w-fit cursor-pointer font-medium">QR code</summary>
                  <div className="mt-2 flex items-end gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element -- an inline SVG made on the server */}
                    <img src={qrSrc} alt={`QR code for ${link.label}`} className="size-36 rounded-sm bg-white p-1" />
                    <a href={qrSrc} download={`${link.label}.svg`} className="font-medium underline underline-offset-4">
                      Download
                    </a>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function NewLinkDialog({ aid, course }: { aid: string; course: boolean }) {
  return (
    <FormDialog
      openParam="link"
      icon={<PageIcon name="globe" className="size-8" />}
      title="New share link"
      description="It takes people straight to this test."
      action={createLink}
      submitLabel="Make the link"
      successMessage="Link made."
    >
      <input type="hidden" name="assessmentId" value={aid} />
      <Field name="label" label="Name" hint="For you, to tell links apart: “Round 1 · CSE applicants”.">
        <Input name="label" required maxLength={TEST_LIMITS.label} />
      </Field>
      <div className="group/who grid gap-5">
        <Choice
          name="audience"
          label="Who opens it"
          options={[
            {
              value: 'class',
              label: course ? 'This class' : `${BRAND.product} users`,
              detail: course ? 'Its students sign in first.' : 'Students and staff sign in first.',
            },
            ...(course
              ? []
              : [
                  {
                    value: 'guests',
                    label: 'Guests',
                    detail: 'Outside people register with a code sent to their e-mail.',
                    flag: true,
                  },
                ]),
          ]}
          defaultValue="class"
        />
        <MoreOptions title="Limits" note="A code, a number of people, a last day">
          <Field name="accessCode" label="Access code" hint="Asked before anyone joins. Give it with the link.">
            <Input
              name="accessCode"
              autoComplete="off"
              minLength={4}
              maxLength={TEST_LIMITS.code}
              className="sm:max-w-60"
            />
          </Field>
          <Field name="maxUses" label="At most">
            <NumberInput name="maxUses" min={1} max={100000} unit="people" />
          </Field>
          <Field name="expiresAt" label="Works until" hint="Indian Standard Time.">
            <Input name="expiresAt" type="datetime-local" className="sm:max-w-60" />
          </Field>
          <div className="hidden group-has-[[data-flag]:is(:checked,[data-state=checked])]/who:block">
            <Field
              name="allowedDomains"
              label="Only these e-mail domains"
              hint="Separated by commas. Leave it empty to let any address in."
            >
              <Input name="allowedDomains" maxLength={400} spellCheck={false} placeholder="example.edu, example.org" />
            </Field>
          </div>
        </MoreOptions>
      </div>
    </FormDialog>
  );
}

// --- M20b (TST-02, TST-03, TST-06): who takes a test on its own, its helpers, and second chances ---

const smallEdit = (href: string, label = 'Edit') => (
  <Button asChild variant="outline" size="sm">
    <Link href={href} scroll={false}>
      {label}
    </Link>
  </Button>
);

function WhoTakesSection({
  who,
  here,
  workspace,
}: {
  who: WhoTakes;
  here: (name: string) => string;
  workspace: string;
}) {
  const given =
    who.to === 'everyone'
      ? `Everyone in ${workspace}`
      : who.to === 'link'
        ? 'Only people with a link'
        : [...who.groups, ...who.batches].map((one) => one.name).join(', ') || 'People chosen by name';
  return (
    <Section
      icon={<PageIcon name="students" className="size-8" />}
      title="Who takes it"
      description="Those it is given to find it on their Home and are told when it is published."
      action={smallEdit(here('who'))}
    >
      <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[0.9375rem]">
        <dt className="text-muted-foreground">Given to</dt>
        <dd>{given}</dd>
        {who.to === 'chosen' && (
          <>
            <dt className="text-muted-foreground">By name</dt>
            <dd>
              {who.people.total.toLocaleString('en-IN')} {who.people.total === 1 ? 'person' : 'people'}
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">By link</dt>
        <dd>{who.byLink === 0 ? 'Nobody yet' : `${who.byLink.toLocaleString('en-IN')} joined`}</dd>
        <dt className="text-muted-foreground">Together</dt>
        <dd>
          <b className="font-semibold">
            {who.students.toLocaleString('en-IN')} {who.students === 1 ? 'student' : 'students'}
          </b>{' '}
          can take it
        </dd>
      </dl>
    </Section>
  );
}

function HelpersSection({ who, here }: { who: WhoTakes; here: (name: string) => string }) {
  return (
    <Section
      icon={<PageIcon name="users" className="size-8" />}
      title="Helpers"
      description="They watch it live, give minutes and mark. They cannot change or publish it."
      action={smallEdit(here('helpers'))}
    >
      {who.helpers.length === 0 ? (
        <p className="text-muted-foreground text-[0.8125rem]">Nobody helps with this test.</p>
      ) : (
        <ul className="grid gap-2 text-[0.9375rem]">
          {who.helpers.map((helper) => (
            <li key={helper.id}>{helper.name}</li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function HelpersDialog({ aid, who }: { aid: string; who: WhoTakes }) {
  return (
    <FormDialog
      openParam="helpers"
      icon={<PageIcon name="users" className="size-8" />}
      title="Helpers"
      description="People who work here. They see this test under Tests."
      action={setHelpers}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="assessmentId" value={aid} />
      <PeoplePicker
        name="userIds[]"
        label="Helpers"
        hint={`Up to ${ASSESSMENT_LIMITS.helpers}.`}
        initial={who.helpers.map((h) => ({ id: h.id, name: h.name, detail: '', staff: true }))}
        max={ASSESSMENT_LIMITS.helpers}
        scope="staff"
        placeholder="Name or e-mail"
      />
    </FormDialog>
  );
}

function ChancesSection({
  chances,
  here,
  aid,
}: {
  chances: WhoTakes['chances'];
  here: (name: string) => string;
  aid: string;
}) {
  return (
    <Section
      icon={<PageIcon name="deadline" className="size-8" />}
      title="Second chances"
      description="One more attempt for chosen people, in a time of their own."
      action={smallEdit(here('chance'), 'Give a second chance')}
    >
      {chances.length === 0 ? (
        <p className="text-muted-foreground text-[0.8125rem]">Nobody has a second chance.</p>
      ) : (
        <ul className="divide-border/70 grid divide-y">
          {chances.map((chance) => {
            const who = [
              ...chance.groups,
              ...(chance.people > 0 ? [`${chance.people} ${chance.people === 1 ? 'person' : 'people'}`] : []),
            ].join(', ');
            return (
              <li key={chance.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <span className="grid min-w-0 flex-1">
                  <b className="font-medium">{who}</b>
                  <span className="text-muted-foreground text-[0.8125rem]">
                    {formatWindow(chance.opensAt, chance.closesAt)}
                    {chance.reason && ` · ${chance.reason}`}
                  </span>
                </span>
                {chance.used ? (
                  <Badge variant="secondary">Used</Badge>
                ) : (
                  <ActionForm
                    action={takeBackChance}
                    submitLabel="Take back"
                    submitVariant="outline"
                    submitSize="sm"
                    confirm={{
                      title: 'Take back this second chance?',
                      message: `Nobody has used it yet. ${who} can then take the test only in its own time.`,
                    }}
                  >
                    <input type="hidden" name="assessmentId" value={aid} />
                    <input type="hidden" name="chanceId" value={chance.id} />
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

// J5: who, the two times and a reason; the attempt counts by the test's own rule.
function ChanceDialog({ aid, groups, released }: { aid: string; groups: GroupRow[]; released: boolean }) {
  const now = new Date();
  const opens = new Date(Math.ceil(now.getTime() / 3_600_000) * 3_600_000);
  return (
    <FormDialog
      openParam="chance"
      icon={<PageIcon name="deadline" className="size-8" />}
      title="Give a second chance"
      description="One more attempt, in its own time. It counts by the test’s rule, best or last."
      action={giveChance}
      submitLabel="Give a second chance"
      successMessage="Given. They are told in the app."
    >
      <input type="hidden" name="assessmentId" value={aid} />
      {released && (
        <p className="bg-warning/10 text-warning flex items-start gap-2 rounded-md px-3 py-2 text-[0.8125rem]">
          <WarningIcon className="mt-0.5 size-4 shrink-0" />
          The results of this test are out, so its answers may be known.
        </p>
      )}
      <PeoplePicker
        name="userIds[]"
        label="People"
        hint={`Up to ${ASSESSMENT_LIMITS.chanceUsers}, or choose a group below.`}
        initial={[]}
        max={ASSESSMENT_LIMITS.chanceUsers}
        scope="students"
        placeholder="Name, e-mail or ID"
      />
      {groups.length > 0 && (
        <Several
          name="groupIds[]"
          label="Groups"
          optional
          options={groups.map((g) => ({
            value: g.id,
            label: g.name,
            detail: `${g.people} ${g.people === 1 ? 'student' : 'students'}`,
          }))}
        />
      )}
      <div role="group" aria-label="When" className="grid gap-5 sm:grid-cols-2">
        <Field name="opensAt" label="Opens">
          <Input name="opensAt" type="datetime-local" required defaultValue={istLocal(opens)} />
        </Field>
        <Field name="closesAt" label="Closes">
          <Input
            name="closesAt"
            type="datetime-local"
            required
            defaultValue={istLocal(new Date(opens.getTime() + 3 * 3_600_000))}
          />
        </Field>
      </div>
      <Field name="reason" label="Reason">
        <Input name="reason" maxLength={ASSESSMENT_LIMITS.reason} autoComplete="off" placeholder="Was ill on the day" />
      </Field>
    </FormDialog>
  );
}

// --- M20b (TST-04, J4): putting a question right, in two steps ---

const CORRECTION_LABEL = { answer: 'another answer', full: 'marks to everyone', leave_out: 'left out' } as const;

function PutItRightDialog({ b, item, n, openParam }: { b: Builder; item: TeacherItem; n: number; openParam: string }) {
  const kinds = correctionKinds(item.type, item.drawn);
  const max = b.assessment.maxMarks;
  const key = item.key;
  const right = key && 'optionIds' in key ? key.optionIds : [];
  const options = (item.options ?? []).map((o) => ({ value: o.id, label: o.text || 'Untitled option' }));
  return (
    <FormDialog
      openParam={openParam}
      icon={<WrenchIcon />}
      title={`Put question ${n} right`}
      description="Everyone who handed it in is marked again. Your students see why."
      steps={2}
      action={correctItem}
      submitLabel="Mark everyone again"
      successMessage="Marking everyone again. Totals that change are updated in a minute."
    >
      <input type="hidden" name="assessmentId" value={b.assessment.id} />
      <input type="hidden" name="itemId" value={item.id} />
      <DialogStep n={1}>
        <p className="bg-muted/60 rounded-md px-3 py-2.5 text-[0.9375rem]">
          <b className="font-semibold">{n}.</b> {plain(item.prompt)}
        </p>
        <div className="group/fix grid gap-5">
          <Choice
            name="kind"
            label="What is wrong?"
            options={[
              ...(kinds.includes('answer')
                ? [{ value: 'answer', label: 'The right answer is another, or more than one is right', flag: true }]
                : []),
              { value: 'full', label: 'Give everyone the marks', detail: 'Also to those who left it' },
              ...(kinds.includes('leave_out')
                ? [
                    {
                      value: 'leave_out',
                      label: 'Leave the question out',
                      detail: `The test is then out of ${max - item.maxMarks} marks instead of ${max}`,
                    },
                  ]
                : []),
            ]}
            defaultValue={kinds[0]}
          />
          {kinds.includes('answer') && (
            <div className="hidden gap-4 group-has-[[data-flag]:is(:checked,[data-state=checked])]/fix:grid">
              {(item.type === 'mcq' || item.type === 'msq') && (
                <Several
                  name="optionIds[]"
                  label={item.type === 'mcq' ? 'Any of these is right' : 'The right options'}
                  options={options}
                  defaultValue={right}
                />
              )}
              {item.type === 'ordering' &&
                right.map((id, i) => (
                  <Field key={id} name="optionIds[]" label={`Step ${i + 1}`}>
                    <NativeSelect name="optionIds[]" defaultValue={id}>
                      {options.map((o) => (
                        <NativeSelectOption key={o.value} value={o.value}>
                          {o.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                ))}
              {item.type === 'true_false' && key && 'truth' in key && (
                <Choice
                  name="truth"
                  label="The right answer"
                  options={[
                    { value: 'true', label: 'True' },
                    { value: 'false', label: 'False' },
                  ]}
                  defaultValue={String(key.truth)}
                />
              )}
              {item.type === 'numeric' && key && 'value' in key && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field name="value" label="The right number">
                    <Input name="value" inputMode="decimal" defaultValue={String(key.value)} />
                  </Field>
                  <Field name="tolerance" label="Either side of it">
                    <Input name="tolerance" inputMode="decimal" defaultValue={String(key.tolerance)} />
                  </Field>
                </div>
              )}
              {item.type === 'fill_blank' &&
                (item.blanks ?? []).map((accepted, i) => (
                  <Field key={i} name="accepted[]" label={`Blank ${i + 1}`} hint="Every answer it takes, split by |">
                    <Input name="accepted[]" defaultValue={accepted.join('|')} />
                  </Field>
                ))}
              {item.type === 'matching' &&
                (item.pairs ?? []).map((pair) => (
                  <Field key={pair.id} name="rightIds[]" label={pair.left}>
                    <NativeSelect name="rightIds[]" defaultValue={pair.rightId}>
                      {(item.pairs ?? []).map((p) => (
                        <NativeSelectOption key={p.rightId} value={p.rightId}>
                          {p.right}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                ))}
            </div>
          )}
        </div>
        <Field name="reason" label="Why? (your students see this)">
          <Textarea name="reason" rows={2} required minLength={3} maxLength={ASSESSMENT_LIMITS.reason} />
        </Field>
      </DialogStep>
      <DialogStep n={2}>
        <CorrectionPreview step={2} />
        <p className="text-muted-foreground text-[0.8125rem] leading-relaxed">
          Each student whose total changes is told, with your reason, once results are out. Ranks are worked out again,
          and each changed hand-in is written in the activity log. You can take this back from the same menu.
        </p>
      </DialogStep>
    </FormDialog>
  );
}
