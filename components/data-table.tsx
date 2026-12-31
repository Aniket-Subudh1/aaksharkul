import type { ReactNode } from 'react';
import { CaretLeftIcon, CaretRightIcon, TrayIcon } from '@phosphor-icons/react/ssr';
import { IntentLink } from '@/components/intent-link';
import { buttonVariants } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Pagination, PaginationContent, PaginationItem } from '@/components/ui/pagination';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/cn';
import { LAST_PAGE } from '@/lib/schemas/common';

// `cards`: under 640 px each row is a card, a grid of two columns that its cells place themselves in by `className`.
type Column<T> = {
  // Where two may have the same heading.
  key?: string;
  header: string;
  // A second line under it: "out of 20".
  note?: string;
  cell: (row: T) => ReactNode;
  className?: string;
};

// `param` names the page parameter when a page has two paged lists (M03c T4: Meetings' upcoming list is `up`).
type Paging = {
  total: number;
  page: number;
  pageSize: number;
  query: Record<string, string>;
  path: string;
  param?: string;
};

// Filters and sorting are GET parameters: the links keep `query` and only change `page`. A short list with a
// fixed cap (a team's members, at most 10) leaves the paging out and has no page links.
export function DataTable<T>(
  props: {
    columns: Column<T>[];
    rows: T[];
    rowKey: (row: T) => string;
    empty: string;
    // Inside a PageHeader card, which already draws the card.
    bare?: boolean;
    cards?: boolean;
    // The row whose details are open in the side panel.
    current?: string;
  } & (Paging | { [K in keyof Paging]?: undefined }),
) {
  const { columns, rows, rowKey, empty, bare = false, cards = false, current } = props;
  if (rows.length === 0) return bare ? <EmptyMessage text={empty} /> : <EmptyState text={empty} />;
  return (
    <div className={cn('grid gap-3', !bare && 'surface p-3 sm:p-4')}>
      {/* Small muted headings in sentence case over a hairline, rows divided by hairlines. */}
      <Table className="border-separate border-spacing-0 text-[0.8125rem] [&_td]:px-3 [&_td]:py-2.5 [&_td]:whitespace-normal [&_th]:px-3">
        <TableHeader className={cn('[&_tr]:border-0', cards && 'max-sm:sr-only')}>
          <TableRow className="hover:bg-transparent">
            {columns.map((c) => (
              <TableHead
                key={c.key ?? c.header}
                className={cn('text-muted-foreground h-8 border-b text-[0.8125rem] font-medium', c.className)}
              >
                {c.header}
                {c.note && <span className="block pb-1 text-xs font-normal">{c.note}</span>}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody className={cn(cards && 'max-sm:grid')}>
          {rows.map((row) => (
            <TableRow
              key={rowKey(row)}
              data-state={rowKey(row) === current ? 'selected' : undefined}
              className={cn(
                '[&:hover>td]:bg-muted/50 [&>td]:border-border/70 border-0 hover:bg-transparent [&:not(:last-child)>td]:border-b',
                cards &&
                  'max-sm:[&:not(:last-child)]:border-border/70 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1.5 max-sm:py-3 max-sm:[&:hover>td]:bg-transparent max-sm:[&:not(:last-child)]:border-b max-sm:[&>td]:border-0! max-sm:[&>td]:px-1 max-sm:[&>td]:py-0',
              )}
            >
              {columns.map((c) => (
                <TableCell key={c.key ?? c.header} className={c.className}>
                  {c.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {props.total !== undefined && (
        <PageNav
          shown={rows.length}
          total={props.total}
          page={props.page}
          pageSize={props.pageSize}
          query={props.query}
          path={props.path}
          param={props.param}
          className="border-t px-1 pt-3"
        />
      )}
    </div>
  );
}

// The empty sentence inside a card that already has its header.
function EmptyMessage({ text }: { text: string }) {
  return (
    <p className="text-muted-foreground flex items-center justify-center gap-2 rounded-md border border-dashed px-4 py-10 text-center text-sm">
      <TrayIcon weight="duotone" className="size-5 shrink-0" />
      {text}
    </p>
  );
}

export function EmptyState({ text, icon }: { text: string; icon?: ReactNode }) {
  return (
    <Empty className="surface border-0">
      <EmptyHeader>
        <EmptyMedia className="icon-chip size-14 [&_svg]:size-7">{icon ?? <TrayIcon weight="duotone" />}</EmptyMedia>
        <EmptyTitle>Nothing here yet</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

// The range, then Previous, the page numbers around the current one (the first and last always) and Next. `param`
// names the page in the URL when a page has two lists (the Live tab's upcoming classes use `up`).
export function PageNav({
  shown,
  total,
  page,
  pageSize,
  query,
  path,
  param = 'page',
  className,
}: {
  shown: number;
  total: number;
  page: number;
  pageSize: number;
  query: Record<string, string>;
  path: string;
  param?: string;
  className?: string;
}) {
  const pages = Math.min(LAST_PAGE, Math.max(1, Math.ceil(total / pageSize)));
  const href = (target: number) => {
    const params = new URLSearchParams(query);
    params.set(param, String(target));
    return `${path}?${params}`;
  };
  const first = (page - 1) * pageSize + 1;
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3', className)}>
      <p className="text-muted-foreground text-sm">
        Showing{' '}
        <span className="text-foreground font-medium tabular-nums">
          {total === 0 ? 0 : first}–{first + shown - 1}
        </span>{' '}
        of <span className="text-foreground font-medium tabular-nums">{total}</span>
      </p>
      <Pagination className="mx-0 w-auto">
        <PaginationContent className="gap-1.5">
          <PaginationItem>
            <PageLink href={page > 1 ? href(page - 1) : null} label="Previous page">
              <CaretLeftIcon />
            </PageLink>
          </PaginationItem>
          {numbers.map((n, i) => (
            <PaginationItem key={n} className="flex items-center gap-1.5">
              {i > 0 && n - numbers[i - 1] > 1 && <span className="text-muted-foreground px-0.5">…</span>}
              {n === page ? (
                <span
                  aria-current="page"
                  className="bg-foreground text-background grid size-7 place-items-center rounded-md text-xs font-medium tabular-nums"
                >
                  {n}
                </span>
              ) : (
                <PageLink href={href(n)} label={`Page ${n}`}>
                  {n}
                </PageLink>
              )}
            </PaginationItem>
          ))}
          <PaginationItem>
            <PageLink href={page < pages ? href(page + 1) : null} label="Next page">
              <CaretRightIcon />
            </PageLink>
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}

function PageLink({ href, label, children }: { href: string | null; label: string; children: ReactNode }) {
  const className = cn(
    buttonVariants({ variant: 'outline', size: 'icon-sm' }),
    'rounded-md text-xs font-medium tabular-nums',
  );
  return href ? (
    <IntentLink href={href} aria-label={label} className={className}>
      {children}
    </IntentLink>
  ) : (
    <span aria-disabled="true" aria-label={label} className={cn(className, 'pointer-events-none opacity-40')}>
      {children}
    </span>
  );
}
