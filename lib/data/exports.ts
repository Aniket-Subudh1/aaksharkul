import 'server-only';
import { cache } from 'react';
import { can, canAtRun, intakeInScope, offeringFacts, offeringRole } from '@/lib/auth/access';
import { requireAnyModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { ExportFile, type ExportFileDoc } from '@/lib/models/export-file';
import { Program } from '@/lib/models/program';
import { EXPORT_LIMITS, EXPORTS, type ExportKind, type ExportParams } from '@/lib/schemas/exports';
import type { ModuleKey } from '@/lib/schemas/modules';
import type { Permission } from '@/lib/schemas/permissions';

// Who takes out what: as on the screen that shows the same. Any of `can` reaches it in its holder's part of the
// university; whoever teaches, assists in or oversees a class takes out what is of that class. `apaar`: it names the
// students' national ids to whoever keeps all of the workspace's people.
const OUTCOMES = { module: 'outcomes', can: ['outcomes.manage', 'reports.view', 'structure.manage'] } as const;
const ATTAINMENT = { module: 'outcomes', can: ['outcomes.manage', 'reports.view'] } as const;
const MARKS = { module: 'evaluation', can: ['evaluation.manage', 'evaluation.view'] } as const;
const RULES: Record<ExportKind, { module: ModuleKey; can: readonly Permission[]; apaar?: true }> = {
  outcomes: OUTCOMES,
  coMap: OUTCOMES,
  attainmentProgramme: ATTAINMENT,
  attainmentCourses: ATTAINMENT,
  attainmentCos: ATTAINMENT,
  internalMarks: { ...MARKS, apaar: true },
  markParts: MARKS,
  attendance: { module: 'structure', can: ['evaluation.view', 'reports.view', 'courses.view'], apaar: true },
  gradeSheets: { ...MARKS, apaar: true },
  examExchange: { module: 'evaluation', can: ['evaluation.manage'] },
};

// Read once a page: a page asks about several files of the same programme.
const placeOf = cache(async (programId: string | null) => Program.findById(programId, { departmentId: 1 }).lean());

// Asked when a file is asked for, and again each time it is downloaded. `apaar`: whether the national ids are in it.
export async function mayExport(
  viewer: Viewer,
  kind: ExportKind,
  params: ExportParams,
): Promise<{ apaar: boolean } | null> {
  const { module, can: permissions, apaar = false } = RULES[kind];
  if (!viewerHas(viewer, module)) return null;
  const { programId, intakeId, offeringId } = params;
  const reaches = async (permission: Permission): Promise<boolean> => {
    if (intakeId) return (await intakeInScope(viewer, permission, intakeId)) !== null;
    if (offeringId) {
      const run = await offeringFacts(offeringId);
      return run !== null && canAtRun(viewer, permission, run);
    }
    const program = await placeOf(programId);
    return program !== null && canAtRun(viewer, permission, { departmentId: program.departmentId });
  };
  await db();
  const role = offeringId ? await offeringRole(viewer, offeringId) : null;
  const theirs = (role !== null && role !== 'learn') || (await Promise.all(permissions.map(reaches))).includes(true);
  return theirs ? { apaar: apaar && can(viewer, 'members.manage', {}) } : null;
}

// Which of a screen's files the viewer may ask for: it offers no other.
export async function offeredExports(
  kinds: readonly ExportKind[],
  of: { [K in keyof ExportParams]?: string },
): Promise<ExportKind[]> {
  const viewer = await requireViewer('member');
  const { programId = null, intakeId = null, termId = null, offeringId = null } = of;
  const params = { programId, intakeId, termId, offeringId };
  const may = await Promise.all(kinds.map((kind) => mayExport(viewer, kind, params)));
  return kinds.filter((_, i) => may[i]);
}

// Whether a file somebody asked for is still theirs to download: their right may have gone since.
export async function mayDownload(viewer: Viewer, file: Pick<ExportFileDoc, 'kind' | 'params' | 'apaar'>) {
  const { programId, intakeId, termId, offeringId } = file.params;
  const text = (id: typeof programId) => (id ? String(id) : null);
  const now = await mayExport(viewer, file.kind, {
    programId: text(programId),
    intakeId: text(intakeId),
    termId: text(termId),
    offeringId: text(offeringId),
  });
  return now !== null && (now.apaar || !file.apaar);
}

export type MyExport = {
  id: string;
  name: string;
  requestedAt: Date;
  state: { is: 'making' } | { is: 'ready'; href: string; rows: number } | { is: 'failed'; why: string };
};

// A file still in the making after ten minutes counts as failed, so that it can be asked for again.
const STUCK_MS = 10 * 60_000;

// The viewer's own latest files, newest first; those of one kind for one batch and term where that is asked.
export async function listMyExports(
  only: { kind?: ExportKind; intakeId?: string; termId?: string } = {},
): Promise<MyExport[]> {
  const viewer = await requireViewer('member');
  await requireAnyModule(['structure', 'evaluation', 'outcomes']);
  await db();
  const stuck = Date.now() - STUCK_MS;
  const files = await ExportFile.find({
    requestedBy: viewer.id,
    ...(only.kind && { kind: only.kind }),
    ...(only.intakeId && { 'params.intakeId': only.intakeId }),
    ...(only.termId && { 'params.termId': only.termId }),
  })
    .sort({ requestedAt: -1 })
    .limit(EXPORT_LIMITS.recent)
    .lean();
  return files.map(({ _id, kind, fileName, requestedAt, status, key, rows, failure }) => ({
    id: String(_id),
    name: fileName ?? EXPORTS[kind].name,
    requestedAt,
    state:
      status === 'ready' && key
        ? { is: 'ready', href: `/api/files/${key}`, rows: rows ?? 0 }
        : status === 'making' && requestedAt.getTime() > stuck
          ? { is: 'making' }
          : { is: 'failed', why: failure ?? 'The file could not be made. Make it again.' },
  }));
}
