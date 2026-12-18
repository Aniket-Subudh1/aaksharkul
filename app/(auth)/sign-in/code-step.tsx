'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ActionForm, Field, nextOf } from '@/components/action-form';
import { AUTH_INPUT, AuthHeading } from '@/components/auth-screen';
import { Input } from '@/components/ui/input';
import { confirmLearnerCode, resendLearnerCode } from './actions';

const RESEND_AFTER_SEC = 60;

const needsName = (data: unknown) => typeof data === 'object' && data !== null && 'needsName' in data;

// J9 steps 2 and 3: the code, and the name with it for someone new. The code stays typed while the name is asked, so
// both go together and nothing is kept between the two.
export function CodeStep({
  otpId,
  email,
  sentAt,
  busy,
  next,
}: {
  otpId: string;
  email: string;
  sentAt: number;
  busy: boolean;
  next: string | null;
}) {
  const [isNew, setNew] = useState(false);
  const wait = useWait(sentAt);
  const router = useRouter();
  const back = next ? `/login?next=${encodeURIComponent(next)}` : '/login';
  return (
    <>
      {isNew ? (
        <AuthHeading title="You are new here">
          Your code is right. Tell us your name once: your teachers will see it.
        </AuthHeading>
      ) : (
        <AuthHeading title="Check your e-mail">
          We sent a 6-digit code to <b className="text-foreground font-semibold">{email}</b>. It works for 10 minutes.
          {busy &&
            ' Many people are asking for codes right now. If yours has not come in five minutes, send a new one.'}
        </AuthHeading>
      )}
      <ActionForm
        action={confirmLearnerCode}
        submitLabel={isNew ? 'Continue' : 'Sign in'}
        fullWidth
        keepValues
        onSuccess={(data) => {
          if (needsName(data)) setNew(true);
          else window.location.assign(nextOf(data) ?? '/home');
        }}
      >
        <input type="hidden" name="otpId" value={otpId} />
        {next && <input type="hidden" name="next" value={next} />}
        <Field name="code" label="Code">
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            title="Write the six digits."
            maxLength={6}
            required
            autoFocus
            className={`${AUTH_INPUT} text-center text-xl font-semibold tracking-[0.3em]`}
          />
        </Field>
        {isNew && (
          <Field name="name" label="Your name">
            <Input name="name" autoComplete="name" required maxLength={120} autoFocus className={AUTH_INPUT} />
          </Field>
        )}
      </ActionForm>
      <div className="text-muted-foreground flex items-center justify-between gap-3 text-sm">
        {wait > 0 ? (
          <span>Send a new code in {wait} s</span>
        ) : (
          <ActionForm
            action={resendLearnerCode}
            submitLabel="Send a new code"
            submitVariant="outline"
            submitSize="sm"
            onSuccess={() => router.refresh()}
          >
            <input type="hidden" name="otpId" value={otpId} />
            {next && <input type="hidden" name="next" value={next} />}
          </ActionForm>
        )}
        <Link href={back} className="text-foreground font-medium underline underline-offset-4">
          Use another e-mail
        </Link>
      </div>
    </>
  );
}

// Seconds until a new code may be asked for: the server refuses one sooner anyway. A clock that ticks each second.
const everySecond = (tick: () => void) => {
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
};

function useWait(sentAt: number) {
  const second = useSyncExternalStore(
    everySecond,
    () => Math.floor(Date.now() / 1000),
    () => Math.floor(sentAt / 1000),
  );
  return Math.max(0, RESEND_AFTER_SEC - (second - Math.floor(sentAt / 1000)));
}
