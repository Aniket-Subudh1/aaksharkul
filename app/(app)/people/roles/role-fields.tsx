'use client';

import { useState } from 'react';
import { Field, FieldErrors } from '@/components/action-form';
import { DialogStep } from '@/components/form-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { PermissionGroup } from '@/lib/domain/permissions';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';

export type Start = { key: PresetKey; name: string; line: string; permissions: Permission[] };

// J4 steps 2 and 3: what the role starts from, its name and who it is for; then what it can do, with the starting role's
// boxes ticked. A role being edited keeps what it started from.
export function RoleFields({
  starts,
  groups,
  role,
}: {
  starts: Start[];
  groups: PermissionGroup[];
  role?: { id: string; name: string; description: string; basedOn: PresetKey; permissions: Permission[] };
}) {
  const first = starts.find((s) => s.key === 'teacher') ?? starts[0];
  const [from, setFrom] = useState(role?.basedOn ?? first?.key);
  const [ticked, setTicked] = useState(() => new Set(role?.permissions ?? first?.permissions));
  const start = starts.find((s) => s.key === from);
  const tick = (key: Permission, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(key);
    else next.delete(key);
    setTicked(next);
  };
  return (
    <>
      <DialogStep n={1}>
        {role ? (
          <>
            <input type="hidden" name="roleId" value={role.id} />
            <input type="hidden" name="basedOn" value={role.basedOn} />
          </>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Start from</legend>
            <RadioGroup
              name="basedOn"
              value={from}
              onValueChange={(key) => {
                const chosen = starts.find((s) => s.key === key);
                if (!chosen) return;
                setFrom(chosen.key);
                setTicked(new Set(chosen.permissions));
              }}
              className="grid-cols-2 gap-2.5 sm:grid-cols-3"
            >
              {starts.map((s) => (
                <label key={s.key} className="flex items-center gap-2.5 text-sm">
                  <RadioGroupItem value={s.key} /> {s.name}
                </label>
              ))}
            </RadioGroup>
            {start && <p className="text-muted-foreground text-xs">{start.line}.</p>}
            <FieldErrors name="basedOn" />
          </fieldset>
        )}
        <Field name="name" label="Name">
          <Input
            name="name"
            required
            minLength={2}
            maxLength={40}
            defaultValue={role?.name}
            placeholder="Accounts"
            autoComplete="off"
          />
        </Field>
        <Field name="description" label="Who it is for">
          <Input
            name="description"
            required
            maxLength={120}
            defaultValue={role?.description}
            placeholder="Looks after the sales"
            autoComplete="off"
          />
        </Field>
      </DialogStep>
      <DialogStep n={2}>
        <p className="text-sm font-medium">What people with this role can do</p>
        <div className="gap-8 sm:columns-2">
          {groups.map((group) => (
            <fieldset key={group.title} className="mb-4 grid break-inside-avoid gap-1.5">
              <legend className="text-muted-foreground mb-1 text-[0.8125rem]">{group.title}</legend>
              {group.permissions.map(({ key, label }) => (
                <label key={key} className="flex items-start gap-2.5 text-[0.8125rem] leading-snug">
                  <Checkbox
                    name="permissions[]"
                    value={key}
                    checked={ticked.has(key)}
                    onCheckedChange={(on) => tick(key, on === true)}
                    className="mt-px"
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <FieldErrors name="permissions[]" />
      </DialogStep>
    </>
  );
}
