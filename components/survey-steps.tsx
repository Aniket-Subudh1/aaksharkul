'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { FieldErrors } from '@/components/action-form';
import { DialogStep, useDialogStep } from '@/components/form-dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { RATINGS } from '@/lib/schemas/surveys';

// UNI-04: a class's survey, one outcome a step. A press on an answer goes on by itself; with the keyboard, where the
// arrows go through the answers, Next does. Nothing is chosen beforehand: an answer nobody gave would count.
export function SurveySteps({ cos }: { cos: { id: string; code: string; statement: string }[] }) {
  const step = useDialogStep();
  const onward = useRef<number>(undefined);
  const answers = useRef<HTMLDivElement>(null);
  // An arrow key chooses with a click like any other, so what was used last is remembered: a finger or the mouse, or a key.
  const pressed = useRef(false);
  // The second half of a double press falls on the next question, which nobody has read yet.
  useEffect(() => {
    const box = answers.current;
    if (!box) return;
    const open = () => void (box.style.pointerEvents = '');
    box.style.pointerEvents = 'none';
    const soon = window.setTimeout(open, 350);
    return () => {
      window.clearTimeout(soon);
      open();
    };
  }, [step]);
  function goOn(event: MouseEvent<HTMLElement>, last: boolean) {
    if (!pressed.current || last) return;
    const form = event.currentTarget.closest('form');
    window.clearTimeout(onward.current);
    onward.current = window.setTimeout(() => form?.requestSubmit(), 180);
  }
  return (
    <>
      <span aria-hidden="true" className="bg-brand-soft block h-1.5 overflow-hidden rounded-full">
        <span
          className="bg-brand block h-full rounded-full transition-[width]"
          style={{ width: `${(step / cos.length) * 100}%` }}
        />
      </span>
      {cos.map((co, i) => (
        <DialogStep key={co.id} n={i + 1}>
          <div data-field={`rating_${co.id}`} className="grid gap-4">
            <p id={`co-${co.id}`} className="grid gap-1.5">
              <span className="text-lg leading-snug font-semibold text-pretty">{co.statement}</span>
              <span className="text-muted-foreground text-sm">How well can you do this now?</span>
            </p>
            <RadioGroup
              ref={step === i + 1 ? answers : undefined}
              name={`rating_${co.id}`}
              required
              aria-labelledby={`co-${co.id}`}
              onPointerDown={() => void (pressed.current = true)}
              onKeyDown={() => void (pressed.current = false)}
              className="gap-0 overflow-hidden rounded-2xl border"
            >
              {RATINGS.map((label, rating) => (
                <label
                  key={label}
                  onClick={(event) => goOn(event, i === cos.length - 1)}
                  className="has-data-[state=checked]:bg-brand-soft/60 hover:bg-muted/50 flex min-h-13 cursor-pointer items-center gap-3 border-t px-4 text-[0.9375rem] font-medium first:border-t-0"
                >
                  <RadioGroupItem value={String(rating)} className="size-5" />
                  {label}
                </label>
              ))}
            </RadioGroup>
            <FieldErrors name={`rating_${co.id}`} />
          </div>
        </DialogStep>
      ))}
    </>
  );
}
