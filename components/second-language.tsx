'use client';

import { createContext, use, useState, type ReactNode } from 'react';
import { TranslateIcon } from '@phosphor-icons/react';
import { FieldErrors } from '@/components/action-form';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/cn';
import { LANGUAGE_CODES, LANGUAGES, type Language } from '@/lib/schemas/languages';

const Two = createContext<{
  on: boolean;
  // Whether it has had one since the form opened: its words are then kept, hidden, while it has none.
  had: boolean;
  turn: (on: boolean) => void;
  first: Language;
  second: Language;
  pick: (which: 'first' | 'second', language: Language) => void;
} | null>(null);
const useTwo = () => {
  const two = use(Two);
  if (!two) throw new Error('A second language stands inside TwoLanguages.');
  return two;
};

// M23 (INS-07): around a question's form, whose words are in one language or in two, side by side. With one,
// `secondLanguage` is not sent, so the question has no second text (`secondOf`); the words of one taken away come back
// if it is added again before saving.
export function TwoLanguages({
  second,
  children,
}: {
  second: { first: Language; language: Language } | null;
  children: ReactNode;
}) {
  const [{ on, had }, set] = useState({ on: second !== null, had: second !== null });
  const [pair, setPair] = useState({ first: second?.first ?? 'en', second: second?.language ?? 'hi' });
  return (
    <Two
      value={{
        on,
        had,
        turn: (next) => set({ on: next, had: true }),
        ...pair,
        pick: (which, language) => setPair({ ...pair, [which]: language }),
      }}
    >
      <div data-two={on} className="group/two contents [&>*]:min-w-0">
        {children}
      </div>
    </Two>
  );
}

// Which two they are, above the question's words.
export function LanguagePair() {
  const two = useTwo();
  if (!two.on) return null;
  const pick = (which: 'first' | 'second', label: string) => (
    <NativeSelect
      name={`${which}Language`}
      aria-label={label}
      value={two[which]}
      onChange={(event) => {
        const language = LANGUAGE_CODES.find((code) => code === event.target.value);
        if (language) two.pick(which, language);
      }}
    >
      {LANGUAGE_CODES.map((code) => (
        <NativeSelectOption key={code} value={code}>
          {LANGUAGES[code]}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:gap-x-4">
      {pick('first', 'First language')}
      {pick('second', 'Second language')}
      <div className="col-span-2">
        <FieldErrors name="secondLanguage" />
      </div>
    </div>
  );
}

const QUIET = 'text-brand-ink hover:text-brand-ink hover:bg-brand-soft font-semibold pointer-coarse:h-11';

// Adding the second language, or taking it away, below them.
export function LanguageSwitch() {
  const { on, turn } = useTwo();
  return on ? (
    <div className="bg-brand-soft/60 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl py-2 pr-2 pl-4">
      <p className="text-muted-foreground min-w-0 flex-1 basis-64 text-xs leading-relaxed">
        Students read either one and can change at any time. There is one right answer and one set of marks.
      </p>
      <Button type="button" variant="ghost" size="sm" className={QUIET} onClick={() => turn(false)}>
        Remove second language
      </Button>
    </div>
  ) : (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn(QUIET, '-ml-2.5 justify-self-start')}
      onClick={() => turn(true)}
    >
      <TranslateIcon /> Add a second language
    </Button>
  );
}

// Some words and the same in the second language beside them, under them on a phone. `marked`: a row with a mark or a
// number before it (24 px and its gap), whose columns then still stand under the others'.
export function Beside({
  second,
  marked = false,
  children,
}: {
  second: ReactNode;
  marked?: boolean;
  children: ReactNode;
}) {
  const two = useTwo();
  return (
    <div
      className={cn(
        'grid min-w-0 flex-1 gap-2 [&>*]:min-w-0',
        two.on && 'sm:gap-4',
        two.on && (marked ? 'sm:grid-cols-[calc(50%-1.625rem)_1fr]' : 'sm:grid-cols-2'),
      )}
    >
      {children}
      {two.had && (
        <div lang={two.second} hidden={!two.on}>
          {second}
        </div>
      )}
    </div>
  );
}
