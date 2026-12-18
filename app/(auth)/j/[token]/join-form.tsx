'use client';

import { useEffect, useRef } from 'react';
import { joinCourse } from './actions';
import { sendLearnerCode } from '../../sign-in/actions';
import { ActionForm, Field } from '@/components/action-form';
import { AUTH_INPUT } from '@/components/auth-screen';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

// Joining from the e-mail box goes through the sign-in and comes back here. This tab remembers that it asked to join, so
// coming back joins at once; a link that merely is opened never joins anyone by itself.
const ASKED = 'join';

export function JoinByEmail({ token }: { token: string }) {
  return (
    <div
      className={cn(
        'w-full max-w-[28.75rem] text-left',
        '[&>form]:gap-2 sm:[&>form]:grid-cols-[minmax(0,1fr)_auto] [&>form>[role=alert]]:col-span-full',
        'sm:[&_[data-slot=form-footer]]:items-start sm:[&_[data-slot=form-footer]]:pt-7 [&_[data-slot=form-footer]_button]:h-12 [&_[data-slot=form-footer]_button]:px-8 [&_[data-slot=form-footer]_button]:text-[0.9375rem] max-sm:[&_[data-slot=form-footer]_button]:w-full',
      )}
    >
      <ActionForm
        action={(form) => {
          sessionStorage.setItem(ASKED, token);
          return sendLearnerCode(form);
        }}
        submitLabel="Join course"
      >
        <input type="hidden" name="next" value={`/j/${token}`} />
        <Field name="email" label="Your e-mail" hint="We send a code to sign you in. No password needed.">
          <Input
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            required
            placeholder="name@example.com"
            className={AUTH_INPUT}
          />
        </Field>
      </ActionForm>
    </div>
  );
}

export function JoinNow({ token }: { token: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sessionStorage.getItem(ASKED) !== token) return;
    sessionStorage.removeItem(ASKED);
    box.current?.querySelector('form')?.requestSubmit();
  }, [token]);
  return (
    <div
      ref={box}
      className="w-full max-w-72 [&_[data-slot=form-footer]_button]:h-12 [&_[data-slot=form-footer]_button]:text-[0.9375rem]"
    >
      <ActionForm action={joinCourse} submitLabel="Join course" fullWidth>
        <input type="hidden" name="token" value={token} />
      </ActionForm>
    </div>
  );
}
