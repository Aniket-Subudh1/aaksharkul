'use client';

import { createContext, use, useRef, useState, type ReactNode } from 'react';
import { ArrowCounterClockwiseIcon, CircleNotchIcon, XIcon } from '@phosphor-icons/react';
import { Toast } from 'radix-ui';
import { OwedAnswers } from '@/components/owed-answers';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import type { ActionResult } from '@/lib/errors';

// What was done, and the action that takes it back (UX-27). The reverse is an ordinary action with its own checks.
export type Undo = {
  message: string;
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  fields: Record<string, string | string[]>;
};

const SHOWN_MS = 8000;
// What was saved, said without a way back (UX-26): it needs no time to decide in, only to be read.
const SAID_MS = 4000;
const LETTER_MS = 60;
type Shown = Undo | { message: string };
const ShowUndo = createContext<(undo: Undo) => void>(() => {});
const ShowSaid = createContext<(message: string) => void>(() => {});

// At the foot of the screen, but at its top while a window is open, whose buttons stand at the foot. One of a page that
// Next keeps hidden does not count.
const VIEWPORT = cn(
  'pointer-events-none fixed inset-x-3 bottom-3 z-[60] mx-auto grid max-w-md gap-2 outline-none print:hidden',
  "[body:has([data-slot=dialog-content][data-state=open]:not([style*='display:_none']))_&]:top-3",
  "[body:has([data-slot=dialog-content][data-state=open]:not([style*='display:_none']))_&]:bottom-auto",
);

export const useUndo = () => use(ShowUndo);
export const useSaid = () => use(ShowSaid);

export function bodyOf(fields: Record<string, string | string[]>): FormData {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const one of Array.isArray(value) ? value : [value]) body.append(name, one);
  }
  return body;
}

// The result of an action that can be undone, at the foot of the screen for 8 seconds: it outlives the row it was about.
// Radix keeps it while it is pointed at or focused, reads it out, and takes the keyboard to it with F8.
export function Toaster({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<(Shown & { id: number })[]>([]);
  const last = useRef(0);
  const show = (shown: Shown) => {
    last.current += 1;
    const id = last.current;
    setNotes((current) => [...current, { ...shown, id }]);
  };
  return (
    <ShowUndo value={show}>
      <ShowSaid value={(message) => show({ message })}>
        <Toast.Provider duration={SHOWN_MS} swipeDirection="down" label="Notice">
          {children}
          {/* M27 (EXM-09). Here and not in a layout: as a part of its own there, every page on a phone was drawn twice. */}
          <OwedAnswers tell={(message) => show({ message })} />
          {notes.map((note) => (
            <Note
              key={note.id}
              shown={note}
              onGone={() => setNotes((current) => current.filter((other) => other.id !== note.id))}
            />
          ))}
          {/* Radix reads each toast out itself; `aria-live` keeps these from being hidden behind an open side panel. */}
          <Toast.Viewport aria-live="off" className={VIEWPORT} />
        </Toast.Provider>
      </ShowSaid>
    </ShowUndo>
  );
}

function Note({ shown, onGone }: { shown: Shown; onGone: () => void }) {
  const undo = 'action' in shown ? shown : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function takeBack() {
    if (!undo) return;
    setBusy(true);
    const result = await undo.action(bodyOf(undo.fields));
    if (result.ok) return onGone();
    setBusy(false);
    setError(result.message);
  }

  return (
    <Toast.Root
      open
      duration={undo ? SHOWN_MS : Math.max(SAID_MS, LETTER_MS * shown.message.length)}
      onOpenChange={(open) => !open && !busy && onGone()}
      className="bg-foreground text-background shadow-elevated motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-4 pointer-events-auto flex min-h-12 items-center gap-2 rounded-2xl py-1.5 pr-1.5 pl-4 data-[swipe=move]:translate-y-[var(--radix-toast-swipe-move-y)]"
    >
      <Toast.Title className="min-w-0 flex-1 text-sm leading-snug font-medium">{error ?? shown.message}</Toast.Title>
      {undo && !error && (
        <Toast.Action asChild altText="Undo">
          <Button
            type="button"
            size="sm"
            disabled={busy}
            aria-busy={busy}
            onClick={(event) => {
              // Radix closes the toast on its action's click; this one stays until the action has answered.
              event.preventDefault();
              void takeBack();
            }}
            className="bg-background/15 hover:bg-background/25 h-9"
          >
            {busy ? <CircleNotchIcon className="animate-spin" /> : <ArrowCounterClockwiseIcon />}
            Undo
          </Button>
        </Toast.Action>
      )}
      <Toast.Close asChild>
        <Button type="button" size="icon" aria-label="Close" className="hover:bg-background/15 bg-transparent">
          <XIcon />
        </Button>
      </Toast.Close>
    </Toast.Root>
  );
}
