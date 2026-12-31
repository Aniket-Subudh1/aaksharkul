import Link from 'next/link';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { SetupDone } from '@/lib/domain/setup';

// M24 (J1): the way back to a university's checklist until its last step is done: on Home, and on People and Marking
// policies, where the steps that go there leave off.
export function SetupLine({ done }: { done: SetupDone }) {
  const steps = Object.values(done);
  const count = steps.filter(Boolean).length;
  if (count === steps.length) return null;
  return (
    <section className="surface flex flex-wrap items-center gap-4 p-5">
      <PageIcon name="structure" className="size-11" />
      <div className="grid min-w-0 flex-1 basis-60 gap-1.5">
        <h2 className="text-base font-semibold">Set up your university</h2>
        <div className="text-muted-foreground flex items-center gap-3 text-sm">
          <span className="shrink-0">
            {count} of {steps.length} steps done
          </span>
          <Progress value={(100 * count) / steps.length} aria-hidden="true" className="bg-muted h-1 max-w-40" />
        </div>
      </div>
      <Button asChild>
        <Link href="/structure">{count === 0 ? 'Start' : 'Continue setup'}</Link>
      </Button>
    </section>
  );
}
