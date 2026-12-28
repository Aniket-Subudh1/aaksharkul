'use client';

import { createContext, use, type ReactNode } from 'react';
import { useStored, writeStore } from '@/components/device-store';
import { cn } from '@/lib/cn';
import { OWN_NAMES, type Language } from '@/lib/schemas/languages';

const KEPT = 'lms-read-in';

// M23 (INS-07): the language this device reads tests in, of those a test has; its first until another is chosen. Kept
// for the whole attempt, a reload included, and for its results.
export function useReadIn(languages: readonly Language[]): [Language | null, (language: Language) => void] {
  const kept = useStored(KEPT);
  const language = languages.find((code) => code === kept) ?? languages[0] ?? null;
  return [language, (next) => writeStore(KEPT, next)];
}

// The languages by their own names, one chosen. Nothing where there is no choice.
export function LanguageChoice({
  languages,
  language,
  onChoose,
  className,
}: {
  languages: readonly Language[];
  language: Language | null;
  onChoose: (language: Language) => void;
  className?: string;
}) {
  if (languages.length < 2) return null;
  return (
    <fieldset className={cn('flex flex-wrap items-center gap-x-4 sm:gap-x-5', className)}>
      <legend className="sr-only">Read the questions in</legend>
      {languages.map((code) => (
        <label
          key={code}
          lang={code}
          className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium pointer-coarse:min-h-11"
        >
          <input
            type="radio"
            name="read-in"
            checked={language === code}
            onChange={() => onChoose(code)}
            className="accent-foreground size-4.5"
          />
          {OWN_NAMES[code]}
        </label>
      ))}
    </fieldset>
  );
}

const Reading = createContext<Language | null>(null);

// A list of questions the server has written out in both languages, with the choice above it: `InLanguage` shows each in
// the one chosen.
export function ReadIn({ languages, children }: { languages: readonly Language[]; children: ReactNode }) {
  const [language, choose] = useReadIn(languages);
  return (
    <Reading value={language}>
      <LanguageChoice languages={languages} language={language} onChoose={choose} />
      {children}
    </Reading>
  );
}

export function InLanguage({
  language,
  first,
  second,
}: {
  // The second text's.
  language: Language;
  first: ReactNode;
  second: ReactNode;
}) {
  return use(Reading) === language ? second : first;
}
