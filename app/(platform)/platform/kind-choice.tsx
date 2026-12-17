import { WorkspaceTile } from '@/components/school-art';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { WorkspaceKind } from '@/lib/schemas/modules';

const KINDS: { kind: WorkspaceKind; name: string; line: string; starts: string }[] = [
  {
    kind: 'individual',
    name: 'Individual',
    line: 'One teacher, or a few',
    starts: 'Courses, quizzes, live classes, tests, selling',
  },
  {
    kind: 'institute',
    name: 'Institute',
    line: 'A coaching or training institute',
    starts: 'Everything above, and batches',
  },
  {
    kind: 'university',
    name: 'University',
    line: 'A university or college',
    starts: 'Departments, programmes and terms; adds its students itself',
  },
];

// J8: a workspace's kind as three cards with its building, what it is for and what it starts with.
export function KindChoice({ value }: { value: WorkspaceKind }) {
  return (
    <fieldset className="grid gap-2.5">
      <legend className="mb-2.5 text-sm font-medium">Kind</legend>
      <RadioGroup name="kind" defaultValue={value} className="grid gap-2.5">
        {KINDS.map((k) => (
          <label
            key={k.kind}
            className="has-[[data-state=checked]]:border-chart-1 has-[[data-state=checked]]:bg-brand-soft/60 flex cursor-pointer items-center gap-3.5 rounded-2xl border-[1.5px] px-3.5 py-3"
          >
            <WorkspaceTile kind={k.kind} className="size-13 rounded-2xl" />
            <span className="grid flex-1 gap-0.5">
              <b className="text-[0.9375rem] font-semibold">{k.name}</b>
              <span className="text-[0.8125rem]">{k.line}</span>
              <span className="text-muted-foreground text-xs">{k.starts}</span>
            </span>
            <RadioGroupItem value={k.kind} aria-label={k.name} />
          </label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}
