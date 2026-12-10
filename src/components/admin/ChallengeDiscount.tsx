"use client";
import { useRef, useState } from 'react';
import type { ChallengeReward } from '@/lib/challenge-calendar';
import { recordChallengeDiscount } from '@/lib/data/challenge-rewards';
import { MAX_POINTS, PENALTY_PER_MISSED_DAY } from '@/lib/challenge-points';
import { toDataError } from '@/lib/data/errors';
import { notifyEnrollmentChanged } from '@/lib/enrollment-refresh';

const num = (value: number) => value.toLocaleString('en-IN');
const signed = (value: number) => (value < 0 ? `-${num(Math.abs(value))}` : num(value));
const ist = (value: string | number) => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

/**
 * The staged points balance for one enrollment, and the form that records a
 * discount an admin has already applied elsewhere. Every figure shown here is
 * the server's: the cap comes from redeemable_points, which the database
 * recomputes and checks again when the redemption is saved.
 */
export function ChallengeDiscount({ reward, onSaved }: { reward: ChallengeReward; onSaved:()=>void }) {
  const [points,setPoints]=useState('');
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const request=useRef<string|null>(null);
  const reference=useRef('');
  /* available_points is the legacy alias of redeemable_points; prefer the new
     field but keep the fallback so an un-migrated server still works. */
  const redeemable = reward.redeemable_points ?? reward.available_points ?? 0;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const amount=Number(points);
    if (!Number.isInteger(amount)||amount<1||amount>redeemable||note.trim().length<3) {setError('Enter available points and a unique invoice or discount reference.');return;}
    const signature=`${amount}:${note.trim()}`;
    if(reference.current!==signature){request.current=crypto.randomUUID();reference.current=signature;}
    setBusy(true);setError('');setMessage('');
    try {
      await recordChallengeDiscount(reward.enrollment_id,amount,note.trim(),request.current!);
      setPoints('');setNote('');request.current=null;reference.current='';
      setMessage('Discount usage recorded. Points deducted from the redeemable balance.');
      notifyEnrollmentChanged();onSaved();
    } catch(err){setError(toDataError(err,'admin.challengeDiscount').message);} finally{setBusy(false);}
  }

  return <section className="my-4 space-y-3 rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4" aria-label="Challenge discount points">
    <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
      <strong>{reward.completed_tasks}/30 tasks</strong>
      <span>{num(reward.earned_points)} earned</span>
      <span>{num(reward.confirmed_points ?? 0)} confirmed{reward.pending_points ? ` (+${num(reward.pending_points)} pending)` : ''}</span>
      {reward.penalty_points > 0 && <span className="text-[var(--warning)]">&minus;{num(reward.penalty_points)} for {reward.missed_days} missed {reward.missed_days === 1 ? 'day' : 'days'}</span>}
      <strong>{num(redeemable)} redeemable</strong>
      <span>{num(reward.redeemed_points)} used</span>
      <strong className={reward.net_points < 0 ? 'text-[var(--warning)]' : undefined}>Balance {signed(reward.net_points ?? 0)}</strong>
    </div>
    <p className="text-xs text-[var(--muted)]">
      Deadline: {ist(Date.parse(reward.deadline_at) - 1)} IST. Tasks 1&ndash;20 are worth 50 points each and 21&ndash;30 are worth 100,
      confirmed at task 10, 20 and 30, up to {num(MAX_POINTS)}. Each empty day in the window deducts {PENALTY_PER_MISSED_DAY} points.
      {' '}
      {reward.completed_tasks === 30
        ? `All 30 tasks confirmed, so ${num(redeemable)} points can be applied as a discount.`
        : `Redemption opens after all 30 tasks; confirmed milestones are never taken away.`}
    </p>
    {redeemable>0 && <form onSubmit={submit} className="flex flex-wrap items-end gap-3"><label className="text-xs">Points used<input type="number" min={1} max={redeemable} step={1} required disabled={busy} value={points} onChange={e=>setPoints(e.target.value)} className="mt-1 block w-32 rounded-lg border border-[var(--card-border)] p-2"/></label><label className="flex-1 text-xs">Invoice / discount reference<input required minLength={3} maxLength={1000} disabled={busy} value={note} onChange={e=>setNote(e.target.value)} placeholder="Unique reference for the discount applied" className="mt-1 block w-full min-w-48 rounded-lg border border-[var(--card-border)] p-2"/></label><button type="submit" disabled={busy} className="rounded-lg bg-[var(--brand-navy)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy?'Recording...':'Record applied discount'}</button><p className="w-full text-[10px] text-[var(--muted)]">Apply the discount manually first, then record its points here. This form does not change course prices or convert points to money.</p></form>}
    {error&&<p role="alert" className="text-xs text-red-700">{error}</p>}{message&&<p role="status" className="text-xs text-green-700">{message}</p>}
    {!!reward.confirmations?.length&&<details><summary className="cursor-pointer text-xs font-semibold">Point confirmation history</summary><ul className="mt-2 space-y-2 text-xs">{reward.confirmations.map(item=><li key={item.milestone}>Task {item.milestone} reached - {num(item.points)} points confirmed - {ist(item.confirmed_at)} IST</li>)}</ul></details>}
    {!!reward.redemptions?.length&&<details><summary className="cursor-pointer text-xs font-semibold">Discount usage history</summary><ul className="mt-2 space-y-2 text-xs">{reward.redemptions.map(item=><li key={item.id}>{num(item.points)} points - {item.note} - {ist(item.created_at)} IST</li>)}</ul></details>}
  </section>;
}
