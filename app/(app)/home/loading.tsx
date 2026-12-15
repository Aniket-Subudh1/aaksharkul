import { Skeleton } from '@/components/ui/skeleton';

// The shape of a student's and a teacher's Home: the greeting and quick actions, then the hero, the first list and
// the column of two cards, with the chart under the first two.
export default function Loading() {
  return (
    <div className="grid gap-4.5" aria-busy="true" aria-label="Loading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-9 w-64" />
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-36 rounded-full" />
          ))}
        </div>
      </div>
      <div className="grid gap-4.5 lg:grid-cols-2 xl:grid-cols-[minmax(0,0.82fr)_minmax(0,1fr)_minmax(0,1.02fr)]">
        <Skeleton className="h-86 rounded-2xl" />
        <Skeleton className="h-86 rounded-2xl" />
        <div className="grid content-start gap-4.5 lg:col-span-2 lg:grid-cols-2 xl:col-span-1 xl:row-span-2 xl:grid-cols-1">
          <Skeleton className="h-68 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
        <Skeleton className="h-120 rounded-2xl lg:col-span-2" />
      </div>
    </div>
  );
}
