'use client';

import { useState } from 'react';
import { FieldErrors } from '@/components/action-form';
import { Checkbox } from '@/components/ui/checkbox';
import type { PresetKey } from '@/lib/schemas/permissions';

type Option = { id: string; label: string };

// J5's Edit roles: a check box for each role the viewer may give; a Dean is limited to schools and a Head of department
// to departments (01 §7.4), whose lists appear when one of those roles is ticked.
export function RoleChoice({
  roles,
  chosen,
  schools,
  departments,
  inSchools,
  inDepartments,
}: {
  roles: { id: string; name: string; description: string; preset: PresetKey | null }[];
  chosen: string[];
  schools: Option[];
  departments: Option[];
  inSchools: string[];
  inDepartments: string[];
}) {
  const [picked, setPicked] = useState(() => new Set(chosen));
  const has = (preset: PresetKey) => roles.some((r) => r.preset === preset && picked.has(r.id));
  const toggle = (id: string, on: boolean) =>
    setPicked((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <>
      <fieldset className="grid gap-2.5">
        <legend className="mb-2 text-sm font-medium">Roles</legend>
        {roles.map((role) => (
          <label key={role.id} className="flex items-start gap-3 text-sm leading-snug">
            <Checkbox
              name="roleIds[]"
              value={role.id}
              defaultChecked={chosen.includes(role.id)}
              onCheckedChange={(on) => toggle(role.id, on === true)}
              className="mt-0.5"
            />
            <span>
              <b className="font-medium">{role.name}</b>
              <span className="text-muted-foreground"> · {role.description}</span>
            </span>
          </label>
        ))}
        <FieldErrors name="roleIds[]" />
      </fieldset>
      {has('dean') && <Pick legend="Their school" name="schoolIds[]" options={schools} chosen={inSchools} />}
      {has('hod') && (
        <Pick legend="Their department" name="departmentIds[]" options={departments} chosen={inDepartments} />
      )}
    </>
  );
}

function Pick({
  legend,
  name,
  options,
  chosen,
}: {
  legend: string;
  name: string;
  options: Option[];
  chosen: string[];
}) {
  return (
    <fieldset className="grid gap-2.5">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {options.map((option) => (
        <label key={option.id} className="flex items-center gap-3 text-sm">
          <Checkbox name={name} value={option.id} defaultChecked={chosen.includes(option.id)} />
          {option.label}
        </label>
      ))}
      <FieldErrors name={name} />
    </fieldset>
  );
}
