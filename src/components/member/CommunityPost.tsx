"use client";
import { CheckCircle2 } from 'lucide-react';
import type { ChallengePost } from '@/lib/data/challenge-community';
import styles from './ChallengeCommunity.module.css';

export const communityTime = (value: string) =>
  new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * One shared reflection.
 *
 * The digest, a single day's page and the dashboard teaser all render this,
 * so a reflection cannot look like three different things depending on where
 * a member happens to meet it.
 */
export function CommunityPost({ post, excerpt = false, busy, onHide }: {
  post: ChallengePost;
  /** The dashboard teaser shows a line, not the whole reflection. */
  excerpt?: boolean;
  busy?: string | null;
  onHide?: (post: ChallengePost) => void;
}) {
  return <article className={styles.post}>
    <div className={styles.author}>
      <span>{post.author_name.slice(0, 1).toUpperCase()}</span>
      <div>
        <strong>{post.author_name}</strong>
        <time dateTime={post.created_at}>{communityTime(post.created_at)} IST</time>
      </div>
      <span className={styles.day}><CheckCircle2 size={12} />Day {post.day_number}</span>
    </div>
    <h3>{post.task_title}</h3>
    {excerpt
      ? <p className={styles.excerpt}>{post.reflection}</p>
      : <>
        <div className={styles.reflection}><h4>Task explanation</h4><p>{post.reflection}</p></div>
        {post.learning && <div className={styles.reflection}><h4>Earlier learning note</h4><p>{post.learning}</p></div>}
      </>}
    {onHide && post.can_hide && <button className={styles.hide} disabled={busy != null} onClick={() => onHide(post)}>
      {busy === post.post_id ? 'Hiding...' : 'Hide from community'}
    </button>}
  </article>;
}

/**
 * What to say when the community's database functions are not there yet.
 *
 * A member can only be told it is being set up. An admin is the person who
 * finishes the setup, so they are told exactly which file to run - the same
 * courtesy Management > Task Progress already extends.
 */
export function communitySetupMessage(role?: string | null, migration = '033_community_day_digest.sql'): string {
  const admin = role === 'admin' || role === 'super_admin';
  return admin
    ? `This view needs ${migration} applied in Supabase. Saved task progress and points are unchanged.`
    : 'Community sharing is being set up. Saved task progress is unchanged.';
}
