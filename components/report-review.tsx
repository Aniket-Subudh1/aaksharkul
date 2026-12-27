'use client';

import { reportReview } from '@/app/(public)/school/[workspace]/c/[slug]/actions';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

const WHY = [
  { value: 'spam', label: 'Spam' },
  { value: 'offensive', label: 'Offensive' },
  { value: 'off_topic', label: 'Not about this course' },
  { value: 'other', label: 'Something else' },
];

// M21 (STO-11): says a review is wrong, and why, in a small modal (UX-04). For anyone signed in at the workspace: a
// learner on the page that sells, and whoever sells the course on its Selling tab. The review stays in sight; the
// platform looks at what is reported.
export function ReportReview({ review }: { review: { id: string; name: string } }) {
  return (
    <FormDialog
      trigger={
        <Button variant="ghost" size="sm" className="text-muted-foreground -ml-2 w-fit">
          Report
        </Button>
      }
      title="Report this review"
      description={`By ${review.name}. It stays in sight while we look at it.`}
      action={async (input) => {
        const sent = await reportReview(input);
        return !sent.ok && sent.code === 'UNAUTHENTICATED' ? { ...sent, message: 'Sign in to report a review.' } : sent;
      }}
      submitLabel="Send report"
      successMessage="Thank you. We will look at this review."
    >
      <input type="hidden" name="reviewId" value={review.id} />
      <Choice name="reason" label="Why" options={WHY} defaultValue="spam" />
      <Field name="details" label="Details">
        <Textarea name="details" rows={3} maxLength={300} />
      </Field>
    </FormDialog>
  );
}
