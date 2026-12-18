'use client';

import {
  createContext,
  startTransition,
  use,
  useActionState,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { CheckCircleIcon, CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmSubmit } from '@/components/confirm-submit';
import { useUndo, type Undo } from '@/components/toaster';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { TAB_WORKSPACE, type ActionResult } from '@/lib/errors';

type Result = ActionResult<unknown> | null;
const FormErrors = createContext<Partial<Record<string, string[]>> | undefined>(undefined);
const noSubscription = () => () => {};

// A create answers `{ next }`, the page to open (03 §4.1).
export function nextOf(data: unknown) {
  return typeof data === 'object' && data !== null && 'next' in data && typeof data.next === 'string'
    ? data.next
    : null;
}

// An action may say what it did ("3 people added."): `{ message }` is shown in place of the form's own words.
const messageOf = (data: unknown) =>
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
  onSuccess,
  onPendingChange,
  secondary,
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
  onSuccess?: (data: unknown) => void;
  onPendingChange?: (pending: boolean) => void;
  secondary?: ReactNode;
  children?: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const showUndo = useUndo();
  const [state, formAction, pending] = useActionState<Result, FormData>(async (_prev, fd) => {
    const result = await action(fd);
    if (result.ok) {
      if (!keepValues) form.current?.reset();
      onSuccess?.(result.data);
      if (undo) showUndo(undo);
      // Without a caller that handles it (FormDialog), `next` opens as a page load of its own: entering a workspace
      // (M19) must not reuse anything the browser or the action's own request read before.
      const next = nextOf(result.data);
      if (next && !onSuccess) window.location.assign(next);
    }
    return result;
  }, null);
  useEffect(() => onPendingChange?.(pending), [pending, onPendingChange]);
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
      onSubmit={(event) => {
        event.preventDefault();
        if (onNext) return onNext();
        // The button that submitted the form posts its own name and value (M04: "Save and open the next").
        const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
        const fd = bodyOf({}, new FormData(event.currentTarget, submitter));
        startTransition(() => formAction(fd));
      }}
      className="grid gap-5"
    >
      {state && !state.ok && (
        <Alert variant="destructive" className="border-destructive/25 bg-destructive/5">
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
      <FormErrors value={state && !state.ok ? state.fieldErrors : undefined}>
        <fieldset
          disabled={pending}
          className="grid min-w-0 gap-5 transition-opacity not-has-[>:not([type=hidden])]:hidden disabled:opacity-60"
        >
          {children}
        </fieldset>
      </FormErrors>
      <div data-slot="form-footer" className={cn('flex flex-wrap items-center gap-2', secondary && 'justify-end')}>
        {secondary}
        {confirm ? (
          <ConfirmSubmit {...confirm} confirmLabel={submitLabel} variant={submitVariant} pending={pending}>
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
  const errors = use(FormErrors)?.[name];
  return (
    <div className="grid content-start gap-2">
      <label className="grid gap-2">
        <span className="text-sm font-medium">{label}</span>
        {children}
      </label>
      {hint && <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>}
      {errors?.map((e) => (
        <p key={e} className="text-destructive text-sm">
          {e}
        </p>
      ))}
    </div>
  );
}

// For a group of controls that share one error list (a grid of rows), where `Field`'s single <label> does not fit.
export function FieldErrors({ name }: { name: string }) {
  const errors = use(FormErrors)?.[name];
  return errors?.map((e) => (
    <p key={e} className="text-destructive text-sm">
      {e}
    </p>
  ));
}
