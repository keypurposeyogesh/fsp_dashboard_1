"use client";
import { useRef, useState } from 'react';
import { CheckCircle2, Users } from 'lucide-react';
import { taskPoints } from '@/lib/challenge-points';
import styles from './TaskCompletionForm.module.css';

export interface CompletionReflection { reflection:string; share:boolean }
/**
 * dayNumber decides what this task is worth: 50 for days 1-20 and 100 for
 * 21-30 (028_challenge_points_v2.sql). The figure is quoted from the shared
 * schedule rather than written into the copy, so the button cannot promise
 * points the database will not award.
 */
export function TaskCompletionForm({busy,dayNumber,onSubmit}:{busy:boolean;dayNumber:number;onSubmit:(value:CompletionReflection)=>Promise<boolean>}) {
  const points=taskPoints(dayNumber);
  const [reflection,setReflection]=useState('');
  const [share,setShare]=useState(true);
  const [error,setError]=useState('');
  const submitting=useRef(false);
  async function submit(event:React.FormEvent) {
    event.preventDefault();
    if(busy||submitting.current)return;
    if(reflection.trim().length<20||reflection.trim().length>2000){setError('Please explain how you completed this task in 20 to 2,000 characters.');return;}
    submitting.current=true;setError('');
    try {await onSubmit({reflection:reflection.trim(),share});}
    finally{submitting.current=false;}
  }
  return <form className={styles.form} onSubmit={submit}><fieldset disabled={busy}><legend><CheckCircle2 size={16}/>Explain your task, then mark done</legend><p className={styles.hint}>One explanation saves your task and its {points} points together.</p>
    <label>Explain how you completed this task<textarea required minLength={20} maxLength={2000} rows={3} value={reflection} onChange={event=>setReflection(event.target.value)} placeholder="Briefly explain what you did to complete this task."/><span>{reflection.trim().length}/2,000 · at least 20 characters</span></label>
    <label className={styles.share}><input type="checkbox" checked={share} onChange={event=>setShare(event.target.checked)}/><span><strong><Users size={14}/>Share in Community</strong><span>All signed-in FSP members can see your name, task, and your task explanation. Avoid private or sensitive details. Uncheck to keep them visible only to you and admins.</span></span></label>
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    <button type="submit" disabled={busy}>{busy?'Saving task explanation...':share?`Mark done & share +${points} points`:`Mark done privately +${points} points`}</button><small>No duplicate points for repeat submissions. Points are confirmed at task 10, 20 and 30.</small>
  </fieldset></form>;
}
