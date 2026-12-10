const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
function load(path,deps={}){const mod={exports:{}};const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;new Function('require','module','exports',code)(name=>name in deps?deps[name]:name.endsWith('.css')?{}:require(name),mod,mod.exports);return mod.exports;}
const points=load('src/lib/challenge-points.ts');
const calendar=load('src/lib/challenge-calendar.ts',{'./challenge-points':points});
const gamification=load('src/lib/gamification.ts');
const graphics=load('src/components/member/ChallengeGraphics.tsx',{react:{...React,useEffect(){}}});

/** A reward row as 028_challenge_points_v2.sql returns it, for `done` tasks. */
function reward(done,extra={}){
 const summary=points.pointsSummary(done,extra.missed_days ?? 0,extra.redeemed_points ?? 0);
 return {
  enrollment_id:'e',
  started_at:'2026-11-14T12:00:00+05:30',
  deadline_at:'2026-12-24T00:00:00+05:30',
  server_now:'2026-11-17T12:00:00+05:30',
  completed_tasks:summary.completedTasks,
  earned_points:summary.earned,
  confirmed_points:summary.confirmed,
  pending_points:summary.pending,
  missed_days:summary.missedDays,
  penalty_points:summary.penalty,
  net_points:summary.net,
  redeemed_points:summary.redeemed,
  redeemable_points:summary.redeemable,
  available_points:summary.redeemable,
  eligible_points:summary.redeemable,
  next_milestone:summary.nextMilestone,
  blocks:summary.blocks,
  on_time:false,
  window_open:true,
  completed_at:null,
  completion_dates:['2026-11-14T12:00:00+05:30'],
  ...extra,
 };
}
function render(row,error){const {ChallengeRewards}=load('src/components/member/ChallengeRewards.tsx',{'@/lib/useAsync':{useAsync:()=>({data:row?[row]:[],error,loading:false,reload(){}})},'@/lib/enrollment-refresh':{useEnrollmentRefresh(){}},'@/lib/data/challenge-rewards':{},'@/lib/challenge-calendar':calendar,'@/lib/challenge-points':points,'@/lib/gamification':gamification,'./ChallengeGraphics':graphics,react:{...React,useEffect(){}}});return renderToStaticMarkup(React.createElement(ChallengeRewards));}

test('open challenge shows all 40 calendar days and no fake redeemable balance',()=>{
 const html=render(reward(1));
 assert.equal((html.match(/aria-label="Day /g)||[]).length,40);
 assert.match(html,/Redeemable now/);
 // One task is 50 points under the staged model, and nothing is redeemable yet.
 assert.match(html,/50/);
 assert.match(html,/Reach task 10 to confirm/);
});

test('the earning rules are stated, not just scored',()=>{
 const html=render(reward(1));
 assert.match(html,/Tasks 1–10 · 50 points each/);
 assert.match(html,/Tasks 11–20 · 50 points each/);
 assert.match(html,/Tasks 21–30 · 100 points each/);
 assert.match(html,/2,000 confirmed|0 of 2,000 confirmed/);
});

test('ten tasks confirm 500 points that are not yet redeemable',()=>{
 const html=render(reward(10));
 assert.match(html,/Confirmed points/);
 assert.match(html,/500/);
 assert.match(html,/Reach task 20 to confirm/);
 assert.match(html,/confirmed/);
});

test('points past a milestone are shown as pending, not as redeemable',()=>{
 const html=render(reward(15));
 assert.match(html,/750 earned/);
 assert.match(html,/250 points are earned but not yet confirmed/);
 assert.match(html,/Reach task 20 to confirm them/);
});

test('finishing all 30 tasks unlocks the full 2,000 points for redemption',()=>{
 const html=render(reward(30,{on_time:true,window_open:false,completed_at:'2026-12-01T12:00:00+05:30'}));
 assert.doesNotMatch(html,/aria-label="Day /);
 assert.match(html,/2,000/);
 assert.match(html,/All 30 tasks confirmed/);
 assert.match(html,/40-day window ended/);
 assert.match(html,/your points are now redeemable/);
});

test('missed days are shown as a real deduction with the day count',()=>{
 const html=render(reward(10,{missed_days:3}));
 assert.match(html,/3 missed days/);
 assert.match(html,/−150 points/);
 assert.match(html,/150 deducted/);
 assert.match(html,/Balance: 350 points/);
});

test('a negative balance is shown honestly rather than floored at zero',()=>{
 const html=render(reward(2,{missed_days:10}));
 assert.match(html,/Balance: -400 points/);
 assert.match(html,/10 missed days/);
 // The deduction never erases progress already made.
 assert.match(html,/confirmed milestones are never taken away/);
});

test('deductions reduce what can be redeemed after all 30 tasks',()=>{
 const html=render(reward(30,{missed_days:5,window_open:false}));
 assert.match(html,/1,750 points are ready/);
 assert.match(html,/250 deducted/);
});

test('no deduction notice appears when nothing has been missed',()=>{
 const html=render(reward(10));
 assert.doesNotMatch(html,/missed day/);
 assert.doesNotMatch(html,/points deducted for missed days/i);
});

test('missing migration shows setup message without inventing balances',()=>{
 const html=render(null,{kind:'unavailable'});
 assert.match(html,/setup is pending/);
 assert.doesNotMatch(html,/Redeemable points/);
});

test('milestone messaging advances using saved task counts',()=>{
 assert.match(render(reward(3)),/7 more tasks to unlock first 500 confirmed/);
 assert.match(render(reward(10)),/10 more tasks to unlock 1,000 confirmed/);
 assert.match(render(reward(20)),/10 more tasks to unlock redemption unlocked/);
 assert.match(render(reward(30)),/All four milestones unlocked/);
});

test('a member without challenge access sees a plain notice, not the board',()=>{
 const html=render(null);
 assert.match(html,/Your 30-task challenge hasn/,'say plainly that it has not started');
 assert.match(html,/once FSP approves your enrolment in/);
 /* None of the game may appear before they are in it. */
 assert.doesNotMatch(html,/point completion reward/,'no trophy for a challenge they have not joined');
 assert.doesNotMatch(html,/aria-label="Your badges"/);
 assert.doesNotMatch(html,/aria-label="Challenge milestones"/);
 assert.doesNotMatch(html,/How your points add up/);
 assert.doesNotMatch(html,/Tasks done|Points you have|Confirmed points|Redeemable now/);
 assert.doesNotMatch(html,/aria-label="Day /);
});

test('no screen quotes the retired flat rate or the old on-time split',()=>{
 for(const html of [render(null),render(reward(1)),render(reward(30,{on_time:true,window_open:false}))]){
  assert.doesNotMatch(html,/3,000/);
  assert.doesNotMatch(html,/1,500/);
  assert.doesNotMatch(html,/100 points per task/);
 }
});

test('a part-finished block shows the points held now, not the block total',()=>{
 /* Five tasks in, the first block is worth 250 to this member. Showing 500
    there reads as "you have 500", which they do not. */
 const html=render(reward(5));
 assert.match(html,/250<span>\/500<\/span>/,'the first block must show 250 of 500');
 assert.match(html,/0<span>\/500<\/span>/,'the untouched 11-20 block must show 0 of 500');
 assert.match(html,/0<span>\/1,000<\/span>/,'the untouched 21-30 block must show 0 of 1,000');
 assert.match(html,/not confirmed yet/,'the 250 must be marked unconfirmed');
 assert.match(html,/The 250 points you hold here stay unconfirmed until then/);
 assert.doesNotMatch(html,/>to confirm</,'"to confirm" overstated what the block was worth');
});

test('a confirmed block shows its full value as confirmed',()=>{
 const html=render(reward(12));
 assert.match(html,/500<span>\/500<\/span>/,'the confirmed block is worth its full 500');
 assert.match(html,/100<span>\/500<\/span>/,'two tasks into the second block is 100');
 assert.match(html,/>confirmed</);
});

test('the headline points tile is the balance held now, not the lifetime total',()=>{
 /* Three tasks earn 150. With two days missed that is 100 deducted, so the
    member holds 50 - and 150 would be a figure they cannot spend. */
 const html=render(reward(3,{missed_days:2}));
 const tile=html.slice(html.indexOf('Points you have')-220,html.indexOf('Points you have'));
 assert.match(tile,/>50</,'the tile must show the net balance');
 assert.doesNotMatch(html,/Points earned<\/span>/,'"Points earned" overstated what the member holds');
 /* The total earned is still stated, on the line that shows the arithmetic. */
 assert.match(html,/150 earned/);
 assert.match(html,/100 deducted/);
});

test('a negative balance is shown on the tile, not hidden behind a zero',()=>{
 const html=render(reward(1,{missed_days:4}));
 const tile=html.slice(html.indexOf('Points you have')-220,html.indexOf('Points you have'));
 assert.match(tile,/>-150</,'50 earned less 200 deducted is -150');
});
