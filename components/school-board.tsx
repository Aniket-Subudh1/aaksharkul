'use client';

import { createContext, use, useId, useState, type ComponentProps, type ReactNode } from 'react';
import Image from 'next/image';
import { FieldErrors } from '@/components/action-form';
import { SchoolArt, USES } from '@/components/school-art';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { WorkspaceUses } from '@/lib/schemas/modules';

// Naming a workspace (M19 J1, J6): what is typed in the field appears on the school's board, wherever the two stand on
// the page. Sign-up's last step and the switcher's "Create a workspace" both use it.
const Board = createContext<{ name: string; setName: (name: string) => void }>({ name: '', setName: () => {} });

export function SchoolNaming({ children }: { children: ReactNode }) {
  const [name, setName] = useState('');
  return <Board value={{ name, setName }}>{children}</Board>;
}

export function NamedSchool(props: Omit<ComponentProps<typeof SchoolArt>, 'scene' | 'name'>) {
  return <SchoolArt {...props} scene="individual" name={use(Board).name.trim() || 'Your name here'} />;
}

export function WorkspaceNameInput({ className }: { className?: string }) {
  const { setName } = use(Board);
  return (
    <Input
      name="name"
      placeholder="Asha's Physics Classes"
      required
      minLength={2}
      maxLength={80}
      autoFocus
      onChange={(event) => setName(event.target.value)}
      className={className}
    />
  );
}

// M20b (TST-01, J1): what a workspace is for, as three cards; `USES` (school-art) holds their words and pictures.
export function UsesChoice({
  defaultValue = 'both',
  label = 'What will you do here?',
  hint,
}: {
  defaultValue?: WorkspaceUses;
  label?: string;
  hint?: string;
}) {
  const id = useId();
  return (
    <div data-field="uses" className="grid gap-2.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <RadioGroup name="uses" defaultValue={defaultValue} required aria-labelledby={id} className="gap-2.5">
        {USES.map((use) => (
          <label
            key={use.value}
            className="border-input has-data-[state=checked]:border-foreground has-data-[state=checked]:ring-foreground flex cursor-pointer items-center gap-3.5 rounded-2xl border bg-white p-3 has-data-[state=checked]:bg-[#fffaf5] has-data-[state=checked]:ring-1"
          >
            <span className="bg-brand-soft grid size-12 shrink-0 place-items-center rounded-xl sm:size-14">
              <Image src={use.art} alt="" sizes="56px" className="size-[88%] object-contain" />
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-[0.9375rem] font-semibold">{use.title}</span>
              <span className="text-muted-foreground text-[0.8125rem] leading-snug">{use.line}</span>
            </span>
            <RadioGroupItem value={use.value} className="size-5" />
          </label>
        ))}
      </RadioGroup>
      {hint && <p className="text-muted-foreground text-[0.8125rem]">{hint}</p>}
      <FieldErrors name="uses" />
    </div>
  );
}
