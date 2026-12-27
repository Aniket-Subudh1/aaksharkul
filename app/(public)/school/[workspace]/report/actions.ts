'use server';

import { randomBytes } from 'node:crypto';
import { publicAction } from '@/lib/action';
import { requestHost } from '@/lib/auth/host';
import { db } from '@/lib/db';
import { reportReceivedEmail } from '@/lib/domain/email-templates';
import { resolveBy } from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { Complaint } from '@/lib/models/complaint';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { clientIp, tally } from '@/lib/rate-limit';
import { ReportPage } from '@/lib/schemas/store';

const HOUR_MS = 3_600_000;
// The kinds the law counts in hours, not days: the superadmin is e-mailed the moment one comes.
const URGENT_MS = 72 * HOUR_MS;
const KIND = {
  copied: 'copied without asking',
  private: 'a private picture',
  pretends: 'pretends to be someone else',
  unlawful: 'against the law',
  other: 'something else',
} as const;

// M21 (STO-21; J13): anyone reports a page of a workspace's address, signed in or not. It is kept with a number and
// the time the law gives its kind, and stands among the superadmin's complaints by that time. The workspace is the
// one whose address the report was sent from, never one the form names.
export const reportPage = publicAction(ReportPage, async ({ kind, text, email, whose, page }) => {
  const at = await requestHost();
  if (at?.kind.at !== 'address') throw new AppError('NOT_FOUND', 'Open this from the page you want to report.');
  const tooMany = new AppError('RATE_LIMITED', 'Too many reports from this connection. Try again tomorrow.');
  if ((await tally('complaint-ip', await clientIp(), HOUR_MS)) > 5) throw tooMany;
  if ((await tally('complaint-email', email, 24 * HOUR_MS)) > 3) throw tooMany;

  await db();
  const workspace = await Workspace.findOne({ slug: at.kind.slug }, { name: 1 }).lean();
  if (!workspace) throw new AppError('NOT_FOUND', 'Open this from the page you want to report.');
  const receivedAt = new Date();
  const report = await Complaint.create({
    number: `RPT-${codeFromBytes(randomBytes(10))}`,
    kind,
    email,
    text,
    page,
    ...(kind === 'private' && { whose }),
    receivedAt,
    resolveBy: resolveBy(kind, receivedAt),
    workspaceId: workspace._id,
  });
  if (report.resolveBy.getTime() - receivedAt.getTime() <= URGENT_MS) {
    const superadmins = await User.find({ platformRoles: 'superadmin', status: 'active' }, { name: 1, email: 1 })
      .limit(20)
      .lean();
    await mailQueue().addBulk(
      superadmins.flatMap((person) =>
        person.email
          ? [
              {
                name: 'send' as const,
                data: reportReceivedEmail({
                  to: person.email,
                  name: person.name,
                  number: report.number,
                  kind: KIND[kind],
                  page,
                  school: workspace.name,
                  by: formatDateTime(report.resolveBy),
                  text,
                  link: new URL(`/platform/complaints?complaint=${report.number}`, env().APP_URL).href,
                }),
                opts: { jobId: `mail-report-${report.id}-${String(person._id)}` },
              },
            ]
          : [],
      ),
    );
  }
  return { number: report.number, resolveBy: report.resolveBy };
});
