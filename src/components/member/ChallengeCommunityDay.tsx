"use client";
import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, BookOpen, Users } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useAsync } from '@/lib/useAsync';
import { useEnrollmentRefresh, notifyEnrollmentChanged } from '@/lib/enrollment-refresh';
import {
  getChallengeCommunity,
  hideChallengeReflection,
  type ChallengePost,
  type CommunityCursor,
} from '@/lib/data/challenge-community';
import { toDataError } from '@/lib/data/errors';
import { CommunityPost, communitySetupMessage } from './CommunityPost';
import { communityPath } from './ChallengeCommunity';
import styles from './ChallengeCommunity.module.css';

const PAGE = 20;

/**
 * One challenge day, in full.
 *
 * The digest shows a day's newest two; this is where "Show more" lands. Newest
 * first, same as the digest, so the reflection a member just read at the top
 * of the digest is still at the top here.
 */
export function ChallengeCommunityDay({ day }: { day: number }) {
  const { role } = useAuth();
  const [cursor, setCursor] = useState<CommunityCursor | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const valid = Number.isInteger(day) && day >= 1 && day <= 30;

  const { data, error, loading, reload, setData } = useAsync(
    () => getChallengeCommunity(PAGE, cursor, 'latest', day),
    [day, cursor?.post_id],
    valid,
  );
  useEnrollmentRefresh(reload);

  const base = communityPath(role);
  const posts = data ?? [];
  const total = posts[0]?.day_total ?? posts.length;

  async function hide(post: ChallengePost) {
    if (busy) return;
    if (!window.confirm('Hide this reflection from the community? Saved task progress and points will stay unchanged.')) return;
    setBusy(post.post_id); setActionError('');
    try {
      await hideChallengeReflection(post.post_id);
      setData(previous => previous?.filter(row => row.post_id !== post.post_id) ?? []);
      notifyEnrollmentChanged();
      reload();
    } catch (err) { setActionError(toDataError(err, 'challenge.hide').message); }
    finally { setBusy(null); }
  }

  if (!valid) return <section className={styles.page} aria-label="Community">
    <p className={styles.empty} role="alert">
      <strong>There is no Day {String(day)}.</strong>
      <span>The challenge runs from Day 1 to Day 30.</span>
    </p>
    <Link className={styles.backLink} href={base}><ArrowLeft size={14} />Back to the community</Link>
  </section>;

  return <section className={styles.page} aria-label={`Community reflections for day ${day}`}>
    <Link className={styles.backLink} href={base}><ArrowLeft size={14} />All days</Link>
    <header>
      <div>
        <span className={styles.eyebrow}><Users size={13} />LEARN TOGETHER</span>
        <h2>Day {day}</h2>
        <p>
          {posts.length
            ? <>Every shared reflection for this task{total ? `, ${total} in all` : ''}. Newest first.</>
            : 'Every shared reflection for this task.'}
        </p>
      </div>
      <button onClick={reload} disabled={loading} data-action="refresh">Refresh</button>
    </header>

    {error && <p className={styles.error} role="alert">
      {error.kind === 'unavailable' ? communitySetupMessage(role, '032_community_by_day.sql') : error.message}
      <button onClick={reload}>Try again</button>
    </p>}
    {actionError && <p className={styles.error} role="alert">{actionError}</p>}
    {loading && !data && <p role="status" className={styles.empty}>Loading Day {day}...</p>}

    {data && !posts.length && <div className={styles.empty}>
      <BookOpen size={23} />
      <strong>{cursor ? 'No more reflections on this page.' : `Nothing shared for Day ${day} yet.`}</strong>
      <p>Be the first to share how you handled this one.</p>
    </div>}

    <div className={styles.posts}>
      {posts.map(post => <CommunityPost key={post.post_id} post={post} busy={busy} onHide={hide} />)}
    </div>

    <footer>
      <p>Task progress and points are saved separately from sharing. Owners and admins can hide a shared reflection.</p>
      <div>
        {cursor && <button onClick={() => setCursor(undefined)}>Back to newest</button>}
        {posts.length === PAGE && <button disabled={loading} onClick={() => {
          const last = posts.at(-1);
          if (last) setCursor({ created_at: last.created_at, post_id: last.post_id, day_number: last.day_number });
        }}>Older reflections<ArrowRight size={14} /></button>}
      </div>
    </footer>
  </section>;
}
