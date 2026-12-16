import type { ChallengeReward } from './challenge-calendar';
import { indiaDate } from './challenge-calendar';

/** One of the 30 tasks, as the challenge plan stores it. */
export interface ChallengeTask { day_number: number; title: string }

/**
 * What a day is to the member looking at it.
 *
 * 'saved'  - the task is done; it can be read back and the community page for
 *            that day is worth opening.
 * 'open'   - the task waiting to be done. Exactly one day is ever open, because
 *            the tasks are taken in order.
 * 'locked' - not reached yet. Nothing is counted against the member for it.
 */
export type ChallengeDayState = 'saved' | 'open' | 'locked';

export interface ChallengePlanDay {
  day_number: number;
  title: string;
  state: ChallengeDayState;
  /** Reflections the community holds for this day, 0 if none or not loaded. */
  shared: number;
  /** IST date the task was saved, for a 'saved' day. */
  saved_on: string | null;
}

/**
 * The 30 days, each with the state the member is actually in.
 *
 * Deliberately NOT a per-day "missed": a missed day in this challenge is a
 * calendar date that ended with no task saved, not a task number. Tasks are
 * taken in order, so task 5 is never skipped over - the member simply has not
 * reached it. Marking a task red would tell them something untrue about it.
 * The missed days are a count, reported by missedDays() for the summary line.
 */
export function challengePlan(
  tasks: ChallengeTask[],
  reward?: ChallengeReward | null,
  counts?: Map<number, number> | null,
): ChallengePlanDay[] {
  const done = reward?.completed_tasks ?? 0;
  /* completion_dates arrive oldest first, one per saved task. */
  const dates = reward?.completion_dates ?? [];
  const open = reward && reward.window_open ? done + 1 : 0;

  return [...tasks]
    .sort((a, b) => a.day_number - b.day_number)
    .map(task => {
      const n = task.day_number;
      const state: ChallengeDayState = n <= done ? 'saved' : n === open ? 'open' : 'locked';
      const stamp = state === 'saved' ? dates[n - 1] : undefined;
      return {
        day_number: n,
        title: task.title,
        state,
        shared: counts?.get(n) ?? 0,
        saved_on: stamp ? indiaDate(stamp) : null,
      };
    });
}

/** Days of the window that ended with no task saved, and what they cost. */
export function missedDays(reward?: ChallengeReward | null) {
  return { days: reward?.missed_days ?? 0, points: reward?.penalty_points ?? 0 };
}

/** How far through the 30 the member is, for the summary strip. */
export function planSummary(days: ChallengePlanDay[], reward?: ChallengeReward | null) {
  return {
    saved: days.filter(day => day.state === 'saved').length,
    total: days.length,
    shared: days.reduce((sum, day) => sum + day.shared, 0),
    /* The balance held, which is earned minus deductions and redemptions -
       not the lifetime total. */
    points: reward?.net_points ?? reward?.earned_points ?? 0,
    open: days.find(day => day.state === 'open') ?? null,
  };
}

/** A day as the task feed shows it: a post, with what sits under it. */
export interface FeedCard {
  task_id: string;
  day_number: number;
  title: string;
  instructions: string;
  state: ChallengeDayState;
  points: number;
  shared: number;
  latest_author: string | null;
  latest_at: string | null;
  /** This member's own saved explanation, if they have one. */
  mine: string | null;
  shared_mine: boolean;
}

/**
 * The feed, in the order it reads.
 *
 * The task that is yours to do comes first, then the ones you have finished,
 * newest first, then what is still to come. Ordering by latest activity - the
 * way a discussion board does - would put a Day 2 post at the top because
 * somebody wrote under it this morning, which buries the one task the member
 * actually has to do today.
 */
export function challengeFeed(input: {
  tasks: { id: string; day_number: number; title: string; instructions: string }[];
  done: Set<string>;
  activity?: Map<number, { shared: number; latest_author: string | null; latest_at: string | null }> | null;
  mine?: Map<number, { reflection: string; shared: boolean }> | null;
  points: (day: number) => number;
}): FeedCard[] {
  const ordered = [...input.tasks].sort((a, b) => a.day_number - b.day_number);
  const next = ordered.find(task => !input.done.has(task.id));

  const cards = ordered.map(task => {
    const seen = input.activity?.get(task.day_number);
    const own = input.mine?.get(task.day_number);
    return {
      task_id: task.id,
      day_number: task.day_number,
      title: task.title,
      instructions: task.instructions,
      state: (input.done.has(task.id) ? 'saved' : task.id === next?.id ? 'open' : 'locked') as ChallengeDayState,
      points: input.points(task.day_number),
      shared: seen?.shared ?? 0,
      latest_author: seen?.latest_author ?? null,
      latest_at: seen?.latest_at ?? null,
      mine: own?.reflection ?? null,
      shared_mine: own?.shared ?? false,
    };
  });

  const rank = { open: 0, saved: 1, locked: 2 } as const;
  return cards.sort((a, b) => rank[a.state] - rank[b.state]
    /* Saved days read newest first; what is still to come reads in order. */
    || (a.state === 'saved' ? b.day_number - a.day_number : a.day_number - b.day_number));
}

/**
 * "4h ago", as a reader would say it.
 *
 * Rounded down and never more precise than it is sure of: a reflection saved
 * 59 minutes ago is "just now" rather than a minute count that is stale by
 * the time it is read.
 */
export function since(value: string | null | undefined, now: Date = new Date()): string | null {
  if (!value) return null;
  const ms = now.getTime() - new Date(value).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'just now';
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return 'just now';
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  return weeks < 5 ? `${weeks}w ago` : `${Math.floor(days / 30)}mo ago`;
}
