import { createClient } from '@/lib/supabase/client';
import { unwrap } from './errors';
import type { ChallengeReward } from '@/lib/challenge-calendar';

/**
 * One row per active challenge enrollment, for the admin and super-admin
 * points views: who holds points, and what they have done to earn them.
 *
 * This is a separate RPC from get_challenge_rewards() on purpose. That one is
 * scoped to the caller and only widens for admins; this one is admin-only by
 * contract and carries the member identity the overview needs, so a member
 * screen can never accidentally read the whole cohort.
 */
export interface ChallengePointsRow extends ChallengeReward {
  member_id: string;
  member_number: string | null;
  name: string;
  email: string;
  is_active: boolean;
  offering_title: string;
  last_task_at: string | null;
  profile_complete: boolean;
}

export async function getChallengePointsOverview(): Promise<ChallengePointsRow[]> {
  const rows = unwrap(await createClient().rpc('get_challenge_points_overview'), 'challenge.pointsOverview');
  return (rows ?? []) as ChallengePointsRow[];
}

export interface PointsTotals {
  members: number;
  tasksCompleted: number;
  earned: number;
  confirmed: number;
  penalty: number;
  redeemed: number;
  redeemable: number;
  finished: number;
  negative: number;
}

/** Totals for the summary row. Derived, never stored. */
export function pointsTotals(rows: ChallengePointsRow[]): PointsTotals {
  return rows.reduce<PointsTotals>((totals, row) => ({
    members: totals.members,
    tasksCompleted: totals.tasksCompleted + row.completed_tasks,
    earned: totals.earned + row.earned_points,
    confirmed: totals.confirmed + row.confirmed_points,
    penalty: totals.penalty + row.penalty_points,
    redeemed: totals.redeemed + row.redeemed_points,
    redeemable: totals.redeemable + row.redeemable_points,
    finished: totals.finished + (row.completed_tasks === 30 ? 1 : 0),
    negative: totals.negative + (row.net_points < 0 ? 1 : 0),
  }), { members: new Set(rows.map(row => row.member_id)).size, tasksCompleted: 0, earned: 0, confirmed: 0, penalty: 0, redeemed: 0, redeemable: 0, finished: 0, negative: 0 });
}

export type PointsSort = 'net' | 'earned' | 'redeemable' | 'tasks' | 'name' | 'recent';

/** Filtering and sorting kept out of the component so both can be tested. */
export function filterPoints(
  rows: ChallengePointsRow[],
  { search = '', stage = '', sort = 'net' as PointsSort } = {}
): ChallengePointsRow[] {
  const term = search.trim().toLowerCase();
  const matches = rows.filter(row => {
    if (term && !`${row.name} ${row.email} ${row.member_number ?? ''} ${row.offering_title}`.toLowerCase().includes(term)) return false;
    if (stage === 'redeemable') return row.redeemable_points > 0;
    if (stage === 'completed') return row.completed_tasks === 30;
    if (stage === 'confirmed') return row.confirmed_points > 0 && row.completed_tasks < 30;
    if (stage === 'behind') return row.net_points < 0;
    if (stage === 'not_started') return row.completed_tasks === 0;
    return true;
  });
  const by: Record<PointsSort, (a: ChallengePointsRow, b: ChallengePointsRow) => number> = {
    net: (a, b) => b.net_points - a.net_points,
    earned: (a, b) => b.earned_points - a.earned_points,
    redeemable: (a, b) => b.redeemable_points - a.redeemable_points,
    tasks: (a, b) => b.completed_tasks - a.completed_tasks,
    name: (a, b) => a.name.localeCompare(b.name),
    recent: (a, b) => (b.last_task_at ?? '').localeCompare(a.last_task_at ?? ''),
  };
  return [...matches].sort((a, b) => by[sort](a, b) || a.name.localeCompare(b.name));
}

/** A spreadsheet of the current view. Quoted so names with commas survive. */
export function pointsCsv(rows: ChallengePointsRow[]): string {
  const header = ['Member', 'Email', 'Member number', 'Challenge', 'Tasks completed', 'Points earned', 'Confirmed', 'Missed days', 'Deducted', 'Redeemed', 'Redeemable', 'Net balance', 'Last task (IST)', 'Profile complete'];
  const cell = (value: string | number | boolean | null) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map(row => [
    row.name, row.email, row.member_number ?? '', row.offering_title,
    `${row.completed_tasks}/30`, row.earned_points, row.confirmed_points,
    row.missed_days, row.penalty_points, row.redeemed_points, row.redeemable_points, row.net_points,
    row.last_task_at ? new Date(row.last_task_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '',
    row.profile_complete ? 'Yes' : 'No',
  ].map(cell).join(','));
  return [header.map(cell).join(','), ...lines].join('\r\n');
}
