import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { storeMissing } from '@/lib/domain/store';
import { paymentsConfigured } from '@/lib/integrations/payments';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { PLATFORM_SETTINGS, type PlatformKey, type PlatformSettings } from '@/lib/schemas/store';

// M21 (STO-13): the platform's own settings for selling. They are not about any person or workspace, so the one read
// is cached by key, and `savePlatformSetting` expires it.
async function readStored(key: PlatformKey): Promise<unknown> {
  'use cache';
  cacheLife('minutes');
  cacheTag(cacheTags.platform(key));
  await db();
  const doc = await PlatformSetting.findById(key, { value: 1 }).lean();
  return doc?.value ?? null;
}

// One parser a key, so a generic key keeps its own value's type. A section never saved is its empty value: nothing is
// filled in for the owner.
const PARSE: { [K in PlatformKey]: (stored: unknown) => PlatformSettings[K] } = {
  seller: (stored) => PLATFORM_SETTINGS.seller.parse(stored ?? {}),
  grievance: (stored) => PLATFORM_SETTINGS.grievance.parse(stored ?? {}),
  tax: (stored) => PLATFORM_SETTINGS.tax.parse(stored ?? {}),
  rules: (stored) => PLATFORM_SETTINGS.rules.parse(stored ?? {}),
  fees: (stored) => PLATFORM_SETTINGS.fees.parse(stored ?? {}),
  payoutTax: (stored) => PLATFORM_SETTINGS.payoutTax.parse(stored ?? {}),
  policies: (stored) => PLATFORM_SETTINGS.policies.parse(stored ?? {}),
};

export async function getPlatformSetting<K extends PlatformKey>(key: K): Promise<PlatformSettings[K]> {
  return PARSE[key](await readStored(key));
}

async function everySetting(): Promise<PlatformSettings> {
  const [seller, grievance, tax, rules, fees, payoutTax, policies] = await Promise.all([
    getPlatformSetting('seller'),
    getPlatformSetting('grievance'),
    getPlatformSetting('tax'),
    getPlatformSetting('rules'),
    getPlatformSetting('fees'),
    getPlatformSetting('payoutTax'),
    getPlatformSetting('policies'),
  ]);
  return { seller, grievance, tax, rules, fees, payoutTax, policies };
}

// STO-13, D12: whether anything may be sold, and what is still needed. Public: every page that sells asks it.
export async function getStoreState(): Promise<{ open: boolean; missing: string[] }> {
  const missing = storeMissing(await everySetting(), paymentsConfigured());
  return { open: missing.length === 0, missing };
}
