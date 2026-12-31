import { CircleNotchIcon, DownloadSimpleIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr';
import { requestExport } from '@/app/(app)/exports/actions';
import { AutoRefresh } from '@/components/auto-refresh';
import { Choice, type Option } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { PageIcon } from '@/components/page-icon';
import { Fold } from '@/components/section';
import { Button } from '@/components/ui/button';
import { listMyExports, offeredExports, type MyExport } from '@/lib/data/exports';
import { formatDateTime } from '@/lib/format';
import { EXPORTS, type ExportKind } from '@/lib/schemas/exports';

// What stands in each file, for whoever chooses one.
const HOLDS: Record<ExportKind, string> = {
  outcomes: 'Each outcome with its statement',
  coMap: 'Which course outcome supports which programme outcome, and how strongly',
  attainmentProgramme: 'Each programme outcome: direct, indirect and overall',
  attainmentCourses: 'The same, course by course',
  attainmentCos: 'Each course outcome, class by class',
  internalMarks: 'Each student’s total in every course',
  markParts: 'Each student’s tests, lab work, viva and so on',
  attendance: 'Classes held and attended, for each student',
  gradeSheets: 'Credits, grades and points of every published sheet',
  examExchange: 'What the exam section fills in and sends back',
};

const many = (count: number, word: string) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`;

// One file somebody asked for, as far as it is.
export function MyFile({ file: { name, requestedAt, state } }: { file: MyExport }) {
  if (state.is === 'making') {
    return (
      <p role="status" className="bg-brand-soft/70 flex items-center gap-2.5 rounded-2xl px-4 py-3.5 text-sm">
        <AutoRefresh seconds={3} />
        <CircleNotchIcon className="text-brand-ink size-4.5 shrink-0 animate-spin" />
        <span>
          <b className="font-semibold">Making your file.</b> We will tell you when it is ready.
        </span>
      </p>
    );
  }
  if (state.is === 'failed') {
    return (
      <p className="bg-destructive/5 flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm">
        <WarningCircleIcon weight="fill" className="text-destructive mt-0.5 size-4.5 shrink-0" />
        <span className="min-w-0">
          <b className="font-semibold">{name}</b>
          <span className="text-muted-foreground block">{state.why}</span>
        </span>
      </p>
    );
  }
  return (
    <div className="bg-muted/60 flex items-center justify-between gap-3 rounded-2xl py-2.5 pr-2.5 pl-4">
      <p className="grid min-w-0 text-sm">
        <span className="font-semibold wrap-anywhere">{name}</span>
        <span className="text-muted-foreground text-[0.8125rem]">
          {many(state.rows, 'line')} · <span className="whitespace-nowrap">{formatDateTime(requestedAt)}</span>
        </span>
      </p>
      <Button asChild variant="outline" size="sm" className="shrink-0">
        <a href={state.href}>
          <DownloadSimpleIcon /> Download
        </a>
      </Button>
    </div>
  );
}

// UNI-07: the button Export and its window, on whatever screen holds what can be taken out: which file, of which term
// where the screen shows several, and as what. It stays open while the file is made; the person's last five are in it,
// the newest on top.
export async function Export({
  kinds,
  of,
  terms = [],
  path,
}: {
  kinds: readonly ExportKind[];
  // What the screen shows: its programme, batch, term or class.
  of: { programId?: string; intakeId?: string; termId?: string; offeringId?: string };
  // Those to choose from; none where the screen shows one term, or needs none.
  terms?: Option[];
  // The screen's own address, with what it was asked for.
  path: string;
}) {
  const [offered, files] = await Promise.all([offeredExports(kinds, of), listMyExports()]);
  if (offered.length === 0) return null;
  const { termId, ...ids } = of;
  const [latest, ...earlier] = files;
  return (
    <>
      <Button asChild variant="outline">
        <NewLink href={`${path}${path.includes('?') ? '&' : '?'}new=export`}>
          <DownloadSimpleIcon /> Export
        </NewLink>
      </Button>
      <FormDialog
        openParam="export"
        icon={<PageIcon name="document" className="size-8" />}
        title="Export"
        description="Only you can download the file, for a week."
        action={requestExport}
        submitLabel="Make the file"
        stays
      >
        {Object.entries(ids).map(([name, id]) => id && <input key={name} type="hidden" name={name} value={id} />)}
        {latest && <MyFile file={latest} />}
        <Choice
          name="kind"
          label="What"
          options={offered.map((kind) => ({ value: kind, label: EXPORTS[kind].name, detail: HOLDS[kind] }))}
          defaultValue={offered[0]}
        />
        {terms.length > 0 ? (
          <Choice name="termId" label="Term" options={terms} none="All terms" defaultValue={termId ?? ''} />
        ) : (
          termId && <input type="hidden" name="termId" value={termId} />
        )}
        <Choice
          name="format"
          label="Format"
          options={[
            { value: 'xlsx', label: 'Excel' },
            { value: 'csv', label: 'CSV' },
          ]}
          defaultValue="xlsx"
        />
        {earlier.length > 0 && (
          <Fold always label="Earlier files">
            <div className="grid gap-2">
              {earlier.map((file) => (
                <MyFile key={file.id} file={file} />
              ))}
            </div>
          </Fold>
        )}
      </FormDialog>
    </>
  );
}
