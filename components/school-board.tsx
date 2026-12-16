'use client';

import { createContext, use, useState, type ComponentProps, type ReactNode } from 'react';
import { SchoolArt } from '@/components/school-art';
import { Input } from '@/components/ui/input';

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
