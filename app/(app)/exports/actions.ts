'use server';

import { refresh } from 'next/cache';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { mayExport } from '@/lib/data/exports';
import { AppError } from '@/lib/errors';
import { ExportFile } from '@/lib/models/export-file';
import { queueExport } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { RequestExport } from '@/lib/schemas/exports';

// UNI-07: ask for a file; the worker makes it and tells whoever asked.
export const requestExport = action(
  { input: RequestExport, can: 'member' },
  async ({ kind, format, params }, viewer) => {
    const allowed = await mayExport(viewer, kind, params);
    if (!allowed) throw new AppError('FORBIDDEN', 'You cannot take this out.');
    await limit('export', viewer.id, 20, 60 * 60_000);
    const { _id } = await ExportFile.create({
      kind,
      format,
      params,
      apaar: allowed.apaar,
      requestedBy: viewer.id,
      requestedAt: new Date(),
    });
    const exportId = String(_id);
    const of = Object.fromEntries(Object.entries(params).filter(([, id]) => id !== null));
    await writeAudit({
      actorId: viewer.id,
      action: 'export.requested',
      entity: 'export',
      entityId: exportId,
      after: { kind, format, ...of, ...(allowed.apaar && { apaar: true }) },
    });
    await queueExport(exportId);
    refresh();
    return { exportId };
  },
);
