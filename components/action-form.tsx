'use client';

import {
  createContext,
  startTransition,
  use,
  useActionState,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { unstable_rethrow } from 'next/navigation';
import { CheckCircleIcon, CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmSubmit } from '@/components/confirm-submit';
import { useSaid, useUndo, type Undo } from '@/components/toaster';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { TAB_WORKSPACE, type ActionResult } from '@/lib/errors';

type Result = ActionResult<unknown> | null;
type Errors = Partial<Record<string, string[]>>;
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
// What is wrong now, by the name of each box, and how a box that changes its value itself says that it did.
const FormWords = createContext<{ errors: Errors; righted: (place: string) => void }>({
  errors: {},
  righted: () => {},
});
export const useFormWords = () => use(FormWords);
const noSubscription = () => () => {};

export const isControl = (el: unknown): el is Control =>
  el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;

const BOXES = 'input:not([type=hidden]), select, textarea';

const isPicked = (el: Control) =>
  el instanceof HTMLSelectElement || ['radio', 'checkbox', 'date', 'datetime-local', 'time', 'file'].includes(el.type);

const day = (value: string) =>
  new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

// What is wrong with a box, in words that say how to put it right; null when nothing is. A box with a pattern says
// what it takes in its `title`.
function problemOf(el: Control): string | null {
  const { validity } = el;
  if (!el.willValidate || validity.valid) return null;
  if (validity.customError) return el.validationMessage;
  if (validity.valueMissing) {
    if (el.getAttribute('role') === 'combobox') return 'Choose one.';
    if (el.type === 'checkbox') return 'Tick this to go on.';
    if (el.type === 'file') return 'Choose a file.';
    if (el.type === 'date') return 'Choose a day.';
    if (el.type === 'time') return 'Choose a time.';
    if (el.type === 'datetime-local') return 'Choose a day and a time.';
    return isPicked(el) ? 'Choose one.' : 'Fill this in.';
  }
  if (validity.typeMismatch) {
    return el.type === 'url'
      ? 'Write the full web address, like https://example.com.'
      : 'Write the full e-mail address, like name@example.com.';
  }
  if (el instanceof HTMLInputElement) {
    if (validity.tooShort) return `Use at least ${el.minLength} characters.`;
    if (validity.patternMismatch && el.title) return el.title;
    if (validity.rangeUnderflow) return `Choose ${day(el.min)} or later.`;
    if (validity.rangeOverflow) return `Choose ${day(el.max)} or earlier.`;
    if (validity.badInput) return 'Finish the date and time.';
  }
  return el.validationMessage;
}

// Goes to a box, in the middle of what scrolls, so that the words under it are seen too.
function goTo(el: HTMLElement) {
  el.focus();
  el.scrollIntoView({ block: 'center' });
}

// Where a box's error is shown: the nearest `Field` around it, or the `FieldErrors` of its name.
const placeOf = (el: Control) =>
  el.closest<HTMLElement>('[data-field]')?.dataset.field ??
  (el.name && el.form?.querySelector(`[data-errors="${CSS.escape(el.name)}"]`) ? el.name : null);

// What a person sees of a box: the tick boxes, the radio buttons and the text editor we draw keep one of the browser's
// beside them, hidden, which the form sends.
const shownOf = (el: Control): HTMLElement =>
  (el.type === 'hidden' && el.parentElement?.querySelector<HTMLElement>('[contenteditable=true]')) ||
  (el.getAttribute('aria-hidden') === 'true' && el.parentElement?.querySelector('button')) ||
  el;

// A box the form brings into view may sit in a folded section, or in several.
function unfold(el: Element) {
  for (let fold = el.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true;
}

// A create answers `{ next }`, the page to open.
export function nextOf(data: unknown) {
  return typeof data === 'object' && data !== null && 'next' in data && typeof data.next === 'string'
    ? data.next
    : null;
}

// An action may say what it did ("3 people added."): `{ message }` is shown in place of the form's own words.
export const messageOf = (data: unknown) =>
  typeof data === 'object' && data !== null && 'message' in data && typeof data.message === 'string'
    ? data.message
    : null;

// What a page sends to an action, marked with the workspace the page belongs to (app-nav's WorkspaceTab), so that one
// left open in a tab is refused after a switch in another (M19, J6).
export function bodyOf(fields: Record<string, string>, body = new FormData()): FormData {
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  const workspace = document.querySelector<HTMLElement>('[data-ws]')?.dataset.ws;
  if (workspace) body.set(TAB_WORKSPACE, workspace);
  return body;
}

// For a save whose answer never came: the connection was lost, or a deploy has put another action in its place, which no
// second try finds. What was written stays in the form. It may have been saved all the same, so the words do not say it
// was not. A redirect also comes as an error, and is passed on.
const unheard = (error: unknown): ActionResult<unknown> => {
  unstable_rethrow(error);
  return {
    ok: false,
    code: 'INTERNAL',
    message:
      'No answer came back. Nothing here is lost: check your connection and press the button again. If it happens again, reload the page.',
  };
};

export function ActionForm({
  action,
  submitLabel,
  successMessage,
  submitVariant = 'default',
  submitSize = 'default',
  submitIcon,
  iconOnly = false,
  fullWidth = false,
  confirm,
  undo,
  replaceOnSuccess = false,
  keepValues = false,
  onNext,
  newWindow,
  onSuccess,
  onPendingChange,
  onStep,
  secondary,
  stickyFooter = false,
  children,
}: {
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  submitLabel: string;
  successMessage?: string;
  submitVariant?: 'default' | 'destructive' | 'outline';
  submitSize?: 'default' | 'sm';
  // An icon before the label; with `iconOnly` the label becomes the button's accessible name and tooltip.
  submitIcon?: ReactNode;
  iconOnly?: boolean;
  fullWidth?: boolean;
  // Asks first: the submit button opens a dialog and only its confirm button submits the form.
  confirm?: { title: string; message: string };
  // Said once it is done, with the way back (UX-27); then it needs no confirm.
  undo?: Undo;
  replaceOnSuccess?: boolean;
  // Leaves the fields as typed after a success the caller answers by asking for more (T7b: the code, then the name).
  keepValues?: boolean;
  // A step before the last (UX-05): the button checks the fields shown and goes on instead of sending the form.
  onNext?: () => void;
  // The name of the window the answer's `next` opens in. The press opens it, since a browser lets only a press open
  // one; a refusal closes it again, and where windows are blocked `next` opens here.
  newWindow?: string;
  onSuccess?: (data: unknown) => void;
  onPendingChange?: (pending: boolean) => void;
  // Goes back to the step of a modal that holds a value the server refused.
  onStep?: (step: number) => void;
  secondary?: ReactNode;
  // A long form (a grid of marks) keeps its buttons in view at the foot of the screen while it scrolls.
  stickyFooter?: boolean;
  children?: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const opened = useRef<Window | null>(null);
  const refusal = useRef<HTMLDivElement>(null);
  // What had the cursor when the form was sent: its boxes and its button are off until the answer is here.
  const sender = useRef<Element | null>(null);
  // What was refused, until this form has shown it.
  const unseen = useRef<string | null>(null);
  const showUndo = useUndo();
  const tell = useSaid();
  // What the form found itself, and the server's answers the person has started to put right since.
  const [found, setFound] = useState<Errors>({});
  const [changed, setChanged] = useState<readonly string[]>([]);
  const [state, formAction, pending] = useActionState<Result, FormData>(async (_prev, fd) => {
    const result = await action(fd).catch(unheard);
    const away = opened.current;
    opened.current = null;
    setChanged([]);
    if (!result.ok) {
      away?.close();
      // The form may be gone already, as when its panel was closed meanwhile.
      if (form.current) unseen.current = result.message;
      else tell(result.message);
    }
    if (result.ok) {
      if (!keepValues) form.current?.reset();
      onSuccess?.(result.data);
      if (undo) showUndo(undo);
      // Without a caller that handles it (FormDialog), `next` opens as a page load of its own: entering a workspace
      // (M19) must not reuse anything the browser or the action's own request read before.
      const next = nextOf(result.data);
      if (next && newWindow) (away ?? window).location.assign(next);
      else if (next && !onSuccess) window.location.assign(next);
      // A form that shows nothing of its own when it is done, and may be gone by then, says what the action did.
      const did = messageOf(result.data);
      if (did && !(next || onSuccess || undo || successMessage || replaceOnSuccess)) tell(did);
    }
    return result;
  }, null);
  useEffect(() => onPendingChange?.(pending), [pending, onPendingChange]);
  const answered = state && !state.ok ? state.fieldErrors : undefined;
  const refused = useEffectEvent((result: Result) => {
    unseen.current = null;
    if (!result || result.ok) return;
    // Unless the person has gone on elsewhere meanwhile.
    const had = sender.current;
    if (had instanceof HTMLElement && form.current?.contains(had) && document.activeElement?.contains(form.current)) {
      had.focus({ preventScroll: true });
    }
    // Two lists in one form may name their boxes alike; the one not in use is disabled.
    const inUse = (selector: string) =>
      [...(form.current?.querySelectorAll<HTMLElement>(selector) ?? [])].find((el) => !el.closest(':disabled'));
    // Where each is said: at its box, or in the words of a group of boxes (`FieldErrors`).
    const places = Object.keys(result.fieldErrors ?? {}).flatMap((name) => {
      const box = inUse(`[data-field="${CSS.escape(name)}"] :is(${BOXES})`);
      return box ?? inUse(`[data-errors="${CSS.escape(name)}"]`) ?? [];
    });
    // The first on the page, whatever the order of the answer.
    const [place] = places.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    if (!place) return refusal.current?.scrollIntoView({ block: 'nearest' });
    const step = place.closest<HTMLElement>('[data-step][hidden]')?.dataset.step;
    if (step) return onStep?.(Number(step));
    unfold(place);
    if (isControl(place)) goTo(shownOf(place));
    else place.scrollIntoView({ block: 'nearest' });
  });
  useEffect(() => {
    // In braces: `scrollIntoView` answers with a promise in newer browsers, which React would call as a clean-up.
    refused(state);
  }, [state]);
  // The page that comes back with an answer may have this form no more, as when someone else has done the same just
  // before: what was refused is then said at the foot of the screen.
  const goes = useEffectEvent(() => {
    if (unseen.current) tell(unseen.current);
  });
  useEffect(() => () => goes(), []);

  // Says what is wrong with one box beside it, or clears what was said. A box with no place for words gets its border
  // in red and the browser's own bubble.
  function say(el: Control, problem: string | null) {
    const place = placeOf(el);
    if (place === null) return el.setAttribute('aria-invalid', String(problem !== null));
    if (problem === null) return unsay(place);
    setFound((before) => ({ ...before, [place]: [problem] }));
  }

  // Taken out, not emptied: what the server answered about this box still stands until it is changed.
  function unsay(place: string) {
    setFound((before) => {
      const { [place]: said, ...others } = before;
      return said ? others : before;
    });
  }

  // A box has another value: what was said about the one before no longer holds.
  function righted(place: string) {
    unsay(place);
    setChanged((before) => (before.includes(place) ? before : [...before, place]));
  }

  // Every box of the step shown; the first wrong one is brought into view, out of a folded section if need be.
  function isRight() {
    const wrong = [...(form.current?.elements ?? [])].filter(
      (el): el is Control => isControl(el) && !el.closest('[hidden]') && problemOf(el) !== null,
    );
    setFound({});
    // The first box of a group speaks for it, so the last one said must be the first one wrong.
    for (const el of wrong.toReversed()) say(el, problemOf(el));
    const [first] = wrong;
    if (!first) return true;
    unfold(first);
    goTo(shownOf(first));
    if (placeOf(first) === null) first.reportValidity();
    return false;
  }
  // Before hydration onSubmit is not attached: a native submit would send the fields (a password) in the URL.
  // The button stays disabled until then, which also blocks Enter; method="post" keeps fields out of the URL regardless.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  if (replaceOnSuccess && state?.ok) {
    return <SuccessState message={messageOf(state.data) ?? successMessage ?? 'Saved.'} />;
  }
  const submit = (
    <Button
      type={confirm ? 'button' : 'submit'}
      variant={submitVariant}
      size={iconOnly ? 'icon-sm' : submitSize}
      disabled={pending || !hydrated}
      aria-busy={pending}
      aria-label={iconOnly ? submitLabel : undefined}
      title={iconOnly ? submitLabel : undefined}
      className={cn(fullWidth && 'h-11 w-full text-sm')}
    >
      {pending ? <CircleNotchIcon className="animate-spin" /> : submitIcon}
      {!iconOnly && submitLabel}
    </Button>
  );
  // `<form action>` would make React clear every field after each submit, including a failed one.
  return (
    <form
      ref={form}
      method="post"
      noValidate={hydrated}
      onBlur={(event) => {
        const el = event.target;
        // Passing through an empty box is not a mistake yet; sending the form without it is.
        if (isControl(el) && el.value.trim() !== '') say(el, problemOf(el));
      }}
      onChange={(event) => {
        const el = event.target;
        if (!isControl(el)) return;
        const place = placeOf(el);
        if (place !== null && answered?.[place] && !changed.includes(place)) setChanged([...changed, place]);
        const said = place === null ? el.getAttribute('aria-invalid') === 'true' : found[place] !== undefined;
        if (said && problemOf(el) === null) say(el, null);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!isRight()) return;
        if (onNext) return onNext();
        // The button that submitted the form posts its own name and value (M04: "Save and open the next").
        const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
        const fd = bodyOf({}, new FormData(event.currentTarget, submitter));
        sender.current = document.activeElement;
        if (newWindow) opened.current = window.open('', newWindow);
        startTransition(() => formAction(fd));
      }}
      className="grid gap-5"
    >
      {state && !state.ok && (
        // Brought into view, it stops below the top bar of the page.
        <Alert ref={refusal} variant="destructive" className="border-destructive/25 bg-destructive/5 scroll-mt-24">
          <WarningCircleIcon weight="duotone" />
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state?.ok && successMessage && (
        <Alert role="status" className="border-success/25 bg-success/5 text-success">
          <CheckCircleIcon weight="duotone" />
          <AlertDescription className="text-success">{messageOf(state.data) ?? successMessage}</AlertDescription>
        </Alert>
      )}
      <FormWords
        value={{
          errors: { ...answered, ...Object.fromEntries(changed.map((name) => [name, undefined])), ...found },
          righted,
        }}
      >
        <fieldset
          disabled={pending}
          className="grid min-w-0 gap-5 transition-opacity not-has-[>:not([type=hidden])]:hidden disabled:opacity-60"
        >
          {children}
        </fieldset>
      </FormWords>
      <div
        data-slot="form-footer"
        className={cn(
          'flex flex-wrap items-center gap-2',
          secondary && 'justify-end',
          stickyFooter && 'bg-card ring-border/70 sticky bottom-3 z-10 rounded-md p-3 ring-1',
        )}
      >
        {secondary}
        {confirm ? (
          <ConfirmSubmit
            {...confirm}
            confirmLabel={submitLabel}
            variant={submitVariant === 'destructive' ? 'destructive' : 'default'}
            pending={pending}
            ready={isRight}
          >
            {submit}
          </ConfirmSubmit>
        ) : (
          submit
        )}
      </div>
    </form>
  );
}

function SuccessState({ message }: { message: string }) {
  return (
    <div role="status" className="grid justify-items-center gap-4 py-8 text-center">
      <svg viewBox="0 0 52 52" aria-hidden="true" className="text-success motion-safe:animate-success-pop size-16">
        <circle cx="26" cy="26" r="25" fill="currentColor" opacity="0.12" />
        <circle cx="26" cy="26" r="19" fill="currentColor" />
        <path
          d="M17 26.5l6 6 12-13"
          fill="none"
          stroke="white"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray={1}
          className="motion-safe:animate-success-draw"
        />
      </svg>
      <p className="max-w-sm text-base font-semibold text-balance">{message}</p>
    </div>
  );
}

// A box to type in that may stay empty says "(optional)" after its label by itself (globals.css), so the words never
// differ from what is required.
export function Field({
  name,
  label,
  hint,
  children,
}: {
  name: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const errors = useFormWords().errors[name];
  const wrong = errors !== undefined && errors.length > 0;
  // The box is whatever the caller put inside, so it is tied to its words here.
  useEffect(() => {
    const words = [wrong && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ');
    for (const box of field.current?.querySelectorAll(`:is(${BOXES})`) ?? []) {
      box.setAttribute('aria-invalid', String(wrong));
      if (words) box.setAttribute('aria-describedby', words);
      else box.removeAttribute('aria-describedby');
    }
  }, [id, hint, wrong]);
  return (
    <div ref={field} data-field={name} className="grid content-start gap-2">
      <label className="grid gap-2">
        <span data-slot="field-label" className="text-sm font-medium">
          {label}
        </span>
        {children}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs leading-relaxed">
          {hint}
        </p>
      )}
      {wrong && (
        <div id={`${id}-error`} role="alert">
          <Words errors={errors} />
        </div>
      )}
    </div>
  );
}

// Where `Field`'s single <label> does not fit: a tick box, a choice, the text editor, a box of a grid, or a group of
// boxes that share one list of words. What is one box or one choice is tied to the words here. The boxes of a grid share
// their name, so each is known by the `data-field` around it.
export function FieldErrors({ name }: { name: string }) {
  const id = useId();
  const words = useRef<HTMLDivElement>(null);
  const errors = useFormWords().errors[name];
  const wrong = errors !== undefined && errors.length > 0;
  useEffect(() => {
    if (!wrong) return;
    const boxes = [...(words.current?.closest('form')?.elements ?? [])].filter(
      (el): el is Control =>
        isControl(el) &&
        (el.name === name || (el.type !== 'hidden' && el.closest<HTMLElement>('[data-field]')?.dataset.field === name)),
    );
    const box = boxes[0]?.closest('[role=radiogroup]') ?? (boxes.length === 1 ? shownOf(boxes[0]) : null);
    if (!box) return;
    const before = box.getAttribute('aria-describedby');
    box.setAttribute('aria-invalid', 'true');
    box.setAttribute('aria-describedby', before ? `${before} ${id}` : id);
    return () => {
      box.removeAttribute('aria-invalid');
      if (before) box.setAttribute('aria-describedby', before);
      else box.removeAttribute('aria-describedby');
    };
  }, [id, name, wrong]);
  return (
    <div ref={words} id={id} data-errors={name} role="alert" hidden={!wrong}>
      {errors && <Words errors={errors} />}
    </div>
  );
}

export function Words({ errors }: { errors: string[] }) {
  return errors.map((error) => (
    <p key={error} className="text-destructive flex gap-1.5 text-sm">
      <WarningCircleIcon weight="fill" aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {error}
    </p>
  ));
}
