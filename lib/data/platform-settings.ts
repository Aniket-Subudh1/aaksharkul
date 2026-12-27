import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { requirePlatform } from '@/lib/auth/session';
import { storeMissing, storeNeeds, type StoreNeed } from '@/lib/domain/store';
import { parseSetting } from '@/lib/data/platform-rules';
import { paymentsConfigured } from '@/lib/integrations/payments';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { platformKey, type PlatformKey, type PlatformSettings } from '@/lib/schemas/store';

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

export async function getPlatformSetting<K extends PlatformKey>(key: K): Promise<PlatformSettings[K]> {
  return parseSetting(key, await readStored(key));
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

// J9: every setting as it is stored now, for the superadmin's page: read live, with the day each section was last
// changed and everything the store needs, given or not.
export async function getPlatformSettings(): Promise<{
  values: PlatformSettings;
  changedAt: Partial<Record<PlatformKey, Date>>;
  needs: StoreNeed[];
}> {
  await requirePlatform();
  await db();
  const stored = await PlatformSetting.find({}, { value: 1, updatedAt: 1 }).lean();
  const of = (key: PlatformKey) => stored.find((doc) => doc._id === key);
  const values: PlatformSettings = {
    seller: parseSetting('seller', of('seller')?.value ?? null),
    grievance: parseSetting('grievance', of('grievance')?.value ?? null),
    tax: parseSetting('tax', of('tax')?.value ?? null),
    rules: parseSetting('rules', of('rules')?.value ?? null),
    fees: parseSetting('fees', of('fees')?.value ?? null),
    payoutTax: parseSetting('payoutTax', of('payoutTax')?.value ?? null),
    policies: parseSetting('policies', of('policies')?.value ?? null),
  };
  const changedAt: Partial<Record<PlatformKey, Date>> = {};
  for (const key of platformKey.options) {
    const at = of(key)?.updatedAt;
    if (at) changedAt[key] = at;
  }
  return { values, changedAt, needs: storeNeeds(values, paymentsConfigured()) };
}
