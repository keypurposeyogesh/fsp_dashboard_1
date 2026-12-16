"use client";
import { useState } from 'react';
import Link from 'next/link';
import { MessageSquare, CheckCircle2, Lock, ArrowRight } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useAsync } from '@/lib/useAsync';
import { useEnrollmentRefresh, notifyEnrollmentChanged } from '@/lib/enrollment-refresh';
import { getChallengeFeed, saveChallengeTask } from '@/lib/data/challenge-feed';
import { getMyProfile } from '@/lib/data/member';
import { enrollmentError } from '@/lib/data/enrollments';
import { taskPoints } from '@/lib/challenge-points';
import { challengeFeed, since, type FeedCard } from '@/lib/challenge-plan';
import { nextMilestone } from '@/lib/challenge-points';
import { TaskCompletionForm, type CompletionReflection } from './TaskCompletionForm';
import styles from './ChallengeTaskFeed.module.css';

const num = (value: number) => value.toLocaleString('en-IN');

/** The first letter of a name, for the small round avatar. */
const initial = (name: string) => name.trim().slice(0, 1).toUpperCase() || '?';

/**
 * The 30 daily tasks, read as a feed.
 *
 * One post per day: what the task is, whether it is yours to do, and how many
 * members have written under it. The day you are on is first, because that is
 * the one thing the page exists to get done.
 */
export function ChallengeTaskFeed() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const { data, error, loading, reload } = useAsync(async () => {
    const profile = await getMyProfile();
    return getChallengeFeed(profile?.id);
  }, [user?.id], Boolean(user));
  useEnrollmentRefresh(reload, Boolean(user));

  const cards = data ? challengeFeed({
    tasks: data.tasks, done: data.done, activity: data.activity, mine: data.mine, points: taskPoints,
  }) : [];

  async function save(card: FeedCard, value: CompletionReflection) {
    if (busy || !data?.enrollment_id) return false;
    setBusy(true); setSaveError(''); setSaved('');
    try {
      await saveChallengeTask(data.enrollment_id, card.task_id, value.reflection, value.share);
      setSaved(card.day_number === 30
        ? 'All 30 tasks saved. Your reward balance is on the dashboard.'
        : `Day ${card.day_number} saved. Your progress will not reset.`);
      setOpen(null);
      reload();
      window.dispatchEvent(new Event('fsp-learning-changed'));
      notifyEnrollmentChanged();
      return true;
    } catch (err) { setSaveError(enrollmentError(err)); return false; }
    finally { setBusy(false); }
  }

  if (loading && !data) return <p role="status" className={styles.note}>Loading your daily tasks...</p>;
  if (error) return <p role="alert" className={styles.error}>{error.message}<button onClick={reload}>Try again</button></p>;

  if (!cards.length) return <div className={styles.empty}>
    <Lock size={22} />
    <div>
      <strong>Your 30-day challenge hasn&rsquo;t started</strong>
      <p>Your daily tasks appear here once FSP approves your enrolment in the 30 Days Challenge.</p>
    </div>
    <Link href="/courses">See the 30 Days Challenge<ArrowRight size={15} /></Link>
  </div>;

  const reward = data?.reward ?? null;
  const total = cards.length;
  const done = cards.filter(card => card.state === 'saved').length;
  const today = cards.find(card => card.state === 'open');
  const shared = cards.reduce((sum, card) => sum + card.shared, 0);
  const latest = cards.find(card => card.latest_author);
  const milestone = nextMilestone(done);

  return <div className={styles.layout}>
    <div className={styles.feed}>
    {saved && <p role="status" className={styles.saved}><CheckCircle2 size={17} />{saved}</p>}
    {saveError && <p role="alert" className={styles.error}>{saveError}</p>}

    {cards.map(card => <article key={card.task_id} className={styles.card} data-state={card.state}>
      <header>
        <span className={styles.author}>FSP</span>
        <div>
          <strong>FSP &middot; Facilitator Support</strong>
          <span>Day {card.day_number} task &middot; {num(card.points)} points</span>
        </div>
        <span className={styles.chip} data-state={card.state}>
          {card.state === 'open' ? 'Yours to do' : card.state === 'saved' ? 'Saved' : 'Opens later'}
        </span>
      </header>

      <h3><i data-state={card.state} />Day {card.day_number}: {card.title}</h3>

      {card.state === 'locked'
        ? <p className={styles.brief}>Opens once Day {card.day_number - 1} is saved. Tasks are taken in order, so nothing is skipped.</p>
        : <p className={styles.brief}>{card.instructions}</p>}

      {open === card.task_id && card.state === 'open' && data?.enrollment_id && <div className={styles.form}>
        <TaskCompletionForm busy={busy} dayNumber={card.day_number} onSubmit={value => save(card, value)} />
      </div>}

      {open === card.task_id && card.state === 'saved' && <div className={styles.own}>
        <h4>Your explanation</h4>
        <p>{card.mine ?? 'No explanation was recorded for this completion.'}</p>
        <small>{card.shared_mine ? 'Shared in Community' : 'Visible only to you and admins'}</small>
      </div>}

      <footer>
        {card.state === 'open' && <button type="button" className={styles.cta} disabled={busy}
          onClick={() => setOpen(open === card.task_id ? null : card.task_id)}>
          {open === card.task_id ? 'Close' : `Explain & mark done · +${num(card.points)} points`}
        </button>}

        {card.state === 'saved' && <button type="button" className={styles.secondary}
          onClick={() => setOpen(open === card.task_id ? null : card.task_id)}>
          {open === card.task_id ? 'Hide your explanation' : 'Read your explanation'}
        </button>}

        {card.state === 'locked'
          ? <span className={styles.count}><MessageSquare size={14} />Not open yet</span>
          : <Link className={styles.count} data-any={card.shared > 0} href={`/challenge-community/day/${card.day_number}`}>
              <MessageSquare size={14} />
              {card.shared ? `${num(card.shared)} ${card.shared === 1 ? 'reflection' : 'reflections'}` : 'No reflections yet'}
            </Link>}

        {card.latest_author && <span className={styles.latest}>
          <span className={styles.face}>{initial(card.latest_author)}</span>
          {card.latest_author}
        </span>}

        {since(card.latest_at) && <span className={styles.when}>New reflection {since(card.latest_at)}</span>}
      </footer>
    </article>)}
    </div>

    <aside className={styles.rail} aria-label="Your challenge">
      <div className={styles.railCard}>
        <span className={styles.railLabel}>Your challenge</span>
        <p className={styles.railBig}><strong>{num(done)}</strong>of {num(total)} tasks saved</p>
        <div className={styles.bar}><span style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></div>
        <div className={styles.railStats}>
          <div><span className={styles.railLabel}>Points held</span><strong data-tone="navy">{num(reward?.net_points ?? 0)}</strong></div>
          <div><span className={styles.railLabel}>Confirmed</span><strong>{num(reward?.confirmed_points ?? 0)}</strong></div>
          <div><span className={styles.railLabel}>Day</span><strong>{today ? num(today.day_number) : num(done)}<small>/{num(total)}</small></strong></div>
        </div>
      </div>

      {milestone && <div className={styles.railNote}>
        <span className={styles.railLabel}>Next milestone</span>
        <p>{milestone - done === 1
          ? 'One more task and your points so far are '
          : `${num(milestone - done)} more tasks and your points so far are `}
          <strong>confirmed</strong> &mdash; confirmed points are never taken away.</p>
      </div>}

      {shared > 0 && <div className={styles.railCard}>
        <span className={styles.railLabel}>Writing today</span>
        <p className={styles.railPeople}>
          {latest?.latest_author && <span className={styles.face}>{initial(latest.latest_author)}</span>}
          {num(shared)} {shared === 1 ? 'reflection' : 'reflections'} across {num(cards.filter(card => card.shared).length)} days
        </p>
        <Link href="/challenge-community">Read the community<ArrowRight size={14} /></Link>
      </div>}
    </aside>
  </div>;
}
