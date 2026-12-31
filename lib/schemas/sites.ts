import { z } from 'zod';
import { istDate, objectId } from '@/lib/schemas/common';

// M25 (SIT-02): a workspace's own domain, beside its free address. It waits for its record at the domain's provider, is
// then opened once by us so that its certificate is there (`issuing`), and serves the workspace while `active`.
export const DOMAIN_STATUSES = ['waiting', 'issuing', 'active', 'failed'] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

// What a change of a domain's state still owes: the word to the workspace's Owner, and with it what else follows the
// change. `failing`: the first night a connected domain was found without its record.
export const DOMAIN_OWED = ['connected', 'failing', 'disconnected', 'failed'] as const;
export type DomainOwed = (typeof DOMAIN_OWED)[number];

export const SITE_LIMITS = {
  host: 253,
  reason: 200,
  note: 500,
  // Nights running that a connected domain may fail its check before it is disconnected.
  nights: 3,
  // How long we look for a new domain's record before we give up, and how long its certificate may take.
  waitHours: 72,
  issueHours: 24,
  // The console lists an add-on as ending from this many days before its last paid day.
  endingDays: 30,
} as const;

const note = z.string().trim().max(SITE_LIMITS.note, `Use at most ${SITE_LIMITS.note} characters.`).default('');

export const RequestAddon = z.object({ note });

// The superadmin's: the last day the add-on is paid for, and a word on the payment for the activity log. An empty day
// takes it away.
export const SetSitePaid = z.object({
  workspaceId: objectId,
  paidUntil: z.union([istDate, z.literal('')], 'Enter a date.'),
  note,
});

// The superadmin's: what the add-on costs a year, in rupees as typed and before GST. Empty: no price is shown.
export const SetAddonPrice = z.object({ price: z.string().trim().max(20, 'Enter a price like 2999.') });

// The console's list, by the add-on: workspaces that asked for it, and those whose paid day is near or over.
export const ADDON_FILTERS = ['asked', 'ending'] as const;
export type AddonFilter = (typeof ADDON_FILTERS)[number];

export const AddDomain = z.object({
  host: z
    .string()
    .trim()
    .min(1, 'Enter a domain like learn.yourschool.com.')
    .max(SITE_LIMITS.host + 30, 'Enter a domain like learn.yourschool.com.'),
});
