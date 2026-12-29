import type { Instrumentation } from 'next';

// A page or a route that failed. A Server Action that fails is caught, and counted, by `lib/action.ts`.
export const onRequestError: Instrumentation.onRequestError = async () => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { countFailure } = await import('@/lib/failures');
  await countFailure();
};
