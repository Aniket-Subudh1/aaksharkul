import 'server-only';
import { db } from '@/lib/db';
import { termNow } from '@/lib/domain/setup';
import { Term } from '@/lib/models/term';

// The terms a filter offers, newest first, and the one to show: the one asked for, else the one that is now (`termNow`).
// Not kept between requests, as which one is now changes with the day. The caller has checked who asks.
export async function termChoices(asked?: string) {
  await db();
  const terms = await Term.find({}, { code: 1, name: 1, startsOn: 1, endsOn: 1 })
    .sort({ startsOn: -1 })
    .limit(100)
    .lean();
  const now = termNow(terms, new Date());
  return {
    options: terms.map((t) => ({ id: String(t._id), label: `${t.code} · ${t.name}` })),
    term: terms.find((t) => String(t._id) === asked) ?? now,
    now,
  };
}
