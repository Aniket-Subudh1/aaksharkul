import mongoose from 'mongoose';
import { fulfilOrder, settleFromGateway } from '@/lib/data/orders';
import { ORDER_MOVES } from '@/lib/domain/store';
import { log } from '@/lib/log';
import { Order } from '@/lib/models/order';
import { computeQueue } from '@/lib/queue';
import type { StoreFulfilJob } from '@/lib/schemas/jobs';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M21 (STO-05, J5): the jobs of an order. A payment is confirmed by the buyer's return, by the gateway's webhook, or,
// when neither arrived, by the sweep here.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const SWEEP_MS = 15 * MINUTE;
// An order that waits is asked of the gateway five times, each in the one run that finds it at that age, and once
// more before it is given up: someone who left the checkout costs six calls in three days, not one every run.
const ASK_AT = [15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR, 48 * HOUR];
const GIVE_UP_MS = 72 * HOUR;
const UNGIVEN_MS = 2 * MINUTE;
// In one run, of one workspace.
const MOST = 200;

// The id of whatever was made at this moment: an order's age is read from its id, which its index is on.
const madeAt = (ms: number) => mongoose.Types.ObjectId.createFromTime(Math.floor(ms / 1000));

export async function storeFulfil({ orderId }: StoreFulfilJob, now: Date): Promise<void> {
  log.info('order given', { orderId, result: await fulfilOrder(orderId, now) });
}

// One workspace's orders that a confirmation never reached. Each order is on its own: a gateway that does not
// answer for one leaves the others to be settled, and fails the run so it is tried again.
export async function storeSweep(now: Date): Promise<void> {
  const at = now.getTime();
  const waiting = await Order.find(
    {
      status: 'created',
      'gateway.orderId': { $gt: '' },
      $or: ASK_AT.map((age) => ({ _id: { $gt: madeAt(at - age - SWEEP_MS), $lte: madeAt(at - age) } })),
    },
    { gateway: 1 },
  )
    .limit(MOST)
    .lean();
  const old = await Order.find({ status: 'created', _id: { $lte: madeAt(at - GIVE_UP_MS) } }, { gateway: 1 })
    .limit(MOST)
    .lean();
  const ungiven = await Order.find(
    { status: 'paid', problem: { $exists: false }, paidAt: { $lte: new Date(at - UNGIVEN_MS) } },
    { _id: 1 },
  )
    .limit(MOST)
    .lean();

  const failures: unknown[] = [];
  const each = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
    }
  };
  let paid = 0;
  let givenUp = 0;
  for (const order of waiting) {
    const gatewayOrderId = order.gateway?.orderId ?? '';
    await each(async () => {
      if (await settleFromGateway({ id: String(order._id), gatewayOrderId }, now)) paid += 1;
    });
  }
  for (const order of old) {
    const gatewayOrderId = order.gateway?.orderId;
    await each(async () => {
      if (gatewayOrderId && (await settleFromGateway({ id: String(order._id), gatewayOrderId }, now))) {
        paid += 1;
        return;
      }
      const expired = await Order.updateOne(
        { _id: order._id, status: { $in: ORDER_MOVES.expired.from } },
        { $set: { status: ORDER_MOVES.expired.to, failedAt: now } },
      );
      givenUp += expired.modifiedCount;
    });
  }
  let given = 0;
  for (const order of ungiven) {
    await each(async () => {
      if ((await fulfilOrder(String(order._id), now)) === 'fulfilled') given += 1;
    });
  }
  if (paid + givenUp + given + failures.length > 0) {
    log.info('store sweep', { asked: waiting.length + old.length, paid, givenUp, given, failed: failures.length });
  }
  if (failures.length > 0) throw failures[0];
}

// The scheduler's run, in no workspace: one sweep for each workspace that has an order waiting or paid and not
// given, and for no other. Read across workspaces, it names their ids alone.
export async function storeSweepAll(now: Date): Promise<void> {
  const workspaces = await acrossWorkspaces(() =>
    Order.distinct('workspaceId', {
      $or: [{ status: 'created' }, { status: 'paid', problem: { $exists: false } }],
    }),
  );
  const slot = Math.floor(now.getTime() / SWEEP_MS);
  for (const id of workspaces) {
    const workspaceId = String(id);
    await withWorkspace(workspaceId, () =>
      computeQueue().add('storeSweep', {}, { jobId: `storeSweep-${workspaceId}-${slot}` }),
    );
  }
}
