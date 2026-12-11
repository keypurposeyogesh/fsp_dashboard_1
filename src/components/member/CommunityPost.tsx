"use client";
import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import type { ChallengePost } from '@/lib/data/challenge-community';
import styles from './ChallengeCommunity.module.css';

export const communityTime = (value: string) =>
  new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** How much of a reflection is shown before it is folded away. */
export const CLAMP_LINES = 6;

/**
 * Whether a reflection is long enough to be worth folding.
 *
 * This is decided from the text, not from the rendered height, so the card
 * comes out of the server already correct: no flash of a full reflection that
 * then collapses, and a reader without JavaScript still sees the whole thing
 * rather than a clamp they cannot open.
 *
 * A line of this card holds roughly 55 characters, so six lines is about 330.
 * The paragraph count catches a short reflection written as many one-line
 * points, which fills the same space without the character count noticing.
 */
export function isLongReflection(text: string): boolean {
  return text.length > 300 || text.split('\n').length > CLAMP_LINES;
}

/**
 * One titled block of a reflection, folded if it is long.
 *
 * Folding matters because the cards sit two to a row: one member who writes
 * 600 words would otherwise set the height of the whole row and push every
 * other day off the screen.
 */
function Passage({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const long = isLongReflection(text);

  return <div className={styles.reflection}>
    <h4>{label}</h4>
    <p className={long && !open ? styles.clamped : undefined}>{text}</p>
    {long && <button type="button" className={styles.readMore} onClick={() => setOpen(!open)} aria-expanded={open}>
      {open ? <>Show less<ChevronUp size={13} /></> : <>Read more<ChevronDown size={13} /></>}
    </button>}
  </div>;
}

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
        <Passage label="Task explanation" text={post.reflection} />
        {post.learning && <Passage label="Earlier learning note" text={post.learning} />}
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
