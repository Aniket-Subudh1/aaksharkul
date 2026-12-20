'use client';

import { useEffect, useRef, useState } from 'react';
import { previewCorrection } from '@/app/(app)/tests/[aid]/actions';
import { useDialogStep } from '@/components/form-dialog';

// M20b (TST-04, J4 step 2): what putting a question right would change, asked for when its step opens, from what step 1
// holds. Nothing is written until "Mark everyone again".
export function CorrectionPreview({ step }: { step: number }) {
  const current = useDialogStep();
  const here = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    const form = here.current?.closest('form');
    if (current !== step || !form) return;
    let live = true;
    setSaid(null);
    void previewCorrection(new FormData(form)).then((result) => {
      if (!live) return;
      if (!result.ok) return setSaid({ text: result.message, error: true });
      const { answers, gain, lose } = result.data;
      const counts =
        gain === null || lose === null
          ? 'Too many to count here; each one is marked again by the same rule.'
          : `${gain} ${gain === 1 ? 'student gains' : 'students gain'} marks, ${lose} ${lose === 1 ? 'loses' : 'lose'} some.`;
      setSaid({ text: `${answers} ${answers === 1 ? 'answer is' : 'answers are'} marked again: ${counts}`, error: false });
    });
    return () => {
      live = false;
    };
  }, [current, step]);
  return (
    <div ref={here} aria-live="polite">
      {said === null ? (
        <p className="text-muted-foreground text-sm">Working out what changes…</p>
      ) : (
        <p className={said.error ? 'text-destructive text-sm' : 'text-base font-semibold'}>{said.text}</p>
      )}
    </div>
  );
}
