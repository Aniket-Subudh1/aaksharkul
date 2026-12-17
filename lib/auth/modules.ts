import 'server-only';
import { notFound } from 'next/navigation';
import { getViewer } from '@/lib/auth/session';
import { moduleOn } from '@/lib/domain/modules';
import type { ModuleKey } from '@/lib/schemas/modules';

// M20 (SMP-01, §8.1): the gates of a module. They read the viewer, which carries the workspace's modules and is read
// once a request; they never query. A page, a data function or an action of a module that is off behaves as if what
// it names did not exist.

export async function hasModule(key: ModuleKey): Promise<boolean> {
  const modules = (await getViewer())?.workspace?.modules;
  return Boolean(modules) && moduleOn(modules ?? [], key);
}

export async function requireModule(key: ModuleKey): Promise<void> {
  if (!(await hasModule(key))) notFound();
}

// Where one function serves two modules, as an assessment does a course's quizzes (`assessments`) and tests (`tests`).
export async function requireAnyModule(keys: readonly ModuleKey[]): Promise<void> {
  for (const key of keys) if (await hasModule(key)) return;
  notFound();
}
