import 'server-only';
import { requirePlatform } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { Order } from '@/lib/models/order';
import { acrossWorkspaces } from '@/lib/tenancy';

// M21: what the superadmin's console reads of selling, across workspaces. Every function starts with
// `requirePlatform`.

// The order of this number, in whatever workspace it is.
export async function findAnyOrder(ref: string): Promise<{ id: string; workspaceId: string } | null> {
  await requirePlatform();
  await db();
  const order = await acrossWorkspaces(() => Order.findOne({ ref }, { workspaceId: 1 }).lean());
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}
