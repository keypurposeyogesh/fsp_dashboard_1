const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
function load(path,deps={}){const mod={exports:{}};const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;new Function('require','module','exports',code)(name=>name in deps?deps[name]:require(name),mod,mod.exports);return mod.exports;}
const points=load('src/lib/challenge-points.ts');
const overview=load('src/lib/data/challenge-points.ts',{'@/lib/supabase/client':{createClient(){throw new Error('no network in this test');}},'./errors':{unwrap:value=>value}});

/**
 * The staged points model, mirrored from 028_challenge_points_v2.sql. The SQL
 * is the authority (tests/challenge-points-sql.cjs proves it against a real
 * Postgres); these tests pin the shared arithmetic the UI explains it with.
 */
test('the earning rate is 50 a task for the first twenty and 100 for the last ten',()=>{
 for(let day=1;day<=20;day++) assert.equal(points.taskPoints(day),50,`day ${day}`);
 for(let day=21;day<=30;day++) assert.equal(points.taskPoints(day),100,`day ${day}`);
 for(const day of [0,-1,31,99,1.5,NaN]) assert.equal(points.taskPoints(day),0,String(day));
 assert.equal(points.MAX_POINTS,2000);
 assert.equal(points.earnedPoints(30),points.MAX_POINTS);
});

test('points accumulate exactly as the blocks promise',()=>{
 assert.equal(points.earnedPoints(0),0);
 assert.equal(points.earnedPoints(1),50);
 assert.equal(points.earnedPoints(10),500);
 assert.equal(points.earnedPoints(20),1000);
 assert.equal(points.earnedPoints(21),1100);
 assert.equal(points.earnedPoints(30),2000);
 // Counts outside 0-30 are clamped rather than extrapolated.
 assert.equal(points.earnedPoints(45),2000);
 assert.equal(points.earnedPoints(-5),0);
});

test('confirmation happens only at ten, twenty and thirty tasks',()=>{
 for(const [done,confirmed] of [[0,0],[1,0],[9,0],[10,500],[11,500],[19,500],[20,1000],[29,1000],[30,2000]]){
  assert.equal(points.confirmedPoints(done),confirmed,`after ${done}`);
 }
 for(const [done,next] of [[0,10],[9,10],[10,20],[19,20],[20,30],[29,30],[30,null]]){
  assert.equal(points.nextMilestone(done),next,`after ${done}`);
 }
});

test('points earned past a milestone are pending, never silently confirmed',()=>{
 const fifteen=points.pointsSummary(15);
 assert.equal(fifteen.earned,750);
 assert.equal(fifteen.confirmed,500);
 assert.equal(fifteen.pending,250);
 assert.equal(fifteen.nextMilestone,20);
 const twenty=points.pointsSummary(20);
 assert.equal(twenty.pending,0,'reaching the milestone converts pending into confirmed');
 assert.equal(twenty.confirmed,1000);
});

test('each missed day costs 50 points and the balance may go below zero',()=>{
 assert.equal(points.PENALTY_PER_MISSED_DAY,50);
 const stopped=points.pointsSummary(2,10);
 assert.equal(stopped.earned,100);
 assert.equal(stopped.penalty,500);
 assert.equal(stopped.net,-400,'the net balance is not floored');
 // Confirmed milestones survive the deduction.
 const held=points.pointsSummary(10,20);
 assert.equal(held.confirmed,500,'a confirmed milestone is never taken away');
 assert.equal(held.net,-500);
 assert.equal(held.redeemable,0);
});

test('redemption opens only at thirty tasks and never goes negative',()=>{
 for(const done of [0,9,10,19,20,29]) assert.equal(points.pointsSummary(done).redeemable,0,`after ${done}`);
 assert.equal(points.pointsSummary(30).redeemable,2000);
 assert.equal(points.pointsSummary(30,5).redeemable,1750,'deductions reduce the redeemable balance');
 assert.equal(points.pointsSummary(30,5,1750).redeemable,0,'redeeming it all leaves nothing');
 assert.equal(points.pointsSummary(30,100).redeemable,0,'a huge deduction floors redemption at zero, not below');
 assert.equal(points.pointsSummary(30,100).net,-3000,'while the net balance still shows the real figure');
});

test('a summary adds up: earned minus deductions minus redemptions',()=>{
 const summary=points.pointsSummary(30,4,600);
 assert.equal(summary.earned,2000);
 assert.equal(summary.penalty,200);
 assert.equal(summary.redeemed,600);
 assert.equal(summary.net,2000-200-600);
 assert.equal(summary.redeemable,2000-200-600);
 assert.equal(summary.completedTasks,30);
});

test('blocks report their own progress, so each stage can be shown separately',()=>{
 assert.deepEqual(points.blocksFor(0).map(b=>[b.milestone,b.completed,b.confirmed]),[[10,0,false],[20,0,false],[30,0,false]]);
 assert.deepEqual(points.blocksFor(10).map(b=>[b.milestone,b.completed,b.confirmed]),[[10,10,true],[20,0,false],[30,0,false]]);
 assert.deepEqual(points.blocksFor(25).map(b=>[b.milestone,b.completed,b.confirmed]),[[10,10,true],[20,10,true],[30,5,false]]);
 assert.deepEqual(points.blocksFor(30).map(b=>[b.milestone,b.completed,b.confirmed]),[[10,10,true],[20,10,true],[30,10,true]]);
 for(const block of points.blocksFor(30)) assert.equal(block.completed*block.per_task,block.points,`block ${block.milestone}`);
});

test('the rules on screen match the arithmetic behind them',()=>{
 assert.match(points.milestoneRule(10),/50 points each.*confirms 500/);
 assert.match(points.milestoneRule(20),/50 points each.*1,000/);
 assert.match(points.milestoneRule(30),/100 points each.*2,000.*redemption/);
 assert.match(points.PENALTY_RULE,/50 points/);
 assert.match(points.PENALTY_RULE,/Today never counts against you/);
 assert.equal(points.WINDOW_DAYS,40);
});

// --- the admin overview helpers -------------------------------------------

const row=(name,extra={})=>{
 const summary=points.pointsSummary(extra.done ?? 0,extra.missed ?? 0,extra.redeemed ?? 0);
 return {
  enrollment_id:`e-${name}`,member_id:`m-${name}`,member_number:extra.member_number ?? null,
  name,email:`${name.toLowerCase().replace(/\s+/g,'.')}@example.test`,is_active:true,
  offering_title:'30 Day Challenge',last_task_at:extra.last_task_at ?? null,profile_complete:true,
  completed_tasks:summary.completedTasks,earned_points:summary.earned,confirmed_points:summary.confirmed,
  pending_points:summary.pending,missed_days:summary.missedDays,penalty_points:summary.penalty,
  net_points:summary.net,redeemed_points:summary.redeemed,redeemable_points:summary.redeemable,
 };
};
const ROWS=[
 row('Asha',{done:30,last_task_at:'2026-12-01T10:00:00Z'}),
 row('Bala',{done:15,missed:2,last_task_at:'2026-11-28T10:00:00Z'}),
 row('Chitra',{done:30,missed:4,redeemed:1800,member_number:'FSP-0003'}),
 row('Deepa',{done:0,missed:12}),
];

test('totals summarize the cohort without double counting a member',()=>{
 const totals=overview.pointsTotals(ROWS);
 assert.equal(totals.members,4);
 assert.equal(totals.tasksCompleted,75);
 assert.equal(totals.earned,2000+750+2000+0);
 assert.equal(totals.confirmed,2000+500+2000+0);
 assert.equal(totals.penalty,0+100+200+600);
 assert.equal(totals.redeemed,1800);
 assert.equal(totals.finished,2);
 assert.equal(totals.negative,1,'only the member who stopped is below zero');
 // The same member on two challenges counts once as a person.
 const twice=[...ROWS,{...ROWS[0],enrollment_id:'e-Asha-2'}];
 assert.equal(overview.pointsTotals(twice).members,4);
 assert.equal(overview.pointsTotals([]).members,0);
});

test('search matches name, email and member number',()=>{
 assert.deepEqual(overview.filterPoints(ROWS,{search:'asha'}).map(r=>r.name),['Asha']);
 assert.deepEqual(overview.filterPoints(ROWS,{search:'BALA@'}).map(r=>r.name),['Bala']);
 assert.deepEqual(overview.filterPoints(ROWS,{search:'FSP-0003'}).map(r=>r.name),['Chitra']);
 assert.equal(overview.filterPoints(ROWS,{search:'nobody'}).length,0);
 assert.equal(overview.filterPoints(ROWS,{search:'   '}).length,4,'a blank search filters nothing');
});

test('each stage filter selects the members an admin would follow up',()=>{
 const names=stage=>overview.filterPoints(ROWS,{stage}).map(r=>r.name).sort();
 assert.deepEqual(names('redeemable'),['Asha'],'Chitra redeemed hers already');
 assert.deepEqual(names('completed'),['Asha','Chitra']);
 assert.deepEqual(names('confirmed'),['Bala'],'confirmed but still working');
 assert.deepEqual(names('behind'),['Deepa']);
 assert.deepEqual(names('not_started'),['Deepa']);
 assert.equal(overview.filterPoints(ROWS,{stage:''}).length,4);
});

test('sorting puts the right member first for each question being asked',()=>{
 const first=sort=>overview.filterPoints(ROWS,{sort})[0].name;
 assert.equal(first('net'),'Asha');
 assert.equal(first('earned'),'Asha');
 assert.equal(first('redeemable'),'Asha');
 assert.equal(first('tasks'),'Asha');
 assert.equal(first('name'),'Asha');
 assert.equal(first('recent'),'Asha');
 assert.equal(overview.filterPoints(ROWS,{sort:'net'}).at(-1).name,'Deepa');
 assert.equal(overview.filterPoints(ROWS,{sort:'name'}).at(-1).name,'Deepa');
 // Members who have done nothing sort last by recency, not first.
 assert.equal(overview.filterPoints(ROWS,{sort:'recent'}).at(-1).last_task_at,null);
 // Sorting never drops or duplicates a row.
 assert.equal(overview.filterPoints(ROWS,{sort:'tasks'}).length,ROWS.length);
});

test('the export carries every figure and survives a comma in a name',()=>{
 const csv=overview.pointsCsv([row('Nair, Asha R',{done:30,missed:4,redeemed:1800})]);
 const [header,line]=csv.split('\r\n');
 assert.match(header,/^"Member","Email"/);
 assert.match(header,/"Net balance"/);
 assert.match(line,/^"Nair, Asha R"/,'a quoted field keeps the comma inside one column');
 assert.equal(line.split('","').length,header.split('","').length,'every column is filled');
 assert.match(line,/"30\/30"/);
 assert.match(line,/"2000"/);
 assert.match(line,/"200"/);
 // A double quote in a name is escaped, not left to break the row.
 assert.match(overview.pointsCsv([row('A "B" C')]),/"A ""B"" C"/);
});
