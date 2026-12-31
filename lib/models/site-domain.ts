import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { DOMAIN_OWED, DOMAIN_STATUSES, SITE_LIMITS } from '@/lib/schemas/sites';

// M25 (SIT-02): a workspace's own domain. The workspace's own record, but a connected domain is one workspace's alone on
// the whole platform, and a request's host is looked up before any workspace is in scope: `lib/auth/host.ts` asks by the
// host across workspaces (02 §7.4).
const siteDomainSchema = new Schema(
  {
    workspaceId: workspaceKey,
    // Lower case, in ASCII (another script as `xn--…`).
    host: { type: String, required: true, maxlength: SITE_LIMITS.host },
    // The record this domain must have points to `<token>.connect.<site domain>`: it proves the domain is the
    // workspace's and says which workspace it is for. Public once the record is there, so kept as it is.
    token: { type: String, required: true, match: /^[0-9a-f]{16}$/ },
    status: { type: String, enum: DOMAIN_STATUSES, required: true, default: 'waiting' },
    // What is wrong, in a sentence for the Owner.
    reason: { type: String, maxlength: SITE_LIMITS.reason },
    // Nights running that a connected domain failed its check.
    failures: { type: Number, required: true, default: 0, min: 0, max: SITE_LIMITS.nights },
    checkedAt: { type: Date },
    // The moment of the one look it waits for, of the chain that looks for its record and its certificate: a look
    // queued for another moment was overtaken (Check now, or the look after it) and does nothing.
    lookAt: { type: Date },
    // The night (a day in India) last counted in `failures`, so that a night's job run twice counts it once.
    nightOn: { type: String, maxlength: 10 },
    // What the change of state last made still owes: written with the change, taken away once it is done, so that a
    // job that stopped between the two leaves it to the next.
    owed: { type: String, enum: DOMAIN_OWED },
    // Since when it waits for its record (the day it was added, or the night it was disconnected), since when that
    // record is seen right, and when it first served.
    waitingSince: { type: Date, required: true },
    seenAt: { type: Date },
    activeAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

// One domain a workspace: the Settings section and every job read by it.
siteDomainSchema.index({ workspaceId: 1 }, { unique: true });
// A request on an own domain (through the kept read), and the server's question before it fetches a certificate.
// Several workspaces may wait for the same name; one alone has it connected.
siteDomainSchema.index({ host: 1, status: 1 });
siteDomainSchema.index(
  { host: 1 },
  { unique: true, partialFilterExpression: { status: 'active' }, name: 'host_1_active' },
);
tenantScoped(siteDomainSchema);

export type SiteDomainDoc = InferSchemaType<typeof siteDomainSchema>;
export const SiteDomain: Model<SiteDomainDoc> =
  mongoose.models.SiteDomain ?? mongoose.model('SiteDomain', siteDomainSchema);
