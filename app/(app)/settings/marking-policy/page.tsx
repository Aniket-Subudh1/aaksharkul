import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { SettingsFrame } from '../frame';
import { deleteMarkingPolicy, giveMarkingPolicy } from './actions';
import { ActionForm } from '@/components/action-form';
import { RunLine, RunRows } from '@/components/class-run';
import { DataTable } from '@/components/data-table';
import { FormDialog, KeepForm } from '@/components/form-dialog';
import { GradeBar, MarkingPolicyEditor, SplitBar, SplitKey } from '@/components/marking-policy-editor';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { RowMenu } from '@/components/row-menu';
import { FactRow, Section } from '@/components/section';
import { SetupLine } from '@/components/setup-line';
import { SidePanel } from '@/components/side-panel';
import { Button } from '@/components/ui/button';
import { can } from '@/lib/auth/access';
import { requireMarks, viewerHas } from '@/lib/auth/modules';
import {
  getMarkingPolicies,
  getPolicyChoices,
  getPolicyClasses,
  type PolicyChoices,
  type PolicyClasses,
  type PolicyView,
} from '@/lib/data/marking-policies';
import { getSetupDone } from '@/lib/data/structure';
import { istDayKey } from '@/lib/domain/time';
import { COMPONENT_LABEL, formatMarks, someOf, SOURCE_LABEL } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import { COMPONENTS, type Component } from '@/lib/schemas/exams';
import { FIRST_RULES, type MarkingKind, type MarkingRules } from '@/lib/schemas/marking';

export const metadata: Metadata = { title: 'Marking policies' };

const PATH = '/settings/marking-policy';
const Search = z.object({
  // The one open in the side panel, and the window over it.
  policy: objectId.optional().catch(undefined),
  new: z.enum(['policy', 'edit']).optional().catch(undefined),
  // The one a new policy starts as a copy of, and the year of the batch it is wanted for.
  from: objectId.optional().catch(undefined),
  year: z.string().max(4).optional().catch(undefined),
});

const n = (count: number) => count.toLocaleString('en-IN');
const classes = (count: number) => `${n(count)} ${count === 1 ? 'class' : 'classes'}`;
const internalOf = ({ parts }: MarkingKind) => parts.reduce((sum, part) => sum + part.max, 0);

// "Batches of 2023 to 2025": whom a policy is for, until a later one takes over.
function batchesOf({ fromYear, toYear }: PolicyView): string {
  if (fromYear === null) return toYear === null ? 'Every batch' : `Batches up to ${toYear}`;
  if (toYear === null) return `Batches from ${fromYear}`;
  return fromYear === toYear ? `The batches of ${fromYear}` : `Batches of ${fromYear} to ${toYear}`;
}
const whomSays = (policy: PolicyView) =>
  [
    batchesOf(policy),
    policy.programmes.length > 0 ? someOf(policy.programmes.map((one) => one.label)) : 'every programme',
    ...(policy.courses.length > 0
      ? [`${n(policy.courses.length)} ${policy.courses.length === 1 ? 'course' : 'courses'} only`]
      : []),
  ].join(' · ');

const splitSays = (kind: MarkingKind) =>
  kind.externalMax > 0 ? `${formatMarks(internalOf(kind))} + ${formatMarks(kind.externalMax)}` : 'No exam';

// "35 % in the exam": what a kind of teaching asks for at least, each with what it comes to.
function leastOf(kind: MarkingKind): { asks: string; marks: string }[] {
  const { pass, externalMax } = kind;
  const internal = internalOf(kind);
  const asked = [
    { pct: pass.exam, of: externalMax, words: 'in the exam' },
    { pct: pass.internal, of: internal, words: 'in the internal marks' },
    { pct: pass.together, of: 100, words: externalMax > 0 ? 'in both together' : 'in all' },
  ];
  return asked.flatMap(({ pct, of, words }) =>
    pct === null
      ? []
      : [{ asks: `${pct} % ${words}`, marks: `${formatMarks((pct * of) / 100)} of ${formatMarks(of)}` }],
  );
}
// The same for all three, or that they differ.
function passSays(rules: MarkingRules): string {
  const each = COMPONENTS.map((kind) =>
    leastOf(rules[kind])
      .map((one) => one.asks)
      .join(', '),
  );
  if (each.every((one) => one === '')) return 'No least marks';
  return each.every((one) => one === each[0]) ? each[0] : 'Differs by kind';
}

const ROUNDED = {
  nearest: 'To the nearest whole number',
  up: 'Up to a whole number',
  none: 'Two decimals are kept',
} as const;

// M24 (UNI-09, J2): how the university marks. The policies are the whole university's: a Dean, a Head of department and
// the exam section read them here, and whoever keeps its marks changes them.
export default async function MarkingPolicyPage({ searchParams }: PageProps<'/settings/marking-policy'>) {
  await connection();
  const { viewer } = await requireMarks();
  const search = Search.parse(await searchParams);
  const keeps = can(viewer, 'evaluation.manage', {});
  const policies = await getMarkingPolicies();
  const opened = policies.find((one) => one.id === search.policy);
  const [held, choices, setup] = await Promise.all([
    opened ? getPolicyClasses(opened.id) : null,
    search.new ? getPolicyChoices() : null,
    viewerHas(viewer, 'structure') && viewer.permissions.has('structure.manage') ? getSetupDone() : null,
  ]);
  const at = (over: Record<string, string> = {}) => {
    const params = new URLSearchParams(over);
    return params.size ? `${PATH}?${params}` : PATH;
  };
  // Until the set-up is done, going on with it is the page's main button.
  const settingUp = setup !== null && Object.values(setup).includes(false);
  const add = keeps && (
    <Button asChild variant={settingUp && policies.length > 0 ? 'outline' : 'default'}>
      <Link href={at({ new: 'policy' })} scroll={false}>
        {policies.length > 0 ? (
          <>
            <PlusIcon /> New policy
          </>
        ) : (
          'Set up the marking policy'
        )}
      </Link>
    </Button>
  );
  const list =
    policies.length === 0 ? (
      <NoPolicy>{add}</NoPolicy>
    ) : (
      <>
        {setup && <SetupLine done={setup} />}
        <Policies policies={policies} current={opened?.id} href={(id) => at({ policy: id })} />
      </>
    );
  const says =
    'What marks are made of, what it takes to pass, and the grades. A class follows the policy of its batch.';
  // Whoever keeps the workspace finds it among its settings; the others came for this alone.
  const page = viewer.permissions.has('workspace.settings') ? (
    <SettingsFrame viewer={viewer} current="marking">
      <Section
        icon={<PageIcon name="marks" className="size-8" />}
        title="Marking policies"
        description={says}
        action={policies.length > 0 && add}
      >
        {list}
      </Section>
    </SettingsFrame>
  ) : (
    <PageHeader
      icon={<PageIcon name="marks" />}
      title="Marking policies"
      description={says}
      actions={policies.length > 0 && add}
    >
      {list}
    </PageHeader>
  );
  return (
    <>
      {page}
      {opened && (
        <SidePanel key={opened.id} title={opened.name} description={whomSays(opened)} closeHref={at()}>
          <PolicyPanel policy={opened} held={held} keeps={keeps} at={at} />
        </SidePanel>
      )}
      <KeepForm
        at={{
          new: search.new ?? null,
          policy: search.policy ?? null,
          from: search.from ?? null,
          year: search.year ?? null,
        }}
      >
        {choices &&
          (search.new === 'policy' ? (
            <NewPolicy
              key={search.from}
              policies={policies}
              from={policies.find((one) => one.id === search.from)}
              asked={search.year}
              choices={choices}
            />
          ) : (
            opened && (
              <MarkingPolicyEditor
                key={opened.id}
                start={{ ...startOf(opened), policyId: opened.id, updatedAt: opened.updated.at.toISOString() }}
                choices={withSources(choices, opened.rules)}
              />
            )
          ))}
      </KeepForm>
    </>
  );
}

const startOf = ({ name, fromYear, programmes, courses, rules }: PolicyView) => ({
  name,
  fromYear,
  programIds: programmes.map((one) => one.id),
  courseIds: courses.map((one) => one.id),
  rules,
});
// What is chosen stays among the choices, where its module has been taken away since.
const withSources = (choices: PolicyChoices, rules: MarkingRules): PolicyChoices => {
  const chosen = COMPONENTS.flatMap((kind) => rules[kind].parts.map((part) => part.source));
  return { ...choices, sources: [...new Set([...choices.sources, ...chosen])] };
};

// A new one starts as a copy of the one it was asked for, or else of the latest for everyone, and counts from the year
// that was asked for or the one after the copied one's; the first starts with what most rule books say.
function NewPolicy({
  policies,
  from,
  asked,
  choices,
}: {
  policies: PolicyView[];
  from?: PolicyView;
  asked?: string;
  choices: PolicyChoices;
}) {
  const copied = from ?? policies.find((one) => one.programmes.length === 0 && one.courses.length === 0) ?? policies[0];
  const thisYear = Number(istDayKey(new Date()).slice(0, 4));
  const wanted = choices.years.find((one) => one.value === asked);
  const year = wanted ? Number(wanted.value) : Math.max(thisYear, (copied?.fromYear ?? 0) + 1);
  const start = copied
    ? { ...startOf(copied), name: `Regulations ${year}`, fromYear: year }
    : { name: `Regulations ${thisYear}`, fromYear: null, programIds: [], courseIds: [], rules: FIRST_RULES };
  return <MarkingPolicyEditor start={start} from={copied?.name} choices={withSources(choices, start.rules)} />;
}

function Policies({
  policies,
  current,
  href,
}: {
  policies: PolicyView[];
  current?: string;
  href: (id: string) => string;
}) {
  const split = (kind: Component) => ({
    header: COMPONENT_LABEL[kind],
    className: 'max-sm:hidden w-[15%]',
    cell: ({ rules }: PolicyView) => (
      <span className="grid gap-1.5 pr-3">
        <span className="tabular-nums">{splitSays(rules[kind])}</span>
        <SplitBar parts={[internalOf(rules[kind])]} exam={rules[kind].externalMax} className="h-1" />
      </span>
    ),
  });
  return (
    <div className="grid gap-3">
      <DataTable
        bare
        cards
        current={current}
        columns={[
          {
            header: 'Policy',
            className: 'max-sm:col-span-2',
            cell: (one) => (
              <Link
                href={href(one.id)}
                scroll={false}
                className="group grid min-w-0 gap-0.5 leading-snug outline-none pointer-coarse:min-h-11 pointer-coarse:content-center"
              >
                <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                  {one.name}
                </span>
                <span className="text-muted-foreground text-xs">{whomSays(one)}</span>
                <span className="text-xs tabular-nums sm:hidden">
                  {COMPONENTS.map(
                    (kind) => `${COMPONENT_LABEL[kind]} ${splitSays(one.rules[kind]).toLowerCase()}`,
                  ).join(' · ')}
                </span>
              </Link>
            ),
          },
          split('theory'),
          split('practice'),
          split('project'),
          {
            header: 'Needed to pass',
            className: 'max-lg:hidden w-[20%]',
            cell: (one) => passSays(one.rules),
          },
        ]}
        rows={policies}
        rowKey={(one) => one.id}
        empty=""
      />
      <div className="max-sm:hidden">
        <SplitKey />
      </div>
    </div>
  );
}

// Before the first one: what it starts with, to be looked through.
function NoPolicy({ children }: { children: ReactNode }) {
  return (
    <section className="grid items-center gap-x-10 gap-y-5 sm:grid-cols-[minmax(0,1fr)_16rem] lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="grid justify-items-start gap-2">
        <h2 className="text-xl font-semibold tracking-tight">How does your university mark?</h2>
        <p className="text-muted-foreground max-w-lg text-sm leading-relaxed">
          Classes can be made once this is set. It starts with what most rule books say: look it through beside yours,
          and change what is different.
        </p>
        <div className="mt-2 empty:hidden">{children}</div>
      </div>
      <div className="bg-muted/60 grid gap-3.5 rounded-2xl p-4">
        {COMPONENTS.map((kind) => (
          <div key={kind} className="grid gap-1.5">
            <p className="flex justify-between text-sm">
              <span className="font-medium">{COMPONENT_LABEL[kind]}</span>
              <span className="text-muted-foreground tabular-nums">{splitSays(FIRST_RULES[kind])}</span>
            </p>
            <SplitBar parts={[internalOf(FIRST_RULES[kind])]} exam={FIRST_RULES[kind].externalMax} />
          </div>
        ))}
        <SplitKey />
      </div>
    </section>
  );
}

function PolicyPanel({
  policy,
  held,
  keeps,
  at,
}: {
  policy: PolicyView;
  held: PolicyClasses | null;
  keeps: boolean;
  at: (over?: Record<string, string>) => string;
}) {
  const { rules } = policy;
  return (
    <>
      {keeps && (
        <div className="flex items-center gap-2">
          <Button asChild>
            <Link href={at({ policy: policy.id, new: 'edit' })} scroll={false}>
              Edit
            </Link>
          </Button>
          <RowMenu
            label={policy.name}
            items={[
              { kind: 'link', label: 'Start a new one from it', href: at({ new: 'policy', from: policy.id }) },
              {
                kind: 'action',
                label: 'Delete…',
                destructive: true,
                action: deleteMarkingPolicy,
                fields: { policyId: policy.id },
                confirm: {
                  title: `Delete ${policy.name}?`,
                  message:
                    'Classes that are marked by it keep their copy. New classes of its batches need another policy before they can be made.',
                  confirmLabel: 'Delete it',
                  destructive: true,
                },
              },
            ]}
          />
        </div>
      )}
      {held && <ItsClasses policy={policy} held={held} />}
      {COMPONENTS.map((kind) => (
        <KindRules key={kind} kind={kind} rules={rules[kind]} />
      ))}
      <section className="grid gap-3">
        <h3 className="text-sm font-semibold">Percentage and grades</h3>
        <GradeBar scale={rules.grades.scale} />
        <dl className="grid text-sm">
          <FactRow label="Rounded">{ROUNDED[rules.rounding]}</FactRow>
          <FactRow label="Grade points">
            {rules.grades.scale.map((one) => `${one.grade} ${one.points}`).join(', ')}
          </FactRow>
          <FactRow label="Absent in the exam">
            {rules.grades.absentGrade}, {rules.grades.absentPoints} points
          </FactRow>
          <FactRow label="SGPA">{rules.grades.showSgpa ? 'On grade sheets' : 'Not shown'}</FactRow>
        </dl>
      </section>
    </>
  );
}

function KindRules({ kind, rules }: { kind: Component; rules: MarkingKind }) {
  const least = leastOf(rules);
  return (
    <section className="grid gap-2.5">
      <h3 className="flex items-baseline justify-between gap-3 text-sm font-semibold">
        {COMPONENT_LABEL[kind]}
        <span className="text-muted-foreground font-normal tabular-nums">{splitSays(rules)}</span>
      </h3>
      <SplitBar parts={rules.parts.map((part) => part.max)} exam={rules.externalMax} />
      <dl className="grid text-sm">
        {rules.parts.map((part) => (
          <div key={part.key} className="flex items-baseline justify-between gap-4 py-1.5">
            <dt className="grid min-w-0">
              {part.name}
              <span className="text-muted-foreground text-xs">
                {SOURCE_LABEL[part.source]}
                {part.best !== null && `, the best ${part.best}`}
                {part.bands.length > 0 &&
                  `: ${part.bands.map((band) => `${band.minPct} % gives ${formatMarks(band.marks)}`).join(', ')}`}
              </span>
            </dt>
            <dd className="font-medium tabular-nums">{formatMarks(part.max)}</dd>
          </div>
        ))}
        {rules.externalMax > 0 && (
          <div className="flex items-baseline justify-between gap-4 py-1.5">
            <dt className="grid min-w-0">
              {kind === 'theory' ? 'End-of-course exam' : 'Examiner at the end'}
              {rules.paperMax !== null && (
                <span className="text-muted-foreground text-xs">A paper of {formatMarks(rules.paperMax)} marks</span>
              )}
            </dt>
            <dd className="font-medium tabular-nums">{formatMarks(rules.externalMax)}</dd>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-4 border-t py-1.5">
          <dt>Needed to pass</dt>
          <dd className="grid text-right">
            {least.length === 0 && <span className="text-muted-foreground">No least marks</span>}
            {least.map(({ asks, marks }) => (
              <span key={asks} className="tabular-nums">
                <b className="font-medium">{asks}</b> <span className="text-muted-foreground">({marks})</span>
              </span>
            ))}
          </dd>
        </div>
      </dl>
    </section>
  );
}

// The classes that are there, a term at a time: which of them are marked by it, and the button that gives it to the
// others (J2 step 6).
function ItsClasses({ policy, held: { terms, run } }: { policy: PolicyView; held: PolicyClasses }) {
  const busy = run?.status === 'running';
  if (terms.length === 0 && !run) return null;
  return (
    <section className="bg-muted/60 grid gap-3 rounded-2xl p-4">
      <h3 className="text-sm font-semibold">Its classes</h3>
      {run && (busy || run.failed > 0) && (
        <RunLine run={run}>
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                See which
              </Button>
            }
            icon={<PageIcon name="offerings" className="size-8" />}
            title="Classes that kept their own rules"
            submitLabel="Done"
            successMessage=""
          >
            <RunRows run={run} />
          </FormDialog>
        </RunLine>
      )}
      <ul className="grid gap-3 text-sm">
        {terms.map(({ id, name, classes: all, waiting, locked }) => {
          const others = waiting + locked;
          return (
            <li key={id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span className="grid min-w-0 flex-1 basis-44">
                <span className="font-medium">{name}</span>
                <span className="text-muted-foreground text-xs">
                  {others === 0
                    ? `${classes(all)}, all marked by it`
                    : `${n(all - others)} of ${classes(all)} marked by it${locked > 0 ? `, ${n(locked)} locked with other rules` : ''}`}
                </span>
              </span>
              {waiting > 0 && !busy && (
                <ActionForm
                  action={giveMarkingPolicy}
                  submitLabel={`Give it to ${n(waiting)}`}
                  submitSize="sm"
                  submitVariant="outline"
                  confirm={{
                    title: `Mark ${classes(waiting)} by ${policy.name}?`,
                    message: `Students of ${name} were told other rules when it began, so tell them what changes. Their marks are worked out again. Classes with locked marks keep the rules they have.`,
                  }}
                >
                  <input type="hidden" name="policyId" value={policy.id} />
                  <input type="hidden" name="termId" value={id} />
                </ActionForm>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
