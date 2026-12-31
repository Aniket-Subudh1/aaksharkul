'use client';

import { createContext, use, useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ActionForm, isControl, messageOf, nextOf } from '@/components/action-form';
import { returnFocus } from '@/components/confirm-submit';
import { useSaid } from '@/components/toaster';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/cn';
import type { ActionResult } from '@/lib/errors';

const SIZE = { default: 'sm:max-w-xl', wide: 'sm:max-w-3xl', full: 'sm:max-w-6xl' } as const;
// The design Aniket chose on 13 Oct 2026 ("A · Clean"): a header with a hairline under it, a body that scrolls on its
// own, and a grey button bar that stays at the bottom. On phones the dialog is a full-width sheet from the bottom.
const FRAME = cn(
  'bg-card shadow-elevated ring-border flex max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-lg border-0 p-0 ring-1',
  'max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:data-[state=open]:slide-in-from-bottom-10',
  '[&>[data-slot=dialog-close]]:hover:bg-muted [&>[data-slot=dialog-close]]:top-4 [&>[data-slot=dialog-close]]:right-4 [&>[data-slot=dialog-close]]:rounded-lg [&>[data-slot=dialog-close]]:p-1.5',
);
// Fields take the full width (a select no longer sizes itself to its longest option and spills over the edge),
// and the button bar sticks to the bottom of the scrolling body, which stops a box the cursor goes to above the bar.
const BODY = cn(
  'min-h-0 flex-1 scroll-pb-20 overflow-y-auto overscroll-contain [&>form]:px-6 [&>form]:pt-5 [&>form[inert]]:opacity-60 [&>[role=status]]:px-6',
  '[&_fieldset>*]:min-w-0 [&_[data-slot=native-select-wrapper]]:w-full',
  '[&_[data-slot=form-footer]]:bg-background [&_[data-slot=form-footer]]:sticky [&_[data-slot=form-footer]]:bottom-0 [&_[data-slot=form-footer]]:z-10 [&_[data-slot=form-footer]]:-mx-6 [&_[data-slot=form-footer]]:mt-1 [&_[data-slot=form-footer]]:justify-end [&_[data-slot=form-footer]]:border-t [&_[data-slot=form-footer]]:px-6 [&_[data-slot=form-footer]]:py-3.5',
);

const Step = createContext(1);

// A section of a full-screen editor: what it is called, and in a few words what stands in it now.
export type DialogSection = { title: string; note?: ReactNode };

// For a window its address opens (`?member=…`), whose closing goes to `closeHref`: where its cursor goes back to.
export function useFocusBack(closeHref: string) {
  const opener = useRef<Element | null>(null);
  // The parameter that opened it, to find its row again.
  const param = useRef('');
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
      const kept = new URL(closeHref, location.href).searchParams;
      const [key, value] = [...new URLSearchParams(location.search)].find(([k, v]) => kept.get(k) !== v) ?? [];
      param.current = key && value ? `${key}=${value}` : closeHref;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      returnFocus(opener.current, param.current);
    },
  };
}

// Every box of the form as it is now, to tell whether anything was typed or chosen since it opened: also those of a part
// not in use, which are disabled and not sent.
const filledIn = (body: HTMLElement | null) =>
  [...(body?.querySelector<HTMLFormElement>(':scope > form')?.elements ?? [])]
    .filter(isControl)
    .filter((box) => box.name)
    .map((box) => {
      const { checked, files } = box instanceof HTMLInputElement ? box : { checked: false, files: null };
      return [box.name, box.value, checked, ...Array.from(files ?? [], (file) => file.name)].join('=');
    })
    .join();

// An address without the dialog it names.
const bare = (address: string) => {
  const { pathname, searchParams } = new URL(address, location.href);
  searchParams.delete('new');
  const rest = searchParams.toString();
  return rest ? `${pathname}?${rest}` : pathname;
};

// The step a modal in steps shows now, for a part that does its work when its step opens (M20b: Put it right's preview).
export const useDialogStep = () => use(Step);

// One step of a modal in two or three (UX-05, `FormDialog`'s `steps`), or one section of a full-screen editor. Every step's
// fields stay in the form, so they go together and Back loses nothing.
export function DialogStep({ n, children }: { n: number; children: ReactNode }) {
  return (
    <div data-step={n} hidden={use(Step) !== n} className="grid gap-5">
      {children}
    </div>
  );
}

export function FormDialog({
  trigger,
  title,
  description,
  icon,
  size = 'default',
  openParam,
  steps = 1,
  free = false,
  preface,
  action,
  submitLabel,
  successMessage,
  submitVariant,
  newWindow,
  onOpened,
  unsaved = false,
  onDiscard,
  stays = false,
  children,
}: {
  // Absent for a dialog its address opens (`?new=<openParam>`): one the page holds from the start and a `NewLink` opens
  // without asking the server (M18b), or one the page mounts only while the address says so (a row menu's "Edit…" link).
  trigger?: ReactNode;
  title: string;
  description?: string;
  icon?: ReactNode;
  size?: keyof typeof SIZE;
  openParam?: string;
  // How many `DialogStep`s the children have; the last one's button runs the action. An editor names them: they are listed
  // beside the form, and each can be opened from there.
  steps?: number | readonly DialogSection[];
  // The action runs from every step: what is changed is there already, and nobody has to walk through all of it.
  free?: boolean;
  // Rendered above the form, outside it: the tabs of a modal, or a GET step (pick a programme) that reloads the options
  // the form needs.
  preface?: ReactNode;
  // Absent where there is nothing to send (a list to read, a switch that takes effect by itself): no form, and Done
  // closes it, whatever `submitLabel` says of the action there would be.
  action?: (input: FormData) => Promise<ActionResult<unknown>>;
  submitLabel: string;
  // Said at the foot of the screen as it closes. One that `stays` shows what came of it instead.
  successMessage?: string;
  submitVariant?: 'default' | 'destructive';
  // The name of the window the action's `next` opens in (ActionForm); this page then stays, read again unless `onOpened`
  // says what it does instead.
  newWindow?: string;
  onOpened?: () => void;
  // What the caller holds besides the form's own boxes (people in a list, files): whether there is any, and its end.
  unsaved?: boolean;
  onDiscard?: () => void;
  // It stays open after its action, and shows itself what came of it (a file being made). What is chosen in it is no loss.
  stays?: boolean;
  children?: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const say = useSaid();
  const sections = typeof steps === 'number' ? null : steps;
  const count = sections?.length ?? Number(steps);
  const wanted = openParam !== undefined && params.get('new') === openParam;
  const [open, setOpen] = useState(wanted);
  const [pending, setPending] = useState(false);
  const [step, setStep] = useState(1);
  const [asking, setAsking] = useState(false);
  // The address came to name this dialog, or stopped: a `NewLink` or Back changed it without a new page. It only opens
  // here: Back asks first about what was typed (`left`), but where it went to another page, which leaves this one hidden.
  const [was, setWas] = useState({ wanted, pathname });
  if (was.wanted !== wanted || was.pathname !== pathname) {
    setWas({ wanted, pathname });
    if (wanted && !open) {
      setOpen(true);
      setStep(1);
    }
    if (was.wanted && !wanted && was.pathname !== pathname) {
      setOpen(false);
      setAsking(false);
    }
  }
  const body = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  // What the form held before the first press or key in it; an editor that loads late has filled its field by then.
  const before = useRef<string | null>(null);
  // What had the cursor last in the dialog, where "Keep editing" puts it back: a press beside the dialog takes it away
  // before the question comes.
  const last = useRef<Element | null>(null);
  const keepBody = useCallback((el: HTMLDivElement | null) => {
    body.current = el;
    before.current = null;
    last.current = null;
  }, []);
  const noteBefore = () => {
    before.current ??= filledIn(body.current);
  };
  // Next keeps a visited page mounted but hidden and restores its state. A fresh navigation back to it (a `?new=`
  // link from Home, again) gets a new bfcacheId, and the dialog starts over from the URL.
  const [visit, setVisit] = useState(router.bfcacheId);
  // One that the address names opens a frame after its page is there. A panel under it that opens in the same moment
  // hides from screen readers whatever is in the page by then, this dialog too. One that is open stays so when its page
  // is read again: closed for that frame it would lose what was typed.
  const [early, setEarly] = useState(wanted);
  if (visit !== router.bfcacheId) {
    setVisit(router.bfcacheId);
    setOpen(wanted);
    setEarly(wanted && !open);
  }
  useEffect(() => {
    if (!early) return;
    // The link that was pressed, where one was: that panel takes the cursor before this dialog does.
    opener.current = document.activeElement;
    const frame = requestAnimationFrame(() => setEarly(false));
    return () => cancelAnimationFrame(frame);
  }, [early]);

  const isTyped = () => !stays && (unsaved || (before.current !== null && filledIn(body.current) !== before.current));
  // The page's address without this dialog; null where the address does not name it. As the browser has it: an address
  // put back a moment ago (`left`) is not in `params` yet.
  function without(): string | null {
    const named = new URLSearchParams(location.search).get('new');
    return openParam !== undefined && named === openParam ? bare(location.href) : null;
  }
  // Closed with nothing saved: the address is put right in the browser alone, and the server is not asked (M18b).
  function close() {
    setOpen(false);
    const address = without();
    if (address) window.history.replaceState(null, '', address);
  }
  // M18b (SPD-03): what the action answered, kept until the page behind this dialog shows what it changed. The dialog
  // goes at that moment and not before: Next drops the page an action brought back when the address changes, or another
  // page is asked for, while it is still on its way to the screen. What was done is said at the foot of the screen.
  const saved = useRef<{ data: unknown } | null>(null);
  const settle = useEffectEvent(() => {
    const done = saved.current;
    if (!done) return;
    saved.current = null;
    const next = onOpened || newWindow ? null : nextOf(done.data);
    const address = without();
    say(messageOf(done.data) ?? successMessage ?? 'Saved.');
    setOpen(false);
    // Another page takes the place of this dialog's address, so Back does not open the dialog again.
    if (next) return address ? router.replace(next) : router.push(next);
    // The page came with the answer, so the server is not asked again. Next would take `refresh()` at an address changed
    // in the browser alone for a page that moved, ask twice, and lose the dialog's address if it is opened meanwhile.
    if (address) window.history.replaceState(null, '', address);
    if (onOpened) onOpened();
    else if (newWindow) router.refresh();
  });
  useEffect(() => {
    if (!pending) settle();
  }, [pending]);
  // Back, or a link in the dialog, took away the address that holds it open. With nothing typed it closes. Else the whole
  // address comes back first, so that the question, a save under way and the next Back find the dialog as it was.
  const here = `${pathname}?${params}`;
  const held = useRef<string | null>(null);
  // Whether the page is to be read again once that address is back.
  const again = useRef(false);
  const left = useEffectEvent(() => {
    const address = held.current;
    held.current = null;
    // What is saved is closed by `settle`. One that is closed already is left as it is: closed again while a page is on
    // its way, it would shut itself right after it is opened next.
    if (!address || saved.current || !open) return;
    const kept = open && (pending || isTyped());
    setOpen(kept);
    setAsking(kept && !pending);
    if (!kept) return;
    window.history.pushState(null, '', address);
    // The page behind it is that of another address by now (`for=<batch>` went too).
    if (bare(address) !== bare(here)) again.current = true;
  });
  useEffect(() => {
    if (!wanted) return left();
    held.current = here;
    if (!again.current) return;
    again.current = false;
    router.replace(here, { scroll: false });
  }, [wanted, here, router]);
  // A dialog its page shows only while something is left to finish (a code to type) goes with the page its action
  // brought back: it says what was done as it goes.
  useEffect(() => () => settle(), []);

  return (
    <Dialog
      open={open && !early}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) {
          if (isTyped()) return setAsking(true);
          return close();
        }
        setStep(1);
        setOpen(true);
      }}
    >
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        showCloseButton={!pending}
        {...(description ? {} : { 'aria-describedby': undefined })}
        onOpenAutoFocus={() => {
          opener.current ??= document.activeElement;
        }}
        // With a trigger, the dialog itself goes back to it.
        onCloseAutoFocus={(event) => {
          const from = opener.current;
          opener.current = null;
          if (trigger) return;
          event.preventDefault();
          returnFocus(from, `new=${openParam}`);
        }}
        className={cn(FRAME, SIZE[size])}
      >
        <DialogHeader className="shrink-0 flex-row items-start gap-4 border-b px-6 py-5 pr-14 text-left">
          {icon && <span className="icon-chip size-11 [&_svg]:size-6">{icon}</span>}
          <div className="grid min-w-0 gap-1">
            <DialogTitle className="text-lg leading-snug">{title}</DialogTitle>
            {description && <DialogDescription className="leading-relaxed">{description}</DialogDescription>}
            {count > 1 && !free && (
              <p className="text-muted-foreground text-xs">
                Step {step} of {count}
              </p>
            )}
          </div>
        </DialogHeader>
        <div className={cn('flex min-h-0 flex-1 flex-col', sections && 'min-h-[min(38rem,72dvh)] lg:flex-row')}>
          {sections && <Sections sections={sections} step={step} onStep={setStep} />}
          <div
            ref={keepBody}
            onPointerDownCapture={noteBefore}
            onKeyDownCapture={noteBefore}
            onDropCapture={noteBefore}
            onFocusCapture={(event) => {
              last.current = event.target;
            }}
            // The sections are of different lengths; the window keeps its height, and its buttons their place.
            className={cn(
              BODY,
              sections &&
                'flex flex-col [&_[data-slot=form-footer]]:mt-auto [&>form]:flex [&>form]:shrink-0 [&>form]:grow [&>form]:flex-col',
            )}
          >
            {preface && <div className="border-b px-6 py-4">{preface}</div>}
            {!action && (
              <div className="grid gap-5 px-6 pt-5 [&>*]:min-w-0">
                {children}
                <div data-slot="form-footer" className="flex">
                  <DialogClose asChild>
                    <Button type="button">Done</Button>
                  </DialogClose>
                </div>
              </div>
            )}
            {action && (
              <ActionForm
                action={action}
                submitLabel={step < count && !free ? 'Next' : submitLabel}
                onNext={step < count && !free ? () => setStep(step + 1) : undefined}
                keepValues
                submitVariant={submitVariant}
                newWindow={newWindow}
                onPendingChange={setPending}
                onStep={setStep}
                onSuccess={(data) => {
                  // What came of it stands at the top of a window that stays.
                  if (stays) body.current?.scrollTo({ top: 0 });
                  else saved.current = { data };
                }}
                secondary={
                  step > 1 && !free ? (
                    <Button type="button" variant="outline" disabled={pending} onClick={() => setStep(step - 1)}>
                      Back
                    </Button>
                  ) : (
                    <DialogClose asChild>
                      <Button type="button" variant="outline" disabled={pending}>
                        {stays ? 'Close' : 'Cancel'}
                      </Button>
                    </DialogClose>
                  )
                }
              >
                <Step value={step}>{children}</Step>
              </ActionForm>
            )}
          </div>
        </div>
        <DiscardQuestion
          open={asking}
          onKeep={() => setAsking(false)}
          onDiscard={() => {
            setAsking(false);
            onDiscard?.();
            close();
          }}
          // After "Discard" the window itself says where the cursor goes.
          onClosed={() => open && returnFocus(last.current)}
        />
      </DialogContent>
    </Dialog>
  );
}

// Asked before what was typed in a window, or on a page of marks, is gone. No button opens it, so `onClosed` says where
// the cursor goes then.
export function DiscardQuestion({
  open,
  onKeep,
  onDiscard,
  onClosed,
}: {
  open: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  onClosed: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onKeep()}>
      <AlertDialogContent
        size="sm"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
          <AlertDialogDescription>What you changed here is not saved.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <Button variant="destructive" onClick={onDiscard}>
            Discard
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Around a window whose page has what it shows only while the address names it: a batch's New class, a policy's editor.
// `at` are the parameters its page was read with, and without a window there it holds nothing. Back takes them away, and
// the page without them comes, before the window can ask about what was filled in and put the address back. So this shows
// what it showed until the page of its address is here again. One that is not in the address is null: an undefined one
// would be left out on its way from the server, and any value would do.
export function KeepForm({ at, children }: { at: Record<string, string | null>; children: ReactNode }) {
  const params = useSearchParams();
  const [shown, setShown] = useState(children);
  const here = Boolean(children) && Object.entries(at).every(([key, value]) => params.get(key) === value);
  if (here && shown !== children) setShown(children);
  return here ? children : shown;
}

// The sections of a full-screen editor, beside its form; below a laptop's width a dropdown above it, as in Settings.
function Sections({
  sections,
  step,
  onStep,
}: {
  sections: readonly DialogSection[];
  step: number;
  onStep: (step: number) => void;
}) {
  return (
    <>
      <ol
        aria-label="Sections"
        className="grid w-60 shrink-0 content-start gap-0.5 overflow-y-auto border-r p-3 max-lg:hidden"
      >
        {sections.map(({ title, note }, i) => (
          <li key={title}>
            <button
              type="button"
              aria-current={step === i + 1 ? 'step' : undefined}
              onClick={() => onStep(i + 1)}
              className="hover:bg-foreground/[0.04] aria-[current=step]:bg-brand-soft focus-visible:ring-ring/50 grid w-full gap-0.5 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-[3px]"
            >
              <span className="text-[0.9375rem] leading-tight font-medium">{title}</span>
              {note && <span className="text-muted-foreground text-xs tabular-nums">{note}</span>}
            </button>
          </li>
        ))}
      </ol>
      <div className="border-b px-6 py-3 lg:hidden [&_[data-slot=native-select-wrapper]]:w-full">
        <NativeSelect aria-label="Section" value={step} onChange={(event) => onStep(Number(event.target.value))}>
          {sections.map(({ title }, i) => (
            <NativeSelectOption key={title} value={i + 1}>
              {title}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
    </>
  );
}
