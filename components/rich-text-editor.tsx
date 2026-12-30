'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import type { RichTextDoc } from '@/lib/schemas/common';

// M18: the editor's library (Tiptap, about 400 KB of script) is fetched when an editor is first shown, not with every
// page that could show one. A student's Lessons tab, lesson page and Course plan used to fetch it and never use it,
// because a page's scripts are loaded for whatever the page imports, shown or not.
const TiptapEditor = dynamic(() => import('@/components/rich-text-editor-tiptap').then((m) => m.TiptapEditor), {
  ssr: false,
  loading: () => <div aria-busy="true" className="border-input bg-card min-h-36 rounded-lg border" />,
});

// The form field lives here, not in the editor, so a form submitted before the editor has arrived still carries the
// saved text.
export function RichTextEditor({
  name,
  label,
  initial,
  placeholder,
  onChange,
}: {
  name: string;
  // What it is called, for a screen reader: the words over it cannot be tied to it.
  label: string;
  initial?: RichTextDoc | null;
  placeholder?: string;
  // The same JSON string the hidden input holds ('' while empty), for a parent that saves as the person types (M04).
  onChange?: (value: string) => void;
}) {
  const [value, setValue] = useState(() => (initial ? JSON.stringify(initial) : ''));
  return (
    <div>
      <TiptapEditor
        label={label}
        initial={initial}
        placeholder={placeholder}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
      <input type="hidden" name={name} value={value} />
    </div>
  );
}
