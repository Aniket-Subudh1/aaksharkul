import type { Metadata } from 'next';
import { connection } from 'next/server';
import { z } from 'zod';
import { Field } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { PageIcon } from '@/components/page-icon';
import { PasswordInput } from '@/components/password-input';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requireViewer } from '@/lib/auth/session';
import { getPayoutAccount, listPayouts, PAYOUTS_PAGE, type PayoutRow } from '@/lib/data/earnings';
import { istDateToDate } from '@/lib/domain/time';
import { formatDate, formatDateTime, formatRupees } from '@/lib/format';
import { changePayoutAccount } from './actions';

export const metadata: Metadata = { title: 'Payouts' };

const Search = z.object({ page: z.coerce.number().int().min(1).max(10_000).catch(1) });
const STATUS = { prepared: 'Being sent', paid: 'Paid', failed: 'Not sent' } as const;
const TONE = { prepared: 'secondary', paid: 'success', failed: 'destructive' } as const;

// M21 §7.3 (STO-10, STO-14; J7): where payouts go, read-only with the last four digits alone (UX-01), and every payout
// made. The account changes in one modal, for whoever holds `store.payouts`, with their password.
export default async function PayoutsPage({ searchParams }: PageProps<'/earnings/payouts'>) {
  await connection();
  const { page } = Search.parse(await searchParams);
  const [viewer, account, payouts] = await Promise.all([
    requireViewer('member'),
    getPayoutAccount(),
    listPayouts(page),
  ]);
  const mayChange = viewer.permissions.has('store.payouts');
  const held = account && account.holdUntil > new Date();
  return (
    <div className="grid gap-4">
      <Section
        icon={<PageIcon name="credits" />}
        title="Where payouts go"
        description="The bank account your earnings are sent to. Only its last four digits are ever shown."
        action={
          mayChange ? (
            <Button asChild variant={account ? 'outline' : 'default'} size="sm">
              <NewLink href="?new=bank">{account ? 'Change bank account' : 'Add bank account'}</NewLink>
            </Button>
          ) : undefined
        }
      >
        {account ? (
          <>
            <dl className="grid grid-cols-[9.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-[0.9375rem]">
              <dt className="text-muted-foreground">Account holder</dt>
              <dd className="font-medium">{account.holder}</dd>
              <dt className="text-muted-foreground">Account number</dt>
              <dd className="font-medium tabular-nums">Ending {account.last4}</dd>
              <dt className="text-muted-foreground">IFSC</dt>
              <dd className="font-medium">{account.ifsc}</dd>
              <dt className="text-muted-foreground">PAN</dt>
              <dd className="font-medium">Ending {account.panLast4}</dd>
              <dt className="text-muted-foreground">Changed on</dt>
              <dd className="font-medium">{formatDate(account.changedAt)}</dd>
            </dl>
            {held && (
              <p className="bg-brand-soft text-brand-ink mt-3 rounded-xl px-3.5 py-2.5 text-[0.9375rem]">
                For your safety, payouts to this account start on {formatDateTime(account.holdUntil)}.
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground text-[0.9375rem]">
            No bank account yet. {mayChange ? 'Add one to be paid.' : 'The owner adds it.'} Your earnings wait until
            then.
          </p>
        )}
      </Section>
      <DataTable<PayoutRow>
        cards
        rows={payouts.rows}
        rowKey={(row) => row.id}
        empty="Your payouts will appear here, one for each week in which earnings were due."
        columns={[
          { header: 'Date', cell: (row) => formatDate(istDateToDate(row.batch)) },
          {
            header: 'Amount',
            cell: (row) => <span className="tabular-nums">{formatRupees(row.gross, true)}</span>,
            className: 'text-right',
          },
          {
            header: 'TDS',
            cell: (row) => <span className="tabular-nums">{formatRupees(row.tds, true)}</span>,
            className: 'text-right max-sm:hidden',
          },
          {
            header: 'Sent',
            cell: (row) => <span className="font-semibold tabular-nums">{formatRupees(row.net, true)}</span>,
            className: 'text-right',
          },
          {
            header: 'Bank reference',
            cell: (row) =>
              row.bankRef ? (
                <span className="break-all">
                  {row.bankRef}
                  <span className="text-muted-foreground"> · account ending {row.last4}</span>
                </span>
              ) : (
                <span className="text-muted-foreground">To the account ending {row.last4}</span>
              ),
            className: 'max-sm:hidden',
          },
          {
            header: 'Status',
            cell: (row) => (
              <Badge variant={TONE[row.status]} className="normal-case">
                {STATUS[row.status]}
                {row.paidOn && ` ${formatDate(row.paidOn)}`}
              </Badge>
            ),
            className: 'text-right',
          },
        ]}
        total={payouts.total}
        page={page}
        pageSize={PAYOUTS_PAGE}
        query={{}}
        path="/earnings/payouts"
      />
      {mayChange && (
        <FormDialog
          openParam="bank"
          title={account ? 'Change bank account' : 'Add bank account'}
          description="Payouts to a new account start 72 hours after the change, and we e-mail the owner."
          action={changePayoutAccount}
          submitLabel={account ? 'Change bank account' : 'Add bank account'}
          successMessage="The bank account is saved."
        >
          <Field name="holder" label="Account holder name">
            <Input name="holder" required maxLength={120} autoComplete="off" />
          </Field>
          <Field name="number" label="Account number">
            <Input name="number" required inputMode="numeric" maxLength={18} autoComplete="off" spellCheck={false} />
          </Field>
          <Field name="numberAgain" label="Account number again">
            <Input
              name="numberAgain"
              required
              inputMode="numeric"
              maxLength={18}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="ifsc" label="IFSC" hint="11 characters, like HDFC0001234.">
              <Input
                name="ifsc"
                required
                maxLength={11}
                autoCapitalize="characters"
                spellCheck={false}
                className="uppercase"
              />
            </Field>
            <Field name="pan" label="PAN" hint="10 characters, like ABCDE1234F.">
              <Input
                name="pan"
                required
                maxLength={10}
                autoCapitalize="characters"
                spellCheck={false}
                className="uppercase"
              />
            </Field>
          </div>
          <Field name="password" label="Your password">
            <PasswordInput name="password" required autoComplete="current-password" />
          </Field>
        </FormDialog>
      )}
    </div>
  );
}
