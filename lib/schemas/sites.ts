import { z } from 'zod';
import { istDate, objectId } from '@/lib/schemas/common';

// M25 (SIT-02): a workspace's own domain, beside its free address. It waits for its record at the domain's provider, is
// then opened once by us so that its certificate is there (`issuing`), and serves the workspace while `active`.
export const DOMAIN_STATUSES = ['waiting', 'issuing', 'active', 'failed'] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

export const SITE_LIMITS = {
  host: 253,
  reason: 200,
  note: 500,
  // Nights running that a connected domain may fail its check before it is disconnected.
  nights: 3,
  // How long we look for a new domain's record before we give up, and how long its certificate may take.
  waitHours: 72,
  issueHours: 24,
} as const;

export const RequestAddon = z.object({
  note: z.string().trim().max(SITE_LIMITS.note, `Use at most ${SITE_LIMITS.note} characters.`).default(''),
});

// The superadmin's: the last day the add-on is paid for. An empty day takes it away.
export const SetSitePaid = z.object({
  workspaceId: objectId,
  paidUntil: z.union([istDate, z.literal('')], 'Enter a date.'),
});

export const AddDomain = z.object({
  host: z
    .string()
    .trim()
    .min(1, 'Enter a domain like learn.yourschool.com.')
    .max(SITE_LIMITS.host + 30, 'Enter a domain like learn.yourschool.com.'),
});
