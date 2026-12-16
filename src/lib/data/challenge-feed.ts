import { createClient } from '@/lib/supabase/client';
import { unwrap } from './errors';
import { getChallengeCommunityDigest, getTaskReflections, type TaskReflection } from './challenge-community';
import { getMyChallengeRewards } from './challenge-rewards';
import type { ChallengeReward } from '@/lib/challenge-calendar';

/** One day of the plan, with its full instructions. */
export interface FeedTask { id: string; day_number: number; title: string; instructions: string }

/** What the community holds under one day, in the little the feed needs. */
export interface DayActivity { shared: number; latest_author: string | null; latest_at: string | null }

export interface ChallengeFeed {
  enrollment_id: string | null;
  tasks: FeedTask[];
  /** Task ids this member has saved. */
  done: Set<string>;
  reward: ChallengeReward | null;
  activity: Map<number, DayActivity>;
  mine: Map<number, TaskReflection>;
}

const CODE = 'FSP-30DC';

/**
 * Everything the task feed shows, in one load.
 *
 * The feed is one post per day of the challenge, so it needs the plan, what
 * this member has saved, and what the group has written under each day. The
 * community read asks for a single post per day on purpose: all the feed
 * shows is the count and who wrote last, and asking for five posts a day
 * would pull ninety reflections in full to render thirty names.
 */
export async function getChallengeFeed(memberId?: string): Promise<ChallengeFeed> {
  const db = createClient();
  const empty: ChallengeFeed = {
    enrollment_id: null, tasks: [], done: new Set(), reward: null, activity: new Map(), mine: new Map(),
  };
  if (!memberId) return empty;

  const enrolled = unwrap(await db
    .from('offering_enrollments')
    .select('id, offering_id, status, offerings!inner(code)')
    .eq('member_id', memberId)
    .eq('status', 'active')
    .eq('offerings.code', CODE)
    .limit(1), 'feed.enrollment') as { id: string; offering_id: string }[] | null;

  const enrollment = enrolled?.[0];
  if (!enrollment) return empty;

  const [tasks, completions, rewards, digest, mine] = await Promise.all([
    db.from('offering_daily_tasks')
      .select('id, day_number, title, instructions')
      .eq('offering_id', enrollment.offering_id)
      .order('day_number'),
    db.from('offering_task_completions').select('task_id').eq('enrollment_id', enrollment.id),
    getMyChallengeRewards(memberId),
    /* The community may not be set up yet; the feed still works without it. */
    getChallengeCommunityDigest(30, null, 1).catch(() => []),
    getTaskReflections(enrollment.id).catch(() => [] as TaskReflection[]),
  ]);

  return {
    enrollment_id: enrollment.id,
    tasks: (unwrap(tasks, 'feed.tasks') ?? []) as FeedTask[],
    done: new Set(((unwrap(completions, 'feed.completions') ?? []) as { task_id: string }[]).map(row => row.task_id)),
    reward: rewards[0] ?? null,
    activity: new Map(digest.map(day => [day.day_number, {
      shared: day.day_total,
      latest_author: day.posts[0]?.author_name ?? null,
      latest_at: day.posts[0]?.created_at ?? null,
    }])),
    mine: new Map(mine.map(row => [row.day_number, row])),
  };
}

/** Saves a task and its explanation together. Returns the saved task id. */
export async function saveChallengeTask(
  enrollmentId: string, taskId: string, reflection: string, share: boolean,
): Promise<string> {
  const result = unwrap(await createClient().rpc('complete_daily_task', {
    p_enrollment_id: enrollmentId, p_task_id: taskId, p_reflection: reflection, p_share: share,
  }), 'feed.save') as { task_id?: string } | null;
  if (result?.task_id !== taskId) throw new Error('Progress could not be confirmed. Please refresh.');
  return taskId;
}
