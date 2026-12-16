import { createClient } from '@/lib/supabase/client';
import { unwrap } from './errors';
import type { ChallengeTask } from '@/lib/challenge-plan';

export interface ChallengePost { post_id:string; author_name:string; day_number:number; task_title:string; reflection:string; learning:string|null; created_at:string; can_hide:boolean; day_total:number }
export interface TaskReflection {task_id:string;day_number:number;task_title:string;reflection:string;learning:string|null;shared:boolean;created_at:string}
export type CommunityOrder = 'day' | 'latest';
/** A day in the digest: its newest few reflections, and how many it holds. */
export interface CommunityDayDigest { day_number:number; day_total:number; posts:ChallengePost[] }

/**
 * A run of days, each showing only its newest few reflections.
 *
 * This is the main community page. One busy day can hold more reflections
 * than a screen, so the page shows a little of many days and links each one
 * to its own page rather than letting Day 1 bury Day 2.
 */
export async function getChallengeCommunityDigest(days=10, afterDay?:number|null, perDay=2):Promise<CommunityDayDigest[]> {
  return (unwrap(await createClient().rpc('get_challenge_community_digest',{
    p_days:days, p_after_day:afterDay??null, p_per_day:perDay,
  }),'challenge.digest')??[]) as CommunityDayDigest[];
}
export type CommunityCursor = Pick<ChallengePost,'created_at'|'post_id'|'day_number'>;

/**
 * One page of the community.
 *
 * `order` decides what the page is: 'day' reads Day 1 first and, inside a day,
 * earliest first, so it reads as a journal; 'latest' is the newest-first feed.
 * The cursor carries the day too, because day order pages on
 * (day_number, created_at, id).
 */
export async function getChallengeCommunity(
  limit=20,
  cursor?:CommunityCursor,
  order:CommunityOrder='day',
  day?:number|null,
):Promise<ChallengePost[]> {
  return (unwrap(await createClient().rpc('get_challenge_community',{
    p_limit:limit,
    p_before:cursor?.created_at??null,
    p_before_id:cursor?.post_id??null,
    p_day:day??null,
    p_order:order,
    p_cursor_day:order==='day'?cursor?.day_number??null:null,
  }),'challenge.community')??[]) as ChallengePost[];
}

export async function hideChallengeReflection(postId:string) {
  const result=unwrap(await createClient().rpc('hide_challenge_reflection',{p_post_id:postId}),'challenge.hide');
  if(!result?.success)throw new Error('The reflection could not be hidden. Please refresh.');
}
export async function getTaskReflections(enrollmentId:string):Promise<TaskReflection[]> {
  return (unwrap(await createClient().rpc('get_task_reflections',{p_enrollment_id:enrollmentId}),'challenge.reflections')??[]) as TaskReflection[];
}

/**
 * The 30 tasks of the FSP challenge, by day.
 *
 * Read straight from the plan rather than from the member's own progress, so
 * the calendar can show a locked day's title - what is coming is part of what
 * makes the calendar worth opening. RLS (016) answers this for an admin and
 * for a member enrolled in the offering; anyone else gets an empty list, which
 * the calendar reports rather than showing a blank grid.
 */
export async function getChallengeTaskDays(code = 'FSP-30DC'): Promise<ChallengeTask[]> {
  const rows = unwrap(await createClient()
    .from('offering_daily_tasks')
    .select('day_number, title, offerings!inner(code)')
    .eq('offerings.code', code)
    .order('day_number'), 'challenge.taskDays') ?? [];
  return (rows as { day_number: number; title: string }[])
    .map(row => ({ day_number: row.day_number, title: row.title }));
}
