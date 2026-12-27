import 'server-only';
import { db } from '@/lib/db';
import { Order } from '@/lib/models/order';
import { acrossWorkspaces } from '@/lib/tenancy';

// M21 (STO-09, STO-11): a learner's own orders, in every workspace. Whatever is read here is filtered by the account
// that paid, or that learns from it, so an order number of someone else's finds nothing; what is then written is
// written inside the order's own workspace.

const DAY_MS = 86_400_000;

// The order of this number that this account paid for.
export async function findMyOrder(buyerId: string, ref: string): Promise<{ id: string; workspaceId: string } | null> {
  await db();
  const order = await acrossWorkspaces(() => Order.findOne({ ref, buyerId }, { workspaceId: 1 }).lean());
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}

// How many refunds this account asked for and got in the last 90 days, anywhere.
export async function refundsLately(buyerId: string, now: Date): Promise<number> {
  await db();
  return acrossWorkspaces(() =>
    Order.countDocuments({
      buyerId,
      status: { $in: ['refunding', 'refunded'] },
      'refund.by': 'buyer',
      'refund.requestedAt': { $gt: new Date(now.getTime() - 90 * DAY_MS) },
    }),
  );
}

// The order of this number by which this account learns: its own purchase, or one made for it (STO-22). A review is
// the learner's, as the course is.
export async function findOrderLearntBy(
  learnerId: string,
  ref: string,
): Promise<{ id: string; workspaceId: string } | null> {
  await db();
  const order = await acrossWorkspaces(() => Order.findOne({ ref, learnerId }, { workspaceId: 1 }).lean());
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}
