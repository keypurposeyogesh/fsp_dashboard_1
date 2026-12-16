const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');

/**
 * The Community page.
 *
 * It shows a run of days, each with only its newest two reflections and a way
 * into that day in full. The point is that one busy day cannot bury the rest,
 * so these tests mostly check what is NOT on the page.
 */
function load(path,deps={}){
 const mod={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 new Function('require','module','exports',code)(name=>name in deps?deps[name]:name.endsWith('.css')
  ?{__esModule:true,default:new Proxy({},{get:(_,k)=>typeof k==='string'?k:undefined})}
  :require(name),mod,mod.exports);
 return mod.exports;
}

let asked=[];
let postNumber=0;
function post(day,author,at,total){
 return {post_id:`p${++postNumber}`,author_name:author,day_number:day,
  task_title:`Task for day ${day}`,reflection:`${author} on day ${day}`,
  learning:null,created_at:at,can_hide:false,day_total:total??1};
}

/* Day 1 holds 25 and shows 2; Day 2 holds 3 and shows 2; Day 3 holds 1. */
const DIGEST=[
 {day_number:1,day_total:25,posts:[
   post(1,'Yogesh waran','2026-12-01T16:12:00+05:30',25),
   post(1,'Karunai Prakash','2026-12-01T13:40:00+05:30',25)]},
 {day_number:2,day_total:3,posts:[
   post(2,'Venkat Prakash','2026-12-02T21:02:00+05:30',3),
   post(2,'Sai language institute','2026-12-02T18:30:00+05:30',3)]},
 {day_number:3,day_total:1,posts:[
   post(3,'Yogesh waran','2026-12-03T20:15:00+05:30',1)]},
];

/* The card itself is stubbed down to something easy to count, but the setup
   message is the real one: what it says to an admin is the point of a test. */
const {communitySetupMessage}=load('src/components/member/CommunityPost.tsx');
const CommunityPostStub={CommunityPost:({post})=>React.createElement('article',null,
  React.createElement('strong',null,post.author_name),
  React.createElement('h3',null,post.task_title)),
 communityTime:v=>v,
 communitySetupMessage};

function deps({digest=DIGEST,posts=null,role='member'}={}){
 return {
  '@/lib/auth':{useAuth:()=>({role})},
  '@/lib/useAsync':{useAsync:(fn,_deps,enabled)=>{
    if(enabled!==false){ try{ fn(); }catch{ /* stubs never throw */ } }
    return {data:posts??digest,error:null,loading:false,reload(){},setData(){}};
  }},
  '@/lib/enrollment-refresh':{useEnrollmentRefresh(){},notifyEnrollmentChanged(){}},
  '@/lib/data/challenge-community':{
    getChallengeCommunityDigest(days,afterDay,perDay){asked.push({kind:'digest',days,afterDay,perDay});return Promise.resolve(digest);},
    getChallengeCommunity(limit,cursor,order,day){asked.push({kind:'feed',limit,cursor,order,day});return Promise.resolve([]);},
    hideChallengeReflection(){return Promise.resolve();},
  },
  '@/lib/data/errors':{toDataError:(e,c)=>({message:String(e),kind:c})},
  './CommunityPost':CommunityPostStub,
  /* The calendar tab has its own tests; here it only has to mount. */
  './ChallengeCommunityCalendar':{ChallengeCommunityCalendar:({base})=>React.createElement('div',{'data-calendar':base})},
  'next/link':{__esModule:true,default:({children,href})=>React.createElement('a',{href},children)},
  react:{...React,useState:v=>[v,()=>{}]},
 };
}

function render(options={}){
 asked=[];
 const component=load('src/components/member/ChallengeCommunity.tsx',deps(options));
 return renderToStaticMarkup(React.createElement(component.ChallengeCommunity,{compact:options.compact??false}));
}

function renderDay(day,options={}){
 asked=[];
 const d=deps(options);
 const component=load('src/components/member/ChallengeCommunityDay.tsx',{...d,
   './ChallengeCommunity':{communityPath:role=>role==='admin'?'/admin/challenge-community':'/challenge-community'}});
 return renderToStaticMarkup(React.createElement(component.ChallengeCommunityDay,{day}));
}

test('the page shows several days, not one day in full',()=>{
 const html=render();
 const headings=[...html.matchAll(/<span>Day (\d+)<\/span>/g)].map(m=>Number(m[1]));
 assert.deepEqual(headings,[1,2,3],'three days on screen at once');
 assert.equal((html.match(/<article>/g)||[]).length,5,'two, two and one - never all 25 of Day 1');
});

test('a day heading reports what the day holds, not what fits',()=>{
 const html=render();
 assert.match(html,/<span>Day 1<\/span><small>2 of 25 reflections<\/small>/);
 assert.match(html,/<span>Day 2<\/span><small>2 of 3 reflections<\/small>/);
 assert.match(html,/<span>Day 3<\/span><small>1 reflection<\/small>/,'nothing hidden, so no "of"');
});

test('each day with more to see links into that day, and the rest do not',()=>{
 const html=render();
 assert.match(html,/href="\/challenge-community\/day\/1"[^>]*>.*?Show 23 more from Day 1/s);
 assert.match(html,/href="\/challenge-community\/day\/2"[^>]*>.*?Show 1 more from Day 2/s);
 assert.doesNotMatch(html,/day\/3"/,'Day 3 is complete; a Show more there would lead nowhere new');
});

test('an admin stays inside the admin section',()=>{
 const html=render({role:'admin'});
 assert.match(html,/href="\/admin\/challenge-community\/day\/1"/);
 assert.doesNotMatch(html,/href="\/challenge-community\/day/);
});

test('the page asks for ten days of two, not a flat list of posts',()=>{
 render();
 const call=asked.find(entry=>entry.kind==='digest');
 assert.ok(call,'the main page is a digest');
 assert.equal(call.days,10);
 assert.equal(call.perDay,2);
 assert.equal(call.afterDay,null,'from Day 1');
 assert.equal(asked.find(entry=>entry.kind==='feed'),undefined,'and not the flat feed as well');
});

test('the dashboard card stays a short teaser, with no day furniture',()=>{
 const html=render({compact:true,posts:[{day_number:1,day_total:25,posts:[DIGEST[0].posts[0]]}]});
 const call=asked.find(entry=>entry.kind==='feed');
 assert.equal(call.order,'latest','a three-post teaser is about what just happened');
 assert.equal(call.limit,3);
 assert.doesNotMatch(html,/Show \d+ more/,'no Show more in the teaser');
 assert.doesNotMatch(html,/<small>2 of 25/,'no day headings in the teaser');
});

test('an empty community says so rather than looking broken',()=>{
 const html=render({digest:[]});
 assert.match(html,/Every journey has a first story/);
});

/* ---------------------------------------------------------- a single day */

test('a day page asks for that day alone, newest first',()=>{
 renderDay(4,{posts:[]});
 const call=asked.find(entry=>entry.kind==='feed');
 assert.equal(call.day,4,'one day, not all of them');
 assert.equal(call.order,'latest','newest first, matching the two the digest showed');
 assert.equal(call.limit,20);
});

test('a day page shows every reflection it was given and says the real total',()=>{
 const posts=[post(4,'A','2026-12-04T10:00:00+05:30',25),post(4,'B','2026-12-04T09:00:00+05:30',25)];
 const html=renderDay(4,{posts});
 assert.match(html,/<h2>Day 4<\/h2>/);
 assert.match(html,/25 in all/,'the heading states the day’s real size');
 assert.equal((html.match(/<article>/g)||[]).length,2);
});

test('a day page offers the way back to every day',()=>{
 const html=renderDay(4,{posts:[]});
 assert.match(html,/href="\/challenge-community"[^>]*>.*?All days/s);
});

test('a day outside 1-30 is refused instead of querying for it',()=>{
 for(const bad of [0,31,-2,NaN]){
   const html=renderDay(bad,{posts:[]});
   assert.match(html,/There is no Day/,`Day ${bad} should not render a feed`);
   assert.equal(asked.find(entry=>entry.kind==='feed'),undefined,'and must not ask the server for it');
 }
});

test('a day with nothing shared invites the first post',()=>{
 const html=renderDay(9,{posts:[]});
 assert.match(html,/Nothing shared for Day 9 yet/);
 assert.match(html,/Be the first to share/);
});

/* ------------------------------------------- when the migration is missing */

function renderError(kind,options={}){
 asked=[];
 const d=deps(options);
 d['@/lib/useAsync']={useAsync:()=>({data:null,error:{kind,message:'boom'},loading:false,reload(){},setData(){}})};
 const component=load('src/components/member/ChallengeCommunity.tsx',d);
 return renderToStaticMarkup(React.createElement(component.ChallengeCommunity,{}));
}

test('an admin is told which migration to run, not just that it is "being set up"',()=>{
 for(const role of ['admin','super_admin']){
  const html=renderError('unavailable',{role});
  assert.match(html,/033_community_day_digest\.sql/,`a ${role} is the person who runs it`);
  assert.match(html,/Saved task progress and points are unchanged/);
  assert.doesNotMatch(html,/being set up/,'telling an admin it is "being set up" tells them nothing');
 }
});

test('a member is not shown a filename they can do nothing with',()=>{
 const html=renderError('unavailable',{role:'member'});
 assert.match(html,/Community sharing is being set up/);
 assert.doesNotMatch(html,/\.sql/);
});

test('a real error still shows its own message, whoever is reading',()=>{
 const html=renderError('unknown',{role:'admin'});
 assert.match(html,/boom/);
 assert.doesNotMatch(html,/\.sql/,'a migration name would be a guess here');
});
