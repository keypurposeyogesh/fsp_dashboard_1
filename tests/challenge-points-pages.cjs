const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),React=require('react'),ts=require('typescript');
const {renderToStaticMarkup}=require('react-dom/server');

function load(path,deps={}){
 const mod={exports:{}};
 new Function('require','exports','module',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText)(
  name=>name in deps?deps[name]:name.endsWith('.css')?{}:require(name),mod.exports,mod);
 return mod.exports;
}

const nav=load('src/components/shell/nav.ts',{'lucide-react':new Proxy({},{get:()=>()=>null})});

/* One row, with every figure an admin is asked about. */
const row=(extra={})=>({
 enrollment_id:'e1',member_id:'m1',member_number:'FSP-0007',
 name:'Asha Raman',email:'asha@example.test',is_active:true,
 offering_title:'30 Day Challenge',
 completed_tasks:12,earned_points:600,confirmed_points:500,pending_points:100,
 missed_days:2,penalty_points:100,net_points:500,redeemed_points:0,
 redeemable_points:0,eligible_points:0,available_points:0,next_milestone:20,
 last_task_at:'2026-11-14T06:30:00Z',profile_complete:true,blocks:[],confirmations:[],
 ...extra,
});

/* The real component, with the data layer and the design system stubbed to
   plain elements so the test reads the content, not the styling. */
function render(rows,{loading=false,error=null}={}){
 const passthrough=new Proxy({},{get:(_,key)=>{
  if(key==='__esModule')return true;
  /* Keep the text these components receive as props (title, label, value,
     description) in the output, so the test can read what a person would. */
  return function Stub(props={}){
   const text=Object.entries(props)
    .filter(([name,value])=>name!=='children'&&(typeof value==='string'||typeof value==='number'))
    .map(([,value])=>String(value));
   return React.createElement('div',{'data-stub':String(key)},...text,props.children);
  };
 }});
 const overview=load('src/components/admin/ChallengePointsOverview.tsx',{
  'lucide-react':new Proxy({},{get:()=>function Icon(){return null;}}),
  '@/lib/useAsync':{useAsync:()=>({data:rows,error,loading,reload(){}})},
  '@/lib/data/challenge-points':load('src/lib/data/challenge-points.ts',{'@/lib/supabase/client':{createClient:()=>{throw new Error('the page must not query directly');}},'./errors':{unwrap:x=>x}}),
  '@/lib/challenge-points':load('src/lib/challenge-points.ts'),
  '@/components/ui/PageHeader':passthrough,
  '@/components/ui/States':passthrough,
  '@/components/ui/Form':passthrough,
  '@/components/ui/Button':passthrough,
  '@/components/ui/StatusBadge':passthrough,
  '@/components/charts/Charts':passthrough,
  '@/components/ui/DataTable':{__esModule:true,DataTable:({columns,rows:data})=>React.createElement('table',null,
   React.createElement('thead',null,React.createElement('tr',null,columns.map(c=>React.createElement('th',{key:c.key},c.header)))),
   React.createElement('tbody',null,data.map((r,i)=>React.createElement('tr',{key:i},columns.map(c=>React.createElement('td',{key:c.key},c.cell(r)))))))},
 });
 return renderToStaticMarkup(React.createElement(overview.ChallengePointsOverview,{section:{label:'Management',href:'/admin'}}));
}

function headers(html){
 return [...html.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map(m=>m[1].replace(/<[^>]*>/g,''));
}

test('both sections reach the points view, and the Management link is beside Task Progress',()=>{
 const admin=nav.NAV_GROUPS.find(g=>g.id==='admin');
 const superAdmin=nav.NAV_GROUPS.find(g=>g.id==='super-admin');
 const adminLink=admin.links.find(l=>l.href==='/admin/points');
 const superLink=superAdmin.links.find(l=>l.href==='/super-admin/points');
 assert.ok(adminLink,'Management has no Challenge Points link');
 assert.ok(superLink,'Super Admin has no Challenge Points link');
 assert.equal(adminLink.label,superLink.label,'the same view should carry the same name in both sections');
 /* Points are read next to task progress, so the links sit together. */
 const order=admin.links.map(l=>l.href);
 assert.equal(order.indexOf('/admin/points'),order.indexOf('/admin/task-progress')+1);
});

test('every nav link that claims a points page has one on disk',()=>{
 for(const href of ['/admin/points','/super-admin/points'])
  assert.ok(fs.existsSync(`src/app${href}/page.tsx`),`${href} has no page`);
});

test('the two pages render one shared component, so the figures cannot drift apart',()=>{
 const adminPage=fs.readFileSync('src/app/admin/points/page.tsx','utf8');
 const superPage=fs.readFileSync('src/app/super-admin/points/page.tsx','utf8');
 for(const [name,source] of [['admin',adminPage],['super admin',superPage]]){
  assert.match(source,/ChallengePointsOverview/,`${name} page does not use the shared component`);
  /* No second copy of the table: a page that queried or formatted on its own
     is exactly how two screens start disagreeing about one member. */
  assert.doesNotMatch(source,/getChallengePointsOverview|DataTable|toLocaleString/,`${name} page builds its own table`);
 }
 assert.match(adminPage,/Management/);
 assert.match(superPage,/Super Admin/);
});

test('the table leads with name, tasks completed, points and date',()=>{
 const found=headers(render([row()]));
 assert.deepEqual(found.slice(0,4),['Member','Tasks completed','Points','Date']);
 /* The breakdown stays available behind those four. */
 for(const header of ['Confirmed','Deducted','Redeemed','Stage']) assert.ok(found.includes(header),`missing ${header}`);
});

test('a row states the member, the count out of thirty, the balance and the day',()=>{
 const html=render([row()]);
 assert.match(html,/Asha Raman/);
 assert.match(html,/asha@example\.test/);
 assert.match(html,/FSP-0007/);
 assert.match(html,/12<\/strong><span[^>]*> \/ 30</,'tasks completed must be shown against the total');
 assert.match(html,/500<\/strong>/,'the points balance is missing');
 assert.match(html,/600 earned/,'earned points should explain a balance that differs');
 assert.match(html,/14 Nov 2026/,'the date of the last task is missing');
});

test('points are reported as the database gives them, including a negative balance',()=>{
 const html=render([row({completed_tasks:2,earned_points:100,confirmed_points:0,pending_points:100,missed_days:10,penalty_points:500,net_points:-400})]);
 assert.match(html,/-400<\/strong>/,'a negative balance must be shown as negative, not floored');
 assert.match(html,/10 missed days/);
 assert.match(html,/−500/,'the deduction is shown with a minus sign');
});

test('a member who has done nothing is listed plainly, never as a blank row',()=>{
 const html=render([row({completed_tasks:0,earned_points:0,confirmed_points:0,pending_points:0,missed_days:0,penalty_points:0,net_points:0,last_task_at:null})]);
 assert.match(html,/Asha Raman/);
 assert.match(html,/0<\/strong><span[^>]*> \/ 30</);
 assert.match(html,/No tasks yet/);
 assert.match(html,/Not started/);
});

test('the page never invents points when the database has not been migrated',()=>{
 const html=render([]);
 assert.match(html,/No challenge points yet/);
 assert.doesNotMatch(html,/\bNaN\b/);
 assert.doesNotMatch(html,/undefined/);
});
