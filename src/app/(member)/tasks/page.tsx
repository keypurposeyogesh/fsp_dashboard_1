"use client";
import { useAuth } from '@/lib/auth';
import { useAsync } from '@/lib/useAsync';
import { getMyProfile } from '@/lib/data/member';
import { ChallengeTaskFeed } from '@/components/member/ChallengeTaskFeed';
import { TasksView } from '@/components/pages/TasksView';
import { ErrorState } from '@/components/ui/States';

export default function Page() {
  const { user } = useAuth();
  const profile = useAsync(getMyProfile, [user?.id], Boolean(user));
  return <div className="space-y-6"><header><h1 className="fsp-dot text-2xl font-bold">Tasks &amp; Challenges</h1><p className="mt-2 text-sm text-[var(--muted)]">One post per day of the challenge. Open the day that is yours to do, write your explanation, and see what the group wrote under the ones you have finished.</p></header>
    {profile.error && <ErrorState error={profile.error} onRetry={profile.reload}/>}
    {/* One post per day of the challenge: what it is, whether it is yours to
        do, and what the group wrote under it. */}
    <section aria-label="Your challenge tasks"><ChallengeTaskFeed key={user?.id} /></section>
    <details className="rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4"><summary className="cursor-pointer text-sm font-semibold">Other assignments &amp; submissions</summary><div className="mt-5"><TasksView/></div></details>
  </div>;
}
