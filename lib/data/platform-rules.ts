import 'server-only';
import { db } from '@/lib/db';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { PLATFORM_SETTINGS, type PlatformKey, type PlatformSettings } from '@/lib/schemas/store';

// M21 (STO-13): the platform's settings for selling as they are stored now, read without a cache. An order's writes
// and the worker's jobs read them here: the worker runs outside Next, where the cached read of
// `lib/data/platform-settings.ts` cannot load, and money is worked out from what is stored, not from a copy.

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
  addon: (stored) => PLATFORM_SETTINGS.addon.parse(stored ?? {}),
};

export const parseSetting = <K extends PlatformKey>(key: K, stored: unknown): PlatformSettings[K] => PARSE[key](stored);

export async function readPlatformSetting<K extends PlatformKey>(key: K): Promise<PlatformSettings[K]> {
  await db();
  const doc = await PlatformSetting.findById(key, { value: 1 }).lean();
  return parseSetting(key, doc?.value ?? null);
}
