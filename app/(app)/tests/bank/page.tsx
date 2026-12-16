import type { Metadata } from 'next';
import { QuestionBank } from '@/components/question-bank';

export const metadata: Metadata = { title: 'Question bank' };

export default function OwnBankPage({ searchParams }: PageProps<'/tests/bank'>) {
  return <QuestionBank offeringId={null} base="/tests/bank" searchParams={searchParams} />;
}
