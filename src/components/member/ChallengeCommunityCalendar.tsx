"use client";
import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarDays } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useAsync } from '@/lib/useAsync';
import { getChallengeCommunityDigest, getChallengeTaskDays } from '@/lib/data/challenge-community';
import { getMyChallengeRewards } from '@/lib/data/challenge-rewards';
import { getMyProfile } from '@/lib/data/member';
import { challengePlan, missedDays, planSummary, type ChallengePlanDay } from '@/lib/challenge-plan';
import { communitySetupMessage } from './CommunityPost';
import styles from './ChallengeCommunity.module.css';

const num = (value: number) => value.toLocaleString('en-IN');

const LABEL: Record<ChallengePlanDay['state'], string> = {
  saved: 'Saved', open: 'Open now', locked: 'Not open yet',
};

/**
 * The 30 days of the challenge as a calendar, beside the community feed.
 *
 * Three things are shown at once that a member otherwise has to visit three
 * screens to learn: which task is next, how far through they are, and where
 * the group has been writing. Each day leads to that day's reflections.
 */
export function ChallengeCommunityCalendar({ base }: { base: string }) {
  const { user, role } = useAuth();
  const [picked, setPicked] = useState<number | null>(null);

  const { data, error, loading, reload } = useAsync(async () => {
    /* The three reads are independent, so one slow one does not hold the
       others: the grid needs the tasks, the state needs the reward and only
       the counts need the community. */
    const profile = await getMyProfile();
    const [tasks, rewards, digest] = await Promise.all([
      getChallengeTaskDays(),
      /* Scoped to this member: get_challenge_rewards() widens to every active
         challenge for an admin, which on a personal calendar is wrong. */
      getMyChallengeRewards(profile?.id),
      /* One post per day is enough: day_total is the count, and asking for
         fewer posts is a smaller answer. */
      getChallengeCommunityDigest(30, null, 1).catch(() => []),
    ]);
    const counts = new Map(digest.map(day => [day.day_number, day.day_total]));
    return { days: challengePlan(tasks, rewards[0], counts), reward: rewards[0] ?? null };
  }, [user?.id]);

  const days = data?.days ?? [];
  const summary = planSummary(days, data?.reward);
  const missed = missedDays(data?.reward);
  const selected = days.find(day => day.day_number === picked)
    ?? summary.open
    ?? days.find(day => day.state === 'saved' && day.shared > 0)
    ?? days[0];

  if (error) return <p className={styles.error} role="alert">
    {error.kind === 'unavailable' ? communitySetupMessage(role, '031_real_30_day_task_plan.sql') : error.message}
    <button onClick={reload}>Try again</button>
  </p>;

  if (loading && !data) return <p role="status" className={styles.empty}>Loading the 30-day calendar...</p>;

  if (!days.length) return <div className={styles.empty}>
    <CalendarDays size={23} />
    <strong>The 30-day calendar isn&rsquo;t open to you yet</strong>
    <p>It appears here once FSP approves your enrolment in the 30 Days Challenge.</p>
  </div>;

  return <div className={styles.calendar}>
    <div className={styles.stats}>
      <Stat label="Tasks saved" value={num(summary.saved)} note={`of ${num(summary.total)}`} />
      <Stat label="Points you have" value={num(summary.points)} tone={summary.points < 0 ? 'bad' : 'navy'} />
      <Stat label="Day you are on" value={summary.open ? num(summary.open.day_number) : num(summary.saved)} note={`of ${num(summary.total)}`} />
      {missed.days > 0
        ? <Stat label="Days missed" value={`-${num(missed.points)}`} note={`${missed.days} ${missed.days === 1 ? 'day' : 'days'}`} tone="bad" />
        : <Stat label="Reflections shared" value={num(summary.shared)} tone="gold" />}
    </div>

    <div className={styles.legend}>
      <span><i data-state="saved" />Saved</span>
      <span><i data-state="open" />Open now</span>
      <span><i data-state="locked" />Not open yet</span>
      <small>Pick any day to read what the group wrote.</small>
    </div>

    <div className={styles.grid} role="group" aria-label="The 30 challenge tasks">
      {days.map(day => <button
        key={day.day_number}
        type="button"
        className={styles.dayCell}
        data-state={day.state}
        aria-pressed={selected?.day_number === day.day_number}
        onClick={() => setPicked(day.day_number)}
      >
        <span className={styles.dayTop}>
          <span>Day {day.day_number}</span>
          <i data-state={day.state} />
        </span>
        <span className={styles.dayTitle}>{day.title}</span>
        <span className={styles.dayFoot}>{day.state === 'locked'
          ? `Opens on day ${day.day_number}`
          : day.shared
            ? `${num(day.shared)} ${day.shared === 1 ? 'reflection' : 'reflections'}`
            : day.state === 'open' ? 'Yours to do today' : 'Nothing shared yet'}</span>
      </button>)}
    </div>

    {selected && <div className={styles.picked}>
      <div>
        <span className={styles.eyebrow}>Day {selected.day_number} &middot; {LABEL[selected.state]}</span>
        <strong>{selected.title}</strong>
        <p>{selected.state === 'open'
          ? 'This is the task waiting for you. Saving it keeps the points for the day.'
          : selected.state === 'locked'
            ? 'This task opens on its day. Nothing is counted against you until then.'
            : selected.shared
              ? `You saved this task${selected.saved_on ? ` on ${selected.saved_on}` : ''}. ${num(selected.shared)} ${selected.shared === 1 ? 'member has' : 'members have'} shared what they wrote.`
              : `You saved this task${selected.saved_on ? ` on ${selected.saved_on}` : ''}. Nobody has shared this one yet.`}</p>
      </div>
      {/* An open day sends you to the task itself: there is nothing of yours
          in the community for a task you have not saved. */}
      {selected.state === 'open'
        ? <Link className={styles.pickedCta} href="/tasks">Do this task<ArrowRight size={14} /></Link>
        : selected.state === 'locked'
        ? <Link className={styles.pickedCta} href="/tasks">See the full plan<ArrowRight size={14} /></Link>
        : <Link className={styles.pickedCta} href={`${base}/day/${selected.day_number}`}>
            {selected.shared ? `Read ${num(selected.shared)} ${selected.shared === 1 ? 'reflection' : 'reflections'}` : 'Open this day'}
            <ArrowRight size={14} />
          </Link>}
    </div>}
  </div>;
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'navy' | 'gold' | 'bad' }) {
  return <div className={styles.stat} data-tone={tone}>
    <span>{label}</span>
    <strong>{value}{note && <small>{note}</small>}</strong>
  </div>;
}
