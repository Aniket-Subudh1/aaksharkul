import { BrandMark } from '@/components/brand-mark';
import { WorkspaceTile } from '@/components/school-art';
import { cn } from '@/lib/cn';
import { BRAND } from '@/lib/schemas/common';
import type { WorkspaceKind } from '@/lib/schemas/modules';

// M19 T7b (§7.11): whose page this is, at the top of the menu and of the sign-in screens: our mark and name on the main
// site, the workspace's building and name at its address. The caller lays the two out.
export function Lockup({
  school,
  markClassName,
  nameClassName,
}: {
  school: { name: string; kind: WorkspaceKind } | null;
  markClassName?: string;
  nameClassName?: string;
}) {
  if (school) {
    return (
      <>
        <WorkspaceTile kind={school.kind} className={markClassName} />
        <span className={cn('leading-tight font-semibold tracking-[-0.01em]', nameClassName)}>{school.name}</span>
      </>
    );
  }
  return (
    <>
      <BrandMark priority className={markClassName} />
      <span className={cn('font-wordmark pt-1 leading-none font-semibold tracking-[-0.01em]', nameClassName)}>
        {BRAND.product}
      </span>
    </>
  );
}

// M19 T7b: the foot of every page at a workspace's address.
export function PoweredBy({ className }: { className?: string }) {
  return (
    <span className={cn('text-muted-foreground inline-flex items-center gap-1.5 text-xs', className)}>
      <BrandMark className="size-4" />
      Powered by {BRAND.product}
    </span>
  );
}
