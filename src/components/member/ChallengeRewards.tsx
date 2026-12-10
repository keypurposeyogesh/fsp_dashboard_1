"use client";
import { useEffect } from 'react';
import { CalendarDays, Check, Coins, ShieldCheck, Trophy, Flag, Sprout, Rocket, LockKeyhole, ArrowRight, Flame, Target, Award, User, Sparkles, TrendingDown, Layers, BadgeCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAsync } from '@/lib/useAsync';
import { useEnrollmentRefresh } from '@/lib/enrollment-refresh';
import { getMyChallengeRewards } from '@/lib/data/challenge-rewards';
import { challengeCalendar, challengeStreak } from '@/lib/challenge-calendar';
import type { ChallengeReward } from '@/lib/challenge-calendar';
import { MAX_POINTS, PENALTY_PER_MISSED_DAY, POINTS_BLOCKS, blocksFor, milestoneRule, pointsSummary } from '@/lib/challenge-points';
import { growthProgress } from '@/lib/gamification';
import { TaskRing, JourneyTrail, CountUp } from './ChallengeGraphics';
import styles from './ChallengeRewards.module.css';

const date = (value: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
const num = (value: number) => value.toLocaleString('en-IN');
/** Negative balances read as "-250", never as "(250)". */
const signed = (value: number) => (value < 0 ? `-${num(Math.abs(value))}` : num(value));

const MILESTONES = [
  { at: 1, label: 'First step', Icon: Sprout },
  { at: 10, label: 'First 500 confirmed', Icon: Flag },
  { at: 20, label: '1,000 confirmed', Icon: Rocket },
  { at: 30, label: 'Redemption unlocked', Icon: Trophy },
];

/** growthProgress() names its badge icons; map them to the real components. */
const BADGE_ICON: Record<string, LucideIcon> = { sprout: Sprout, user: User, award: Award, flame: Flame };

/**
 * The points ladder. The member's balance always comes from the server, but
 * the *rules* are stated here so nobody has to infer them from a number.
 */
function PointsLadder({ reward }: { reward?: ChallengeReward }) {
  const done = reward?.completed_tasks ?? 0;
  /* Prefer the server's own breakdown; fall back to the shared model so the
     locked state and an older server response both render correctly. */
  const blocks = reward?.blocks?.length ? reward.blocks : blocksFor(done);
  const confirmed = reward?.confirmed_points ?? 0;
  const stamps = new Map((reward?.confirmations ?? []).map(entry => [entry.milestone, entry.confirmed_at]));

  return <section className={styles.ladderCard} aria-label="How your points are earned">
    <h3><Layers size={15} />How your points add up<span>{num(confirmed)} of {num(MAX_POINTS)} confirmed</span></h3>
    <div className={styles.ladder}>
      {blocks.map(block => {
        const size = block.to - block.from + 1;
        const active = !block.confirmed && (blocks.find(b => !b.confirmed)?.milestone === block.milestone);
        const stamp = stamps.get(block.milestone);
        /* What this block is worth right now, not what it will be worth later:
           a member 5 tasks into the first block holds 250, not 500. */
        const held = block.completed * block.per_task;
        return <div
          key={block.milestone}
          className={[styles.ladderRow, block.confirmed ? styles.ladderConfirmed : '', active ? styles.ladderActive : ''].filter(Boolean).join(' ')}
        >
          <span className={styles.ladderStep}>
            {block.confirmed ? <BadgeCheck size={17} /> : <span>{block.milestone}</span>}
          </span>
          <span>
            <strong>Tasks {block.from}&ndash;{block.to} · {block.per_task} points each</strong>
            <small>
              {block.completed} of {size} done.{' '}
              {block.confirmed
                ? `Confirmed${stamp ? ` on ${date(stamp)}` : ''}${block.milestone === 30 ? ' — your points are now redeemable.' : '.'}`
                : `${milestoneRule(block.milestone)}${held ? ` The ${num(held)} points you hold here stay unconfirmed until then.` : ''}`}
            </small>
          </span>
          <span className={styles.ladderValue}>
            <strong>{num(held)}<span>/{num(block.points)}</span></strong>
            <small>{block.confirmed ? 'confirmed' : held ? 'not confirmed yet' : 'locked'}</small>
          </span>
        </div>;
      })}
    </div>
  </section>;
}

/** Shown only when days have actually been missed, with the real figures. */
function Deduction({ reward }: { reward: ChallengeReward }) {
  if (!reward.missed_days) return null;
  return <section className={styles.deduction} aria-label="Points deducted for missed days">
    <TrendingDown size={18} />
    <div>
      <strong>&minus;{num(reward.penalty_points)} points · {reward.missed_days} missed {reward.missed_days === 1 ? 'day' : 'days'}</strong>
      <p>
        Each day of your 40-day window that ends with no saved task deducts {PENALTY_PER_MISSED_DAY} points.
        Today never counts against you, and your confirmed milestones are never taken away &mdash; save a task to stop the deduction.
      </p>
    </div>
  </section>;
}

export function ChallengeRewards({ profilePercent = 0, memberId }: { profilePercent?: number; memberId?: string }) {
  /* Scoped to this member: an admin would otherwise get every active challenge. */
  const { data, error, loading, reload } = useAsync(() => getMyChallengeRewards(memberId), [memberId]);
  useEnrollmentRefresh(reload);
  useEffect(() => {
    window.addEventListener('fsp-learning-changed', reload);
    return () => window.removeEventListener('fsp-learning-changed', reload);
  }, [reload]);

  if (error) return <section className={styles.notice} role="alert">
    <strong>Challenge rewards unavailable</strong>
    <p>{error.kind === 'unavailable' ? 'The challenge reward setup is pending. Your saved task progress is unchanged.' : error.message}</p>
    <button onClick={reload}>Try again</button>
  </section>;

  if (loading && !data) return <p role="status" className={styles.notice}>Loading your challenge calendar and points...</p>;

  /* No challenge row yet. The RPC succeeded and returned nothing, so zeroes are
     honest here - show the whole game in its locked state rather than one card,
     so a member can see what they are working towards. Badges are profile-driven
     and already real. */
  if (!data?.length) {
    /* No challenge window exists, so this member has no access to the 30-task
       challenge yet. Showing the board, the tiles and the badges in a locked
       state read as a challenge they had already joined; a single honest card
       says where they stand and how to get in. */
    return <section className={styles.locked} aria-label="Your challenge status">
      <span className={styles.lockedIcon}><LockKeyhole size={20} /></span>
      <div>
        <strong>Your 30-task challenge hasn&rsquo;t started</strong>
        <p>
          Your calendar, your points and your badges appear here once FSP approves your enrolment in
          the 30 Days Challenge. Nothing is being counted against you in the meantime.
        </p>
        <a href="/courses" className={styles.lockedCta}>See the 30 Days Challenge<ArrowRight size={14} /></a>
      </div>
    </section>;
  }

  return <div className={styles.rewards}>{data.map(reward => {
    const days = challengeCalendar(reward);
    const streak = challengeStreak(reward);
    const today = days.find(day => day.today)?.day;
    const percent = Math.round(reward.completed_tasks / 30 * 100);
    const nextMilestone = MILESTONES.find(item => reward.completed_tasks < item.at);
    const done = reward.completed_tasks === 30;
    /* The shared model fills in any field an older server response omits, so
       the staged figures never render as undefined. */
    const fallback = pointsSummary(reward.completed_tasks, reward.missed_days ?? 0, reward.redeemed_points ?? 0);
    const earned = reward.earned_points ?? fallback.earned;
    const confirmed = reward.confirmed_points ?? fallback.confirmed;
    const redeemable = reward.redeemable_points ?? reward.available_points ?? fallback.redeemable;
    const net = reward.net_points ?? fallback.net;

    /* XP, level and badges come from the saved completion dates - no extra query. */
    const records = reward.completion_dates.map((completed_at, index) => ({
      enrollment_id: reward.enrollment_id,
      task_id: `task-${index}`,
      completed_at,
    }));
    const growth = growthProgress(profilePercent, records);
    const earnedBadges = growth.badges.filter(badge => badge.earned).length;

    return <div className={styles.group} key={reward.enrollment_id}>

      {/* ---- the quest panel: dark, so gold reads at 10:1 instead of 2:1 ---- */}
      <section className={`${styles.quest} ${done ? styles.questDone : ''}`} aria-label="Your challenge status">
        <div className={styles.questTop}>
          <span className={styles.levelPill}><Sparkles size={13} />Level {growth.level}</span>
          <span className={styles.window}>{reward.window_open ? `Day ${today ?? 1} of 40` : '40-day window ended'}</span>
        </div>

        <div className={styles.questBody}>
          <div className={styles.questCopy}>
            <p className={styles.kicker}>{done ? 'CHALLENGE COMPLETE' : 'YOUR QUEST'}</p>
            <h2>{done ? 'You did it!' : <><strong>{reward.completed_tasks}</strong> of 30 tasks done</>}</h2>
            <p className={styles.questNote}>
              {nextMilestone
                ? `${nextMilestone.at - reward.completed_tasks} more ${nextMilestone.at - reward.completed_tasks === 1 ? 'task' : 'tasks'} to unlock ${nextMilestone.label.toLowerCase()}.`
                : 'All four milestones unlocked. What a journey!'}
            </p>

            <div className={styles.xpRow}>
              <span><strong>{growth.xp.toLocaleString()}</strong> XP</span>
              <span>{growth.nextXP} XP to level {growth.level + 1}</span>
            </div>
            <a href="#my-learning" className={styles.goldCta}>
              {done ? 'Review your tasks' : 'Continue your challenge'}<ArrowRight size={15} />
            </a>
          </div>

          {/* The hero figure. Thirty countable pips, so the goal reads at a
              glance; the section below keeps the progressbar semantics. */}
          <div className={styles.questFigure}>
            <TaskRing completed={reward.completed_tasks} />
            <div className={styles.prize} aria-label={`${num(MAX_POINTS)} point completion reward`}>
              <span className={styles.trophy}><Trophy size={26} strokeWidth={1.6} /><Sparkles size={12} /></span>
              <strong>{num(MAX_POINTS)}</strong>
              <span>POINT REWARD</span>
            </div>
          </div>
        </div>

        <p className={styles.questDates}>{date(reward.started_at)} - {date(new Date(Date.parse(reward.deadline_at) - 1).toISOString())} · India time</p>
      </section>

      {/* ---- score tiles ---- */}
      <div className={styles.tiles}>
        <div>
          <span className={styles.tileIcon}><Check size={17} /></span>
          <strong><CountUp value={reward.completed_tasks} /><small>/30</small></strong>
          <span>Tasks done</span>
        </div>
        <div>
          <span className={styles.tileIcon}><Coins size={17} /></span>
          {/* The balance a member actually holds, after deductions and anything
              already redeemed. What they earned in total is on the line below. */}
          <strong className={net < 0 ? styles.negative : undefined}><CountUp value={net} /></strong>
          <span>Points you have</span>
        </div>
        <div>
          <span className={styles.tileIcon}><BadgeCheck size={17} /></span>
          <strong><CountUp value={confirmed} /></strong>
          <span>Confirmed points</span>
        </div>
        <div>
          <span className={styles.tileIcon}><Trophy size={17} /></span>
          <strong><CountUp value={redeemable} /></strong>
          <span>Redeemable now</span>
        </div>
      </div>

      {/* The ring is decorative, so the measurable progress lives here. */}
      <div
        className={styles.meterWrap}
        role="progressbar"
        aria-label="Thirty-task challenge progress"
        aria-valuemin={0}
        aria-valuemax={30}
        aria-valuenow={reward.completed_tasks}
        aria-valuetext={`${reward.completed_tasks} of 30 tasks completed`}
      >
        <div className={styles.meterLabel}>
          <span>Challenge progress</span>
          <strong>{percent}% complete</strong>
        </div>
        <p className={styles.rule}>
          {/* The balance after deductions, stated plainly - including when it is
              below zero, because that is the real figure. */}
          <strong className={net < 0 ? styles.negative : undefined}>Balance: {signed(net)} points</strong>
          {' · '}
          {num(earned)} earned
          {reward.penalty_points ? ` · ${num(reward.penalty_points)} deducted` : ''}
          {reward.redeemed_points ? ` · ${num(reward.redeemed_points)} redeemed` : ''}
          {'. '}
          {done
            ? redeemable > 0
              ? `All 30 tasks confirmed. ${num(redeemable)} points are ready for an FSP admin to apply as a discount.`
              : 'All 30 tasks confirmed. Your points have been applied in full.'
            : reward.pending_points
              ? `${num(reward.pending_points)} points are earned but not yet confirmed. Reach task ${reward.next_milestone ?? 30} to confirm them.`
              : `Reach task ${reward.next_milestone ?? 10} to confirm your next ${num(POINTS_BLOCKS.find(b => b.milestone === (reward.next_milestone ?? 10))?.points ?? 500)} points.`}
        </p>
      </div>

      <Deduction reward={reward} />

      <PointsLadder reward={reward} />

      {/* ---- badges ---- */}
      <section className={styles.badgeCard} aria-label="Your badges">
        <h3><Award size={15} />Badges<span>{earnedBadges} of {growth.badges.length} earned</span></h3>
        <div className={styles.badges}>
          {growth.badges.map(badge => {
            const Icon = BADGE_ICON[badge.icon] ?? Award;
            return <div key={badge.name} className={badge.earned ? styles.badgeEarned : styles.badgeLocked}>
              <span className={styles.badgeMedal}>
                <Icon size={22} />
                {!badge.earned && <span className={styles.badgeLock}><LockKeyhole size={9} /></span>}
              </span>
              <strong>{badge.name}</strong>
              <small>{badge.earned ? 'Earned' : badge.description}</small>
            </div>;
          })}
        </div>
      </section>

      {/* ---- milestone rail ---- */}
      <section className={styles.milestoneCard} aria-label="Challenge milestones">
        <h3><Target size={15} />Your journey</h3>
        <JourneyTrail completed={reward.completed_tasks} marks={MILESTONES} />
      </section>

      {/* ---- streak ---- */}
      <section className={styles.streakCard} aria-label="Your learning streak">
        <div className={styles.streakSummary}>
          <span className={styles.flame}><Flame size={22} /></span>
          <div>
            <h3>Your streak</h3>
            <strong>{streak.current} <span>{streak.current === 1 ? 'day' : 'days'}</span></strong>
            <p>Best: {streak.best} {streak.best === 1 ? 'day' : 'days'} · {streak.activeDays} learning days</p>
          </div>
        </div>
        <div className={styles.streakWeek}>
          {streak.week.map(day => <div key={day.date}>
            <span>{day.label}</span>
            <span
              className={day.complete ? styles.streakDone : styles.streakEmpty}
              aria-label={`Learning day ${day.date}: ${day.complete ? 'task completed' : 'no completed task'}`}
            >{day.complete ? <Check size={13} /> : <span>·</span>}</span>
          </div>)}
        </div>
        <p className={styles.streakNote}>A task a day protects your points: a day that ends with nothing saved deducts {PENALTY_PER_MISSED_DAY}. Your best streak and confirmed points stay saved.</p>
      </section>

      {/* ---- 40-day calendar ---- */}
      {reward.window_open && <details className={styles.calendarDetails}>
        <summary>
          <span className={styles.calendarIcon}><CalendarDays size={18} /></span>
          <span>
            <strong>40-day calendar</strong>
            <span>Each empty day that passes deducts {PENALTY_PER_MISSED_DAY} points</span>
          </span>
          <span className={styles.summaryAction}>View<ArrowRight size={14} /></span>
        </summary>
        <div className={styles.calendarBody}>
          <div className={styles.calendar}>
            {days.map(day => <div
              key={day.day}
              className={[styles.day, day.complete ? styles.done : '', day.today ? styles.today : '', day.past && !day.complete ? styles.missed : ''].filter(Boolean).join(' ')}
              aria-label={`Day ${day.day}, ${day.date}${day.complete ? ', task completed' : day.past ? `, no task completed, ${PENALTY_PER_MISSED_DAY} points deducted` : ''}`}
              aria-current={day.today ? 'date' : undefined}
            >
              <span>{day.day}</span>
              <small>{day.date.slice(8)}/{day.date.slice(5, 7)}</small>
              {day.complete && <Check size={12} />}
            </div>)}
          </div>
          <div className={styles.legend}>
            <span>Tick: task saved</span>
            <span>Outlined: today</span>
            <span>Grey: a past day with nothing saved</span>
          </div>
        </div>
      </details>}

      <p className={styles.footnote}>
        <ShieldCheck size={15} />
        <span>Points are confirmed at task 10, 20 and 30, and become redeemable once all 30 are complete. An FSP admin applies your discount manually.
          {reward.redeemed_points > 0 ? ` ${num(reward.redeemed_points)} points already used.` : ''}
        </span>
      </p>
    </div>;
  })}</div>;
}
