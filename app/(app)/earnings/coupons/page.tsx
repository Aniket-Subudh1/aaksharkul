import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { z } from 'zod';
import { ActionForm, Field } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { requireViewer } from '@/lib/auth/session';
import { COUPONS_PAGE, listCouponPages, listCoupons, type CouponRow } from '@/lib/data/coupons';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { formatDate } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import { createCoupon, endCoupon, restartCoupon } from './actions';

export const metadata: Metadata = { title: 'Coupons' };

const Search = z.object({
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  coupon: objectId.optional().catch(undefined),
});
const STATE = { running: 'Running', ended: 'Ended', expired: 'Past its last day', used_up: 'Used up' } as const;
const TONE = { running: 'success', ended: 'secondary', expired: 'secondary', used_up: 'secondary' } as const;
const used = (coupon: CouponRow) =>
  coupon.maxUses === null ? String(coupon.uses) : `${coupon.uses} of ${coupon.maxUses}`;

// M21 §7.3 (STO-07): the workspace's coupons. A row opens its coupon in a side panel, where it is ended or started
// again; a new one is made in a modal (UX-04, UX-12).
export default async function CouponsPage({ searchParams }: PageProps<'/earnings/coupons'>) {
  await connection();
  const { page, coupon: open } = Search.parse(await searchParams);
  const [viewer, coupons, pages, fees] = await Promise.all([
    requireViewer('member'),
    listCoupons(page),
    listCouponPages(),
    getPlatformSetting('fees'),
  ]);
  // AC-M21-24: where there are only tests, nothing speaks of courses.
  const thing = viewer.workspace?.modules.includes('courses') ? 'Course' : 'Test';
  const shown = coupons.rows.find((row) => row.id === open);
  const here = (id?: string) => {
    const params = new URLSearchParams({ ...(page > 1 && { page: String(page) }), ...(id && { coupon: id }) });
    return params.size ? `/earnings/coupons?${params}` : '/earnings/coupons';
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-[0.9375rem]">
          Create a coupon to give a discount. Sales with your coupon cost you {fees.ownPct} %.
        </p>
        <Button asChild>
          <NewLink href="?new=coupon">New coupon</NewLink>
        </Button>
      </div>
      <DataTable<CouponRow>
        cards
        rows={coupons.rows}
        rowKey={(row) => row.id}
        current={open}
        empty="No coupons yet. A coupon takes a percentage off for whoever types its code at the checkout."
        columns={[
          {
            header: 'Code',
            cell: (row) => (
              <Link href={here(row.id)} scroll={false} className="font-semibold tracking-wide">
                {row.code}
              </Link>
            ),
          },
          { header: 'Discount', cell: (row) => `${row.percent} %` },
          { header: thing, cell: (row) => row.listing?.title ?? 'Everything on sale', className: 'max-sm:hidden' },
          { header: 'Used', cell: (row) => <span className="tabular-nums">{used(row)}</span> },
          {
            header: 'Ends',
            cell: (row) => (row.endsAt ? formatDate(row.endsAt) : 'No last day'),
            className: 'max-sm:hidden',
          },
          {
            header: 'Status',
            cell: (row) => (
              <Badge variant={TONE[row.state]} className="normal-case">
                {STATE[row.state]}
              </Badge>
            ),
            className: 'text-right',
          },
        ]}
        total={coupons.total}
        page={page}
        pageSize={COUPONS_PAGE}
        query={{}}
        path="/earnings/coupons"
      />
      {shown && (
        <SidePanel title={shown.code} description={`${shown.percent} % off`} closeHref={here()}>
          <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[0.9375rem]">
            <dt className="text-muted-foreground">For</dt>
            <dd className="font-medium">{shown.listing?.title ?? 'Everything on sale'}</dd>
            <dt className="text-muted-foreground">Used</dt>
            <dd className="font-medium tabular-nums">{used(shown)}</dd>
            <dt className="text-muted-foreground">Ends</dt>
            <dd className="font-medium">{shown.endsAt ? formatDate(shown.endsAt) : 'No last day'}</dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <Badge variant={TONE[shown.state]} className="normal-case">
                {STATE[shown.state]}
              </Badge>
            </dd>
          </dl>
          {shown.state === 'running' ? (
            <ActionForm
              action={endCoupon}
              submitLabel="End coupon"
              submitVariant="outline"
              undo={{
                message: `${shown.code} gives no discount any more.`,
                action: restartCoupon,
                fields: { couponId: shown.id },
              }}
            >
              <input type="hidden" name="couponId" value={shown.id} />
            </ActionForm>
          ) : shown.state === 'ended' ? (
            <ActionForm action={restartCoupon} submitLabel="Start coupon again" submitVariant="outline">
              <input type="hidden" name="couponId" value={shown.id} />
            </ActionForm>
          ) : null}
        </SidePanel>
      )}
      <FormDialog
        openParam="coupon"
        title="New coupon"
        description="Whoever types its code at the checkout pays less."
        action={createCoupon}
        submitLabel="Create coupon"
        successMessage="The coupon is ready to share."
      >
        <Field name="code" label="Code" hint="Letters and numbers, like LAUNCH20.">
          <Input
            name="code"
            required
            maxLength={24}
            autoCapitalize="characters"
            spellCheck={false}
            className="uppercase"
          />
        </Field>
        <Field name="percent" label="Discount (%)">
          <span className="border-input bg-card focus-within:border-ring focus-within:ring-ring/50 flex max-w-32 items-center rounded-md border pr-3 focus-within:ring-3">
            <Input
              name="percent"
              required
              inputMode="numeric"
              maxLength={3}
              autoComplete="off"
              className="border-0 shadow-none focus-visible:ring-0"
            />
            <span aria-hidden="true" className="text-muted-foreground">
              %
            </span>
          </span>
        </Field>
        <Field name="listingId" label={thing}>
          <NativeSelect name="listingId" defaultValue="">
            <NativeSelectOption value="">Everything on sale</NativeSelectOption>
            {pages.map((page) => (
              <NativeSelectOption key={page.id} value={page.id}>
                {page.title}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field name="maxUses" label="Uses allowed">
          <Input name="maxUses" inputMode="numeric" maxLength={6} autoComplete="off" className="max-w-32" />
        </Field>
        <Field name="endsOn" label="Ends on">
          <Input name="endsOn" type="date" className="max-w-48" />
        </Field>
      </FormDialog>
    </div>
  );
}
