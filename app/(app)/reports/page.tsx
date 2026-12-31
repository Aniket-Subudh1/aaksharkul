import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { myReports } from './mine';

// Reports opens on the first its reader may open (M09).
export default async function Reports() {
  await connection();
  const [first] = await myReports();
  redirect(first?.href ?? '/home');
}
