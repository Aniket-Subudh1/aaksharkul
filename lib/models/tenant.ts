import { Schema, Types, type MongooseDefaultQueryMiddleware } from 'mongoose';
import { currentScope, NoWorkspace } from '@/lib/tenancy';

// M19 (WSP-07, 02 §7.5): every tenant-owned collection carries `workspaceId`, and this plugin keeps every read and
// write inside the workspace in scope. Code queries as if there were one workspace. With no workspace in scope it
// throws; inside `acrossWorkspaces` it adds nothing.

// The query operations of Mongoose 9.11 (lib/constants.js `queryOperations`), but estimatedDocumentCount, which
// takes no filter and is refused below. findById and exists go through findOne.
const FILTERED: MongooseDefaultQueryMiddleware[] = [
  'countDocuments',
  'distinct',
  'find',
  'findOne',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
  'deleteMany',
  'deleteOne',
  'findOneAndDelete',
];

// Unique indexes that stay unique on the whole platform: random tokens and codes looked up before the workspace is
// known, and names a vendor keeps globally (02 §7.4).
export const GLOBAL_UNIQUE: Readonly<Record<string, readonly string[]>> = {
  Enrollment: ['certificate.code'],
  LiveSession: ['roomName'],
  Offering: ['joinToken'],
  Order: ['ref', 'gateway.orderId'],
  // M25: a connected domain is one workspace's alone.
  SiteDomain: ['host'],
  Submission: ['certificateCode'],
  TestLink: ['token'],
};

async function workspace(): Promise<Types.ObjectId | null> {
  const scope = await currentScope();
  return scope === 'across' ? null : new Types.ObjectId(scope.workspaceId);
}

const otherWorkspace = () => new Error('A record of another workspace cannot be written here.');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Stamps a new record with the workspace in scope; refuses one that names another workspace.
function stamp(doc: Record<string, unknown>, id: Types.ObjectId | null): void {
  if (!id) {
    if (!doc.workspaceId) throw new NoWorkspace(new Error('A record written across workspaces must name its own.'));
    return;
  }
  if (doc.workspaceId === undefined || doc.workspaceId === null) doc.workspaceId = id;
  else if (String(doc.workspaceId) !== String(id)) throw otherWorkspace();
}

// The field every tenant-owned schema declares first, so its type knows the workspace.
export const workspaceKey = { type: Schema.Types.ObjectId, required: true, immutable: true } as const;

// M19b: the smallest id. A partial index filtered by `$gt: NO_ID` holds every document whose field is an id, and the
// planner can use it for `{ field: id }`, which it cannot with `$type: 'objectId'`.
export const NO_ID = new Types.ObjectId('000000000000000000000000');

export function tenantScoped(schema: Schema): void {
  if (!schema.path('workspaceId')) throw new Error('A tenant-owned schema declares workspaceId: workspaceKey.');

  schema.pre(FILTERED, async function () {
    const id = await workspace();
    if (id) this.where({ workspaceId: id });
  });
  // A replacement is written whole: it must carry the workspace too.
  schema.pre(['replaceOne', 'findOneAndReplace'], async function () {
    const id = await workspace();
    const replacement = this.getUpdate();
    if (id && isRecord(replacement)) stamp(replacement, id);
  });

  schema.pre('estimatedDocumentCount', async function () {
    if ((await workspace()) !== null) {
      throw new Error('estimatedDocumentCount counts every workspace: use countDocuments.');
    }
  });

  schema.pre('aggregate', async function () {
    const id = await workspace();
    if (!id) return;
    const stages = this.pipeline();
    const [first] = stages;
    // MongoDB takes a search by words in the first stage alone, so there the workspace goes into it.
    const words = first && '$match' in first && '$text' in first.$match ? first.$match : null;
    if (words) stages[0] = { $match: { ...words, workspaceId: id } };
    else stages.unshift({ $match: { workspaceId: id } });
  });

  schema.pre('insertMany', async function (docs: unknown) {
    const id = await workspace();
    for (const doc of Array.isArray(docs) ? docs : [docs]) if (isRecord(doc)) stamp(doc, id);
  });

  schema.pre('bulkWrite', async function (ops) {
    const id = await workspace();
    if (!id) return;
    for (const op of ops) {
      if ('insertOne' in op) stamp(op.insertOne.document, id);
      else if ('updateOne' in op) op.updateOne.filter = { ...op.updateOne.filter, workspaceId: id };
      else if ('updateMany' in op) op.updateMany.filter = { ...op.updateMany.filter, workspaceId: id };
      else if ('deleteOne' in op) op.deleteOne.filter = { ...op.deleteOne.filter, workspaceId: id };
      else if ('deleteMany' in op) op.deleteMany.filter = { ...op.deleteMany.filter, workspaceId: id };
      else if ('replaceOne' in op) {
        op.replaceOne.filter = { ...op.replaceOne.filter, workspaceId: id };
        stamp(op.replaceOne.replacement, id);
      }
    }
  });

  // A new document gets the workspace in scope; a loaded one may be saved or deleted only in its own workspace.
  schema.pre('validate', async function () {
    const id = await workspace();
    if (this.isNew) {
      if (!id && !this.get('workspaceId')) throw new NoWorkspace();
      if (id && !this.get('workspaceId')) this.set('workspaceId', id);
    }
    if (id && String(this.get('workspaceId')) !== String(id)) throw otherWorkspace();
  });
  schema.pre('deleteOne', { document: true, query: false }, async function () {
    const id = await workspace();
    if (id && String(this.get('workspaceId')) !== String(id)) throw otherWorkspace();
  });
}
