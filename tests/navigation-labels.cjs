const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');

function load(path,deps={}){
 const mod={exports:{}};
 new Function('require','exports','module',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(
  name=>name in deps?deps[name]:require(name),mod.exports,mod);
 return mod.exports;
}
const nav=load('src/components/shell/nav.ts',{'lucide-react':new Proxy({},{get:()=>()=>null})});
const ROLES=['member','trainer','admin','super_admin'];

/** The page file a nav href is served from, wherever the route group puts it. */
function pageOf(href){
 for(const candidate of [`src/app${href}/page.tsx`,`src/app/(member)${href}/page.tsx`])
  if(fs.existsSync(candidate)) return candidate;
 assert.fail(`${href} has no page`);
}

/** The component a thin page renders, or the file itself if it builds its own. */
function viewOf(href){
 const source=fs.readFileSync(pageOf(href),'utf8');
 const rendered=source.match(/<([A-Z][A-Za-z0-9]*)[\s/>]/);
 return rendered?rendered[1]:pageOf(href);
}

test('a name repeats in the sidebar only when both links open the same view',()=>{
 for(const role of ROLES){
  const byLabel=new Map();
  for(const group of nav.groupsForRole(role)) for(const link of group.links){
   /* "Overview" is each section's own root, read under its own heading. */
   if(link.label==='Overview') continue;
   const previous=byLabel.get(link.label);
   if(previous&&previous.href!==link.href)
    assert.equal(viewOf(link.href),viewOf(previous.href),
     `${role}: "${link.label}" leads to ${previous.href} and ${link.href}, which are different pages`);
   byLabel.set(link.label,link);
  }
 }
});

test('Challenge Points appears in both sections, and both open the one shared view',()=>{
 const links=nav.groupsForRole('super_admin').flatMap(g=>g.links).filter(l=>l.label==='Challenge Points');
 assert.deepEqual(links.map(l=>l.href).sort(),['/admin/points','/super-admin/points']);
 assert.equal(viewOf('/admin/points'),'ChallengePointsOverview');
 assert.equal(viewOf('/super-admin/points'),'ChallengePointsOverview');
 /* An admin, who sees no Super Admin section, still reaches it. */
 assert.ok(nav.groupsForRole('admin').flatMap(g=>g.links).some(l=>l.href==='/admin/points'));
});

test('Community means the challenge pages, and the discussion boards are off the menu',()=>{
 const links=ROLES.flatMap(role=>nav.groupsForRole(role).flatMap(g=>g.links));
 const named=href=>[...new Set(links.filter(l=>l.href===href).map(l=>l.label))];
 assert.deepEqual(named('/challenge-community'),['Community']);
 assert.deepEqual(named('/admin/challenge-community'),['Community']);
 /* The older discussion boards were retired from the navigation. Their routes
    and posts are untouched, so the decision stays reversible. */
 assert.deepEqual(named('/community'),[]);
 assert.deepEqual(named('/admin/community'),[]);
 for(const page of ['src/app/(member)/community/page.tsx','src/app/admin/community/page.tsx'])
  assert.ok(fs.existsSync(page),`${page} was deleted; removing the link should not remove the page`);
});

test('the word Challenge is gone from what a member reads about sharing a task',()=>{
 for(const file of [
  'src/components/member/ChallengeCommunity.tsx',
  'src/components/member/TaskCompletionForm.tsx',
  'src/components/member/DailyCourseProgress.tsx',
 ]) assert.doesNotMatch(fs.readFileSync(file,'utf8'),/Challenge Community/,`${file} still says Challenge Community`);
 /* The share checkbox and the saved-task note must agree on the name. */
 assert.match(fs.readFileSync('src/components/member/TaskCompletionForm.tsx','utf8'),/Share in Community/);
 assert.match(fs.readFileSync('src/components/member/DailyCourseProgress.tsx','utf8'),/Shared in Community/);
});

test('renaming moved no URLs, so saved links and the route allowlist still hold',()=>{
 const routing=load('src/lib/auth-redirect.ts');
 for(const href of ['/challenge-community','/community']) assert.ok(fs.existsSync(`src/app/(member)${href}/page.tsx`),`${href} moved`);
 for(const href of ['/admin/challenge-community','/admin/community']){
  assert.ok(fs.existsSync(`src/app${href}/page.tsx`),`${href} moved`);
  assert.equal(routing.adminRouteAllowed(href),true,`${href} is no longer reachable after login`);
 }
});

test('every page still on the menu is one a person can actually open',()=>{
 for(const role of ROLES) for(const group of nav.groupsForRole(role)) for(const link of group.links)
  pageOf(link.href);
});
