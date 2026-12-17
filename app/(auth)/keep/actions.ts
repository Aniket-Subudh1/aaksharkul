'use server';

import { publicAction } from '@/lib/action';
import { keepWorkspace as keep } from '@/lib/auth/keep';
import { clientIp, limit } from '@/lib/rate-limit';
import { KeepWorkspaceInput } from '@/lib/schemas/workspace';

// M19 T9 (WSP-18): the button of the owner's e-mail about a transfer.
export const keepWorkspace = publicAction(KeepWorkspaceInput, async ({ token }) => {
  await limit('keep-ip', await clientIp(), 30, 15 * 60_000);
  const { name } = await keep(token);
  return { message: `${name} stays yours. We have been told.` };
});
