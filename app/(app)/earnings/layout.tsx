import { connection } from 'next/server';
import { PageHeader } from '@/components/page-header';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { TabNav } from '@/components/tab-nav';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { readPlatformSetting } from '@/lib/data/platform-rules';

const mark = (name: PageIconName) => <PageIcon name={name} className="size-4" />;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// M21 §7.3 (STO-14; the look approved on 27 Dec 2026): Earnings is one place with three parts, each for whoever holds
// its permission: sales and payouts for `store.sales`, coupons for `store.manage`. Each page checks again.
export default function EarningsLayout({ children }: LayoutProps<'/earnings'>) {
  return (
    <>
      <Head />
      {children}
    </>
  );
}

async function Head() {
  await connection();
  await requireViewer('member');
  await requireModule('store');
  const viewer = await requireViewer('member');
  const rules = await readPlatformSetting('rules');
  const sees = viewer.permissions.has('store.sales');
  return (
    <PageHeader
      title="Earnings"
      icon={<PageIcon name="baskets" />}
      description={`Payouts are sent every ${DAYS[rules.payoutDay]} for earnings past the ${rules.refundDays}-day refund window.`}
    >
      <TabNav
        inCard
        tabs={[
          ...(sees
            ? [
                { href: '/earnings', label: 'Sales', icon: mark('chart') },
                { href: '/earnings/payouts', label: 'Payouts', icon: mark('credits') },
              ]
            : []),
          ...(viewer.permissions.has('store.manage')
            ? [{ href: '/earnings/coupons', label: 'Coupons', icon: mark('badge') }]
            : []),
        ]}
      />
    </PageHeader>
  );
}
