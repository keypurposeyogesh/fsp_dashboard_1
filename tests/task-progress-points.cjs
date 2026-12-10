const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');

/**
 * Management > Task Progress.
 *
 * An admin applies discounts from this screen, so the figure it leads with has
 * to be the one a member can actually spend. Showing the gross total alone let
 * an admin read "500 earned" for someone whose missed days had taken them to
 * 250 - or below zero.
 */
function load(path,deps={}){
 const mod={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 new Function('require','module','exports',code)(name=>name in deps?deps[name]:name.endsWith('.css')?{__esModule:true,default:new Proxy({},{get:(_,k)=>typeof k==='string'?k:undefined})}:require(name),mod,mod.exports);
 return mod.exports;
}

/** Anything the page renders but does not decide is a passthrough. */
const passthrough=new Proxy({},{get:()=>function Stub(props){
 return React.createElement('div',null,props&&props.children);
},has:()=>true});

function row(name,reward,extra={}){
 return {
  id:'e-'+name, member_id:'m-'+name, offering_id:'o', name, email:`${name}@example.com`,
  offerings:{title:'FSP 30 Days Challenge'},
  completed:reward?reward.completed_tasks:0, total:30,
  percent:reward?Math.round(reward.completed_tasks/30*100):0,
  latest:'2026-12-03T10:46:00+05:30', status:'in_progress', days:[], reward, ...extra,
 };
}

function render(rows){
 const page=load('src/app/admin/task-progress/page.tsx',{
  '@/lib/useAsync':{useAsync:()=>({data:rows,error:null,loading:false,reload(){}})},
  '@/lib/enrollment-refresh':{useEnrollmentRefresh(){}},
  '@/lib/data/task-progress':{getAdminTaskProgress(){}},
  '@/lib/challenge-calendar':{},
  '@/components/ui/States':passthrough,
  '@/components/admin/TaskReflections':passthrough,
  '@/components/admin/ChallengeDiscount':passthrough,
  'next/link':{__esModule:true,default:({children})=>React.createElement('a',null,children)},
  react:{...React,useState:v=>[v,()=>{}]},
 });
 return renderToStaticMarkup(React.createElement(page.default));
}

/** 5 tasks earn 250; three missed days take 150 away, leaving 100. */
const deducted={completed_tasks:5,earned_points:250,confirmed_points:0,missed_days:3,
 penalty_points:150,net_points:100,redeemed_points:0,redeemable_points:0};

test('the balance a member actually holds leads the line',()=>{
 const html=render([row('Yogesh waran',deducted)]);
 assert.match(html,/100 points/,'the net balance must be shown');
 assert.match(html,/250 earned/,'and the total earned, so the balance can be checked');
 assert.match(html,/-150 missed days/,'the deduction must be visible, not implied by the gap');
 assert.ok(html.indexOf('100 points')<html.indexOf('250 earned'),
  'the spendable figure comes first: it is the one an admin acts on');
});

test('a member whose deductions took them below zero is not shown as positive',()=>{
 const html=render([row('Venkat Prakash',
  {completed_tasks:1,earned_points:50,confirmed_points:0,missed_days:6,
   penalty_points:300,net_points:-250,redeemed_points:0,redeemable_points:0})]);
 assert.match(html,/-250 points/,'a negative balance is the real figure');
 assert.doesNotMatch(html,/>250 points/,'it must never read as if they held 250');
});

test('points already redeemed are taken off the balance and named',()=>{
 const html=render([row('Sai language institute',
  {completed_tasks:30,earned_points:2000,confirmed_points:2000,missed_days:0,
   penalty_points:0,net_points:1500,redeemed_points:500,redeemable_points:1500})]);
 assert.match(html,/1,500 points/);
 assert.match(html,/-500 redeemed/);
 assert.match(html,/1,500 redeemable/);
});

test('the totals across members are the balance, not the gross',()=>{
 const html=render([row('a',deducted),row('b',deducted)]);
 const stats=html.slice(0,html.indexOf('Search member'));
 assert.match(stats,/200/,'two members holding 100 each is 200 held');
 assert.match(stats,/Points held/);
 assert.match(stats,/-300/,'the deductions are totalled too');
 assert.match(stats,/Deducted for missed days/);
});

test('a member with no reward row still shows their task progress',()=>{
 const html=render([row('Karunai Prakash',null,{completed:0,percent:0})]);
 assert.match(html,/0 \/ 30 tasks/);
 assert.doesNotMatch(html,/points ·/,'no balance may be invented where there is no reward row');
});
