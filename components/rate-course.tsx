import type { ReactNode } from 'react';
import { Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { postReview } from '@/app/(app)/purchases/actions';

const WORDS = ['5 – Excellent', '4 – Good', '3 – All right', '2 – Not good', '1 – Poor'];

// M21 (STO-11, J10; UX-04, UX-15): a learner rates what an order gave them, in one small modal: five radio buttons,
// each with its words, and a few words of their own if they like. Opened from the course's own page and from the
// purchase's panel; written again, it replaces the first.
export function RateCourse({
  orderRef,
  title,
  word = 'course',
  review,
  trigger,
}: {
  orderRef: string;
  title: string;
  word?: string;
  review: { rating: number; text: string } | null;
  trigger: ReactNode;
}) {
  return (
    <FormDialog
      trigger={trigger}
      title={review ? 'Change your rating' : `Rate this ${word}`}
      description={`${title}. Other learners see your first name and what you write.`}
      action={postReview}
      submitLabel={review ? 'Save changes' : 'Post review'}
      successMessage="Thanks for your review."
    >
      <input type="hidden" name="ref" value={orderRef} />
      <fieldset className="grid gap-2.5">
        <legend className="mb-2.5 text-sm font-medium">Your rating</legend>
        <RadioGroup name="rating" defaultValue={String(review?.rating ?? 5)} className="gap-1">
          {WORDS.map((words) => (
            <label key={words} className="flex min-h-9 items-center gap-2.5 text-[0.9375rem]">
              <RadioGroupItem value={words.charAt(0)} />
              {words}
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      <Field name="text" label="Your review" hint="Up to 1,000 characters. No links or phone numbers.">
        <Textarea name="text" rows={3} maxLength={1000} defaultValue={review?.text ?? ''} />
      </Field>
    </FormDialog>
  );
}
