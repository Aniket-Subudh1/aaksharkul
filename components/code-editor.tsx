'use client';

import { useMemo } from 'react';
import CodeMirror, { EditorView, type Extension } from '@uiw/react-codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { SQLite, sql } from '@codemirror/lang-sql';

// TP-09 (mock-up B3): a code question's editor — CodeMirror 6, dark, coloured for the runner's six languages (M20d);
// a key it does not know is plain text. The runner loads this file only when a code question shows.
const COLOURS: Record<string, () => Extension> = {
  c: cpp,
  cpp,
  java,
  javascript: () => javascript(),
  python,
  sql: () => sql({ dialect: SQLite }),
};
export function CodeEditor({
  value,
  language,
  label,
  onChange,
}: {
  value: string;
  language: string;
  label: string;
  onChange: (value: string) => void;
}) {
  // Rebuilt only when the language or label changes: new extensions reconfigure the editor.
  const extensions = useMemo(
    () => [
      EditorView.contentAttributes.of({ 'aria-label': label }),
      ...(language in COLOURS ? [COLOURS[language]()] : []),
    ],
    [language, label],
  );
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme="dark"
      height="100%"
      className="h-full text-[0.875rem]"
      basicSetup={{ foldGutter: false }}
    />
  );
}
