'use client';

import { useState } from 'react';
import { Field } from '@/components/action-form';
import { PoweredBy } from '@/components/lockup';
import { WorkspaceTile } from '@/components/school-art';
import { Input } from '@/components/ui/input';
import { brandTones } from '@/lib/domain/brand';
import type { WorkspaceKind } from '@/lib/schemas/modules';

const HEX = /^#[0-9a-f]{6}$/i;
// Ours, where a workspace has chosen no colour.
const OURS = '#FF812E';

// `ownName`: the workspace has the own-domain add-on, so our name is not on its pages (M25).
export type Look = {
  name: string;
  kind: WorkspaceKind;
  logoKey: string | null;
  colour: string | null;
  ownName: boolean;
};

// A small picture of the workspace's sign-in page in its logo and colour. The values beside it say the same in words.
export function SignInPicture({ name, kind, logoKey, colour, ownName }: Look) {
  return (
    <div
      role="img"
      aria-label="How your sign-in page looks"
      className="bg-background ring-border w-full max-w-64 rounded-2xl p-3 ring-1"
    >
      <span className="block h-1.5 rounded-full" style={{ background: colour ?? OURS }} />
      <div className="grid justify-items-center gap-2 px-1.5 pt-5 pb-2 text-center">
        <WorkspaceTile kind={kind} logoKey={logoKey} className="size-13 rounded-2xl" />
        <span className="max-w-full truncate text-[0.9375rem] font-semibold">{name}</span>
        <span className="text-xs font-medium" style={{ color: brandTones(colour ?? OURS).ink }}>
          Sign in
        </span>
        <span className="border-input bg-card text-muted-foreground mt-1.5 flex h-8.5 w-full items-center rounded-lg border px-2.5 text-xs">
          Your e-mail
        </span>
        <span className="bg-foreground text-background grid h-8.5 w-full place-items-center rounded-full text-xs font-semibold">
          Continue
        </span>
        {!ownName && <PoweredBy className="mt-2" />}
      </div>
    </div>
  );
}

// The colour and how students reach the workspace, with the picture following the colour as it is chosen.
export function BrandFields({ look, email, whatsapp }: { look: Look; email: string | null; whatsapp: string | null }) {
  const [colour, setColour] = useState(look.colour ?? '');
  const chosen = HEX.test(colour) ? colour : null;
  return (
    <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="grid content-start gap-5">
        <Field
          name="colour"
          label="Colour"
          hint="For headings and lines. Buttons stay dark, so they are always easy to read. Empty: our orange."
        >
          {/* Both boxes sit in the field's one label, so each is named here: the label would name the first after all its words. */}
          <span className="flex gap-2">
            <Input
              name="colour"
              aria-label="Colour"
              value={colour}
              onChange={(event) => setColour(event.target.value)}
              maxLength={7}
              autoComplete="off"
              spellCheck={false}
              placeholder={OURS}
              className="w-32 tabular-nums"
            />
            <input
              type="color"
              aria-label="Pick a colour"
              title="Pick a colour"
              value={chosen ?? OURS}
              onChange={(event) => setColour(event.target.value.toUpperCase())}
              className="border-input bg-card h-9 w-11 shrink-0 cursor-pointer rounded-xl border p-1 pointer-coarse:h-11 pointer-coarse:w-13"
            />
          </span>
        </Field>
        <Field name="email" label="E-mail for questions" hint="Where students write for help. Empty: the Owner's.">
          <Input name="email" type="email" autoComplete="off" spellCheck={false} defaultValue={email ?? ''} />
        </Field>
        <Field name="whatsapp" label="WhatsApp number">
          <span className="relative block w-56">
            <span className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-sm">
              +91
            </span>
            <Input
              name="whatsapp"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              defaultValue={whatsapp?.replace('+91', '') ?? ''}
              className="pl-12 tabular-nums"
            />
          </span>
        </Field>
      </div>
      <div className="bg-muted/60 grid content-start justify-items-center gap-2.5 rounded-2xl p-4">
        <p className="text-muted-foreground text-xs font-semibold">Preview, as you choose</p>
        <SignInPicture {...look} colour={chosen} />
      </div>
    </div>
  );
}
