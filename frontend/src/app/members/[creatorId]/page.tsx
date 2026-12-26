'use client';

import { useParams } from 'next/navigation';
import MemberSpace from '@/components/social/MemberSpace';

export default function MemberPage() {
  const params = useParams();
  return <MemberSpace creatorId={String(params?.creatorId || '')} />;
}
