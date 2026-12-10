/**
 * The staged challenge points model, mirrored from
 * database/migrations/028_challenge_points_v2.sql.
 *
 * The database is the only authority on a member's balance: every figure the
 * UI shows comes from get_challenge_rewards(). These functions exist so the
 * rules can be *explained* on screen, and so the same arithmetic can be tested
 * without a database (tests/challenge-points.cjs).
 */

export const TOTAL_TASKS = 30;
export const PENALTY_PER_MISSED_DAY = 50;
export const WINDOW_DAYS = 40;

export interface PointsBlock {
  /** The task count that confirms this block. */
  milestone: 10 | 20 | 30;
  from: number;
  to: number;
  per_task: number;
  /** Points the whole block is worth. */
  points: number;
  /** Tasks finished inside this block. */
  completed: number;
  confirmed: boolean;
}

export const POINTS_BLOCKS: readonly Omit<PointsBlock, 'completed' | 'confirmed'>[] = [
  { milestone: 10, from: 1, to: 10, per_task: 50, points: 500 },
  { milestone: 20, from: 11, to: 20, per_task: 50, points: 500 },
  { milestone: 30, from: 21, to: 30, per_task: 100, points: 1000 },
] as const;

export const MAX_POINTS = POINTS_BLOCKS.reduce((sum, block) => sum + block.points, 0); // 2,000

/** Points for one task day. */
export function taskPoints(day: number): number {
  if (!Number.isInteger(day)) return 0;
  if (day >= 1 && day <= 20) return 50;
  if (day >= 21 && day <= 30) return 100;
  return 0;
}

/** Cumulative points confirmed at a task count. Tasks are saved in order. */
export function confirmedPoints(completed: number): number {
  const done = clamp(completed);
  if (done >= 30) return 2000;
  if (done >= 20) return 1000;
  if (done >= 10) return 500;
  return 0;
}

/** Points earned so far, including tasks past the last confirmed milestone. */
export function earnedPoints(completed: number): number {
  let total = 0;
  for (let day = 1; day <= clamp(completed); day++) total += taskPoints(day);
  return total;
}

/** The task count that confirms the next block, or null once all 30 are done. */
export function nextMilestone(completed: number): 10 | 20 | 30 | null {
  const done = clamp(completed);
  return POINTS_BLOCKS.find(block => done < block.milestone)?.milestone ?? null;
}

export function blocksFor(completed: number): PointsBlock[] {
  const done = clamp(completed);
  return POINTS_BLOCKS.map(block => ({
    ...block,
    completed: Math.min(block.to - block.from + 1, Math.max(0, done - (block.from - 1))),
    confirmed: done >= block.milestone,
  }));
}

export interface PointsSummary {
  completedTasks: number;
  earned: number;
  confirmed: number;
  /** Earned but not yet confirmed by a milestone. */
  pending: number;
  missedDays: number;
  penalty: number;
  /** Earned minus deductions minus redemptions. May be negative. */
  net: number;
  redeemed: number;
  /** Only ever above zero once all 30 tasks are saved. Never negative. */
  redeemable: number;
  nextMilestone: 10 | 20 | 30 | null;
  blocks: PointsBlock[];
}

/**
 * The whole balance from the three facts the database records: how many tasks
 * are saved, how many days were missed, and how much has been redeemed.
 */
export function pointsSummary(completed: number, missedDays = 0, redeemed = 0): PointsSummary {
  const done = clamp(completed);
  const earned = earnedPoints(done);
  const confirmed = confirmedPoints(done);
  const missed = Math.max(0, Math.trunc(missedDays) || 0);
  const used = Math.max(0, Math.trunc(redeemed) || 0);
  const penalty = missed * PENALTY_PER_MISSED_DAY;
  return {
    completedTasks: done,
    earned,
    confirmed,
    pending: Math.max(0, earned - confirmed),
    missedDays: missed,
    penalty,
    net: earned - penalty - used,
    redeemed: used,
    redeemable: done === TOTAL_TASKS ? Math.max(0, confirmed - penalty - used) : 0,
    nextMilestone: nextMilestone(done),
    blocks: blocksFor(done),
  };
}

/** How the rules read on screen. One sentence per block. */
export function milestoneRule(milestone: 10 | 20 | 30): string {
  if (milestone === 10) return 'Tasks 1-10 earn 50 points each. Finishing task 10 confirms 500 points.';
  if (milestone === 20) return 'Tasks 11-20 earn 50 points each. Finishing task 20 confirms 1,000 points in total.';
  return 'Tasks 21-30 earn 100 points each. Finishing task 30 confirms 2,000 points and opens redemption.';
}

export const PENALTY_RULE =
  `Every day of your ${WINDOW_DAYS}-day window that passes without a saved task deducts ${PENALTY_PER_MISSED_DAY} points. Today never counts against you.`;

function clamp(value: number) {
  return Math.min(TOTAL_TASKS, Math.max(0, Math.trunc(value) || 0));
}
