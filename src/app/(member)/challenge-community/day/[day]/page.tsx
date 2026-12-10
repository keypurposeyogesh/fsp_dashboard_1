"use client";
import { use } from 'react';
import { ChallengeCommunityDay } from '@/components/member/ChallengeCommunityDay';

export default function Page({ params }: { params: Promise<{ day: string }> }) {
  const { day } = use(params);
  return <ChallengeCommunityDay day={Number(day)} />;
}
