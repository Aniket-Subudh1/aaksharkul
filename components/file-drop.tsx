'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { FileArrowUpIcon, FileTextIcon } from '@phosphor-icons/react';
import { useFormWords } from '@/components/action-form';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import { MAX_CSV_BYTES } from '@/lib/schemas/structure';

// A list from a spreadsheet that goes with its form, chosen or dropped (UX-15). An Excel file is read here in the
// browser and sent as CSV, so nobody has to save it as something else first. The browser's own box lies over the whole
// area, so a drop, a finger and the keyboard are its own.
export function FileDrop({ name }: { name: string }) {
  const { errors, righted } = useFormWords();
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The file as it was chosen: of an Excel file the box holds what was read from it then.
  const source = useRef<File | null>(null);
  // Whether the one before was let go because it is no longer the one that was chosen.
  const [changed, setChanged] = useState(false);
  function empty(box: HTMLInputElement) {
    source.current = null;
    box.value = '';
    box.setCustomValidity('');
    setFile(null);
  }
  // A file the server refused is let go. It is put right on the computer, and no browser sends one that has changed since
  // it was chosen. While the next one is on its way, the words about the one before show once more.
  const refused = errors[name];
  const letGo = useEffectEvent(() => {
    const box = input.current;
    if (box?.files?.length && !box.matches(':disabled') && box.validity.valid) empty(box);
  });
  useEffect(() => {
    if (refused) letGo();
  }, [refused]);
  // So is one put right before it was sent, once the person is back in this window: no browser reads it any more.
  const back = useEffectEvent(async () => {
    const chosen = source.current;
    const read = await chosen
      ?.slice(0, 1)
      .arrayBuffer()
      .catch(() => null);
    if (read !== null || source.current !== chosen || !input.current) return;
    empty(input.current);
    setChanged(true);
  });
  useEffect(() => {
    const onFocus = () => void back();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  async function take(box: HTMLInputElement) {
    const chosen = box.files?.[0];
    source.current = chosen ?? null;
    setChanged(false);
    setFile(chosen ? { name: chosen.name, size: chosen.size } : null);
    // What was said is about the file before this one.
    righted(name);
    box.setCustomValidity('');
    if (!chosen || /\.csv$/i.test(chosen.name)) return checkSize(box);
    if (!/\.xlsx$/i.test(chosen.name)) return box.setCustomValidity('Choose an Excel file (.xlsx) or a .csv file.');
    box.setCustomValidity('The file is still being read. Try again in a moment.');
    const sent = new DataTransfer();
    let problem = '';
    try {
      sent.items.add(await asCsv(chosen));
    } catch {
      problem = 'This file could not be read. Open it, save it again as .xlsx, and choose it once more.';
    }
    // Another file may have been chosen meanwhile: what became of this one is no longer asked.
    if (box.files?.[0] !== chosen) return;
    // The button may have been pressed during the reading, and the form then said that it goes on.
    righted(name);
    box.setCustomValidity(problem);
    if (problem) return;
    box.files = sent.files;
    checkSize(box);
  }

  return (
    <span className="group/drop border-input hover:border-primary/50 hover:bg-primary/3 focus-within:border-ring focus-within:ring-ring/50 has-aria-invalid:border-destructive relative flex items-center gap-3.5 rounded-xl border border-dashed px-4 py-3.5 transition-colors focus-within:ring-[3px]">
      <span
        aria-hidden="true"
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-lg [&_svg]:size-5',
          file ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary',
          'group-has-aria-invalid/drop:bg-destructive/10 group-has-aria-invalid/drop:text-destructive',
        )}
      >
        {file ? <FileTextIcon weight="duotone" /> : <FileArrowUpIcon weight="duotone" />}
      </span>
      {/* The box says itself which file it holds; the kinds and the size are read out as part of its name. */}
      <span className="grid min-w-0 flex-1 gap-0.5 text-sm">
        <span aria-hidden="true" className="truncate font-medium">
          {file ? (
            file.name
          ) : (
            <>
              <span className="text-brand-ink">Choose a file</span>
              <span className="pointer-coarse:hidden"> or drop it here</span>
            </>
          )}
        </span>
        <span className="text-muted-foreground text-xs">
          {file
            ? formatBytes(file.size)
            : changed
              ? 'The file has changed on your computer. Choose it again.'
              : `Excel (.xlsx) or .csv, up to ${formatBytes(MAX_CSV_BYTES)}`}
        </span>
      </span>
      {file && (
        <span aria-hidden="true" className="text-brand-ink shrink-0 text-[0.8125rem] font-semibold">
          Choose another
        </span>
      )}
      <input
        ref={input}
        type="file"
        name={name}
        accept=".xlsx,.csv,text/csv"
        required
        onChange={(event) => void take(event.target)}
        className="absolute inset-0 cursor-pointer opacity-0 file:cursor-pointer"
      />
    </span>
  );
}

function checkSize(box: HTMLInputElement) {
  const size = box.files?.[0]?.size ?? 0;
  if (size > MAX_CSV_BYTES) box.setCustomValidity('This list is too long for one file. Split it into two.');
}

// The first sheet. The readers are loaded when an Excel file is first chosen.
async function asCsv(file: File) {
  const [{ readSheet }, { default: Papa }] = await Promise.all([
    import('read-excel-file/web-worker'),
    import('papaparse'),
  ]);
  return new File([Papa.unparse(await readSheet(file))], file.name.replace(/xlsx$/i, 'csv'), { type: 'text/csv' });
}
