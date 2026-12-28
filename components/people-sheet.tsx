'use client';

import { useRef, useState, type ReactNode } from 'react';
import {
  CheckIcon,
  CircleNotchIcon,
  DownloadSimpleIcon,
  MicrosoftExcelLogoIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react';
import { FieldErrors } from '@/components/action-form';
import { Button } from '@/components/ui/button';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { readPeopleSheet, type SheetPeople } from '@/lib/domain/people-list';

const MAX_SHEET_BYTES = 2 * 1024 * 1024;
const PROBLEMS_SHOWN = 8;
const n = (count: number) => count.toLocaleString('en-IN');

export type SheetFile = SheetPeople & { name: string };

// The ways to add people, as tabs over a modal's form (`FormDialog`'s `preface`). A way may have a shorter name for a
// phone, so that all of them fit across it.
export function WayTabs({ ways }: { ways: readonly (readonly [value: string, name: string, short?: string])[] }) {
  return (
    <TabsList variant="line" className="-my-4 -ml-1 flex h-12! w-max max-w-full gap-5 p-0 max-sm:gap-3">
      {ways.map(([value, name, short]) => (
        <TabsTrigger
          key={value}
          value={value}
          className="after:bg-brand flex-none bg-transparent! px-1 font-semibold after:inset-x-0 after:bottom-0! after:h-0.5 data-[state=active]:after:opacity-100"
        >
          {short && <span className="sm:hidden">{short}</span>}
          <span className={cn(short && 'max-sm:hidden')}>{name}</span>
        </TabsTrigger>
      ))}
    </TabsList>
  );
}

// People from a spreadsheet with one column (approved 18 Dec 2026): a template to download, the filled file dropped or
// chosen, and what is wrong in it by row. The file is the caller's, and `name` the action's field its errors are of.
export function PeopleSheet({
  name,
  label,
  most,
  sheet,
  onSheet,
  children,
}: {
  name: string;
  label: string;
  // The most rows it may have.
  most: number;
  sheet: SheetFile | null;
  onSheet: (sheet: SheetFile | null) => void;
  // Shown under what was read: how far a long list has got.
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function read(file: File | undefined) {
    if (!file) return;
    setError(null);
    onSheet(null);
    if (!/\.(xlsx|csv)$/i.test(file.name) || file.size > MAX_SHEET_BYTES) {
      return setError(
        'Choose an .xlsx or .csv file of up to 2 MB. From Google Sheets: File, Download, Microsoft Excel.',
      );
    }
    setReading(true);
    try {
      onSheet({ name: file.name, ...readPeopleSheet(await rowsOf(file), most) });
    } catch {
      setError('This file could not be read. Open it, save it again as .xlsx, and choose it once more.');
    }
    setReading(false);
  }

  const choose = () => input.current?.click();
  return (
    <ol className="grid gap-5">
      <Step n={1} done={sheet !== null} title="Download the template">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground max-w-60 text-[0.8125rem] leading-relaxed">
            One column, E-mail, up to {n(most)} rows. Fill it in Excel or Google Sheets.
          </p>
          <Button asChild variant="outline" className="pointer-coarse:h-11">
            <a href="/samples/students.xlsx" download>
              <DownloadSimpleIcon /> Download template
            </a>
          </Button>
        </div>
      </Step>
      <Step n={2} done={sheet !== null} title="Upload the filled file">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            void read(event.dataTransfer.files[0]);
          }}
          className={cn(
            'border-input flex flex-wrap items-center gap-3 rounded-2xl border border-dashed p-3.5 transition-colors',
            over && 'border-brand bg-brand-soft/60',
          )}
        >
          <span className="bg-success/10 text-success grid size-10 shrink-0 place-items-center rounded-xl">
            {reading ? (
              <CircleNotchIcon className="size-5 animate-spin" />
            ) : (
              <MicrosoftExcelLogoIcon className="size-5" />
            )}
          </span>
          <span className="grid min-w-0 flex-1 text-sm">
            <span className="truncate font-medium">
              {sheet ? (
                sheet.name
              ) : (
                <>
                  <span className="sm:hidden">Your file</span>
                  <span className="max-sm:hidden">Drop your file here</span>
                </>
              )}
            </span>
            <span className="text-muted-foreground text-xs">
              {sheet ? `${n(sheet.people.length + sheet.problems.length)} rows read` : 'Excel (.xlsx) or .csv'}
            </span>
          </span>
          <Button
            type="button"
            variant={sheet ? 'ghost' : 'outline'}
            onClick={choose}
            className={cn(
              'pointer-coarse:h-11',
              sheet && 'text-brand-ink hover:text-brand-ink hover:bg-brand-soft font-semibold',
            )}
          >
            {!sheet && <UploadSimpleIcon />} {sheet ? 'Use another file' : 'Choose file'}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv"
            hidden
            aria-label={label}
            onChange={(event) => {
              void read(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <FieldErrors name={name} />
      </Step>
      {sheet && (
        <Step
          n={3}
          title={`${n(sheet.people.length)} ${sheet.people.length === 1 ? 'is' : 'are'} ready${
            sheet.problems.length > 0
              ? ` · ${n(sheet.problems.length)} need${sheet.problems.length === 1 ? 's' : ''} fixing`
              : ''
          }`}
        >
          {sheet.problems.length > 0 && (
            <>
              <ul className="bg-destructive/8 text-destructive grid gap-1 rounded-xl px-3.5 py-3 text-[0.8125rem]">
                {sheet.problems.slice(0, PROBLEMS_SHOWN).map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
                {sheet.problems.length > PROBLEMS_SHOWN && (
                  <li>and {n(sheet.problems.length - PROBLEMS_SHOWN)} more</li>
                )}
              </ul>
              <p className="text-muted-foreground text-[0.8125rem]">
                Fix {sheet.problems.length === 1 ? 'it' : 'them'} in the file and upload it again
                {sheet.people.length > 0 && `, or add the ${n(sheet.people.length)} now`}.
              </p>
            </>
          )}
          {children}
        </Step>
      )}
    </ol>
  );
}

// Read here in the browser: the file itself is not sent. The readers are loaded when a file is first chosen.
async function rowsOf(file: File): Promise<readonly (readonly unknown[])[]> {
  if (/\.csv$/i.test(file.name)) {
    const { default: Papa } = await import('papaparse');
    return Papa.parse<string[]>(await file.text()).data;
  }
  const { readSheet } = await import('read-excel-file/web-worker');
  return readSheet(file);
}

function Step({ n, done = false, title, children }: { n: number; done?: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          'grid size-6.5 shrink-0 place-items-center rounded-full text-xs font-semibold',
          done ? 'bg-brand text-foreground' : 'bg-foreground text-background',
        )}
      >
        {done ? <CheckIcon weight="bold" className="size-3.5" /> : n}
      </span>
      <div className="grid min-w-0 flex-1 gap-2 pt-0.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {children}
      </div>
    </li>
  );
}
