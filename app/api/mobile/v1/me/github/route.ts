import { unlinkOwnGithub } from '@/lib/data/users';
import { noContent, studentRoute } from '@/lib/mobile/route';

// M16 (MOB-03).
export const DELETE = studentRoute(async ({ viewer }) => {
  await unlinkOwnGithub(viewer);
  return noContent();
});
