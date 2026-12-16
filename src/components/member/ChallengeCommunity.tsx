"use client";
import { useState } from 'react';
import Link from 'next/link';
import { BookOpen, Users, ArrowRight, CalendarDays, Clock, ChevronDown, LayoutGrid } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useAsync } from '@/lib/useAsync';
import { useEnrollmentRefresh, notifyEnrollmentChanged } from '@/lib/enrollment-refresh';
import {
  getChallengeCommunity,
  getChallengeCommunityDigest,
  hideChallengeReflection,
  type ChallengePost,
  type CommunityCursor,
  type CommunityOrder,
} from '@/lib/data/challenge-community';
import { toDataError } from '@/lib/data/errors';
import { CommunityPost, communitySetupMessage } from './CommunityPost';
import { ChallengeCommunityCalendar } from './ChallengeCommunityCalendar';
import styles from './ChallengeCommunity.module.css';

/** Days shown at once in the digest. Each is short, so several fit. */
const DAYS_PER_PAGE = 10;
/** Reflections shown per day before "Show all" takes over. */
const PER_DAY = 2;

/** Base path for this reader: an admin stays inside /admin. */
export function communityPath(role?: string | null) {
  return role === 'admin' || role === 'super_admin' ? '/admin/challenge-community' : '/challenge-community';
}

/** Posts split at each change of day, for the clock-ordered feed. */
function byDay(posts: ChallengePost[]) {
  const groups: { day_number: number; day_total: number; posts: ChallengePost[] }[] = [];
  for (const post of posts) {
    const last = groups.at(-1);
    if (last && last.day_number === post.day_number) last.posts.push(post);
    else groups.push({ day_number: post.day_number, day_total: post.day_total ?? 1, posts: [post] });
  }
  return groups;
}

/** The two ways to read the community. */
type CommunityView = 'feed' | 'calendar';

export function ChallengeCommunity({ compact = false }: { compact?: boolean }) {
  const { role } = useAuth();
  /* The feed is what the page has always been, so it stays the one that
     opens. The calendar is the same 30 days seen whole. */
  const [view, setView] = useState<CommunityView>('feed');
  const [order, setOrder] = useState<CommunityOrder>(compact ? 'latest' : 'day');
  /* Two cursors, because the two views page through different things: the
     digest walks days, the feed walks posts. */
  const [afterDay, setAfterDay] = useState<number | null>(null);
  const [cursor, setCursor] = useState<CommunityCursor | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  const feed = compact || view === 'feed';
  const digest = order === 'day' && !compact && feed;
  const limit = compact ? 3 : 20;

  const { data, error, loading, reload, setData } = useAsync(
    () => digest
      ? getChallengeCommunityDigest(DAYS_PER_PAGE, afterDay, PER_DAY)
      : getChallengeCommunity(limit, cursor, order).then(byDay),
    [digest, limit, afterDay, cursor?.post_id, order, feed],
    feed,
  );
  useEnrollmentRefresh(reload);

  const base = communityPath(role);
  const groups = data ?? [];
  const posts = groups.flatMap(group => group.posts);

  function show(nextOrder: CommunityOrder) {
    setAfterDay(null);
    setCursor(undefined);
    setOrder(nextOrder);
  }

  async function hide(post: ChallengePost) {
    if (busy) return;
    if (!window.confirm('Hide this reflection from the community? Saved task progress and points will stay unchanged.')) return;
    setBusy(post.post_id); setActionError('');
    try {
      await hideChallengeReflection(post.post_id);
      setData(previous => (previous ?? []).map(group => ({
        ...group,
        day_total: group.posts.some(row => row.post_id === post.post_id) ? Math.max(0, group.day_total - 1) : group.day_total,
        posts: group.posts.filter(row => row.post_id !== post.post_id),
      })).filter(group => group.posts.length));
      notifyEnrollmentChanged();
      reload();
    } catch (err) { setActionError(toDataError(err, 'challenge.hide').message); }
    finally { setBusy(null); }
  }

  return <section className={compact ? styles.compact : styles.page} aria-label="Community">
    <header>
      <div>
        <span className={styles.eyebrow}><Users size={13} />LEARN TOGETHER</span>
        <h2>Community</h2>
        <p>{compact
          ? 'Small wins and reflections from fellow members.'
          : 'See how fellow members practice their 30-day challenge tasks, day by day. Shared reflections are visible to signed-in FSP members.'}</p>
      </div>
      {!compact && <button onClick={reload} disabled={loading} data-action="refresh">Refresh</button>}
    </header>

    {compact && <Link className={styles.viewAll} href={base}>View community<ArrowRight size={14} /></Link>}

    {!compact && <div className={styles.tabs} role="tablist" aria-label="Community views">
      <button type="button" role="tab" aria-selected={view === 'feed'} onClick={() => setView('feed')}>
        <Users size={14} />Feed
      </button>
      <button type="button" role="tab" aria-selected={view === 'calendar'} onClick={() => setView('calendar')}>
        <LayoutGrid size={14} />30-Day Calendar
      </button>
    </div>}

    {!compact && view === 'calendar' && <ChallengeCommunityCalendar base={base} />}

    {feed && !compact && <div className={styles.controls}>
      <div className={styles.orderToggle} role="group" aria-label="How to order the community">
        <button type="button" aria-pressed={order === 'day'} onClick={() => show('day')} disabled={loading}>
          <CalendarDays size={13} />By day
        </button>
        <button type="button" aria-pressed={order === 'latest'} onClick={() => show('latest')} disabled={loading}>
          <Clock size={13} />Latest first
        </button>
      </div>
    </div>}

    {feed && error && <p className={styles.error} role="alert">
      {error.kind === 'unavailable' ? communitySetupMessage(role, '033_community_day_digest.sql') : error.message}
      <button onClick={reload}>Try again</button>
    </p>}
    {feed && actionError && <p className={styles.error} role="alert">{actionError}</p>}
    {feed && loading && !data && <p role="status" className={styles.empty}>Loading member reflections...</p>}

    {feed && data && !posts.length && <div className={styles.empty}>
      <BookOpen size={23} />
      <strong>{afterDay || cursor ? 'No more reflections on this page.' : 'Every journey has a first story.'}</strong>
      <p>Complete a challenge task and choose to share your reflection here.</p>
    </div>}

    {feed && groups.map(group => <div key={`${group.day_number}-${group.posts[0].post_id}`} className={styles.dayGroup}>
      {!compact && <h3 className={styles.dayHeading}>
        <span>Day {group.day_number}</span>
        <small>{group.posts.length >= group.day_total
          ? `${group.day_total} ${group.day_total === 1 ? 'reflection' : 'reflections'}`
          : `${group.posts.length} of ${group.day_total} reflections`}</small>
      </h3>}
      <div className={styles.posts}>
        {group.posts.map(post =>
          <CommunityPost key={post.post_id} post={post} excerpt={compact} busy={busy} onHide={compact ? undefined : hide} />)}
      </div>
      {!compact && group.day_total > group.posts.length && <Link
        className={styles.showMore}
        href={`${base}/day/${group.day_number}`}
      >
        <ChevronDown size={14} />
        Show {group.day_total - group.posts.length} more from Day {group.day_number}
      </Link>}
    </div>)}

    {feed && !compact && <footer>
      <p>Task progress and points are saved separately from sharing. Owners and admins can hide a shared reflection.</p>
      <div>
        {(afterDay || cursor) && <button onClick={() => { setAfterDay(null); setCursor(undefined); }}>
          {digest ? 'Back to Day 1' : 'Back to latest'}
        </button>}
        {digest
          ? groups.length === DAYS_PER_PAGE && <button disabled={loading} onClick={() => setAfterDay(groups.at(-1)!.day_number)}>
              Later days<ArrowRight size={14} />
            </button>
          : posts.length === limit && <button disabled={loading} onClick={() => {
              const last = posts.at(-1);
              if (last) setCursor({ created_at: last.created_at, post_id: last.post_id, day_number: last.day_number });
            }}>Older reflections<ArrowRight size={14} /></button>}
      </div>
    </footer>}
  </section>;
}
