import { logoUrlHere } from '@/lib/data/brand';

// M20 (SMP-11): the logo of the workspace whose address this is, for its sign-in page.
export async function GET(): Promise<Response> {
  return Response.redirect(await logoUrlHere(), 302);
}
