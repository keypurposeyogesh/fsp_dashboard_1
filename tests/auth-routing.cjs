const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
function load(path, dependencies={}) {
 const output=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const mod={exports:{}};new Function('require','exports','module',output)(name=>{
  if(name in dependencies)return dependencies[name];throw new Error(`Unexpected dependency ${name}`);
 },mod.exports,mod);return mod.exports;
}
const routing=load('src/lib/auth-redirect.ts');
const csp=load('src/lib/content-security-policy.ts');
const profile=load('src/lib/profile.ts');
/* A member profile with every required field filled in: the state in which the
   gate lets a member through. Tests opt into the incomplete state explicitly. */
const COMPLETE_PROFILE=Object.fromEntries(profile.REQUIRED_PROFILE_COLUMNS.map(column=>[column,'filled']));
const navigation=load('src/components/shell/nav.ts',{'lucide-react':require('lucide-react')});
/* The AuthProvider column list is written out as a literal for Supabase's
   types; assert it still covers every field the gate requires. */
test('the auth provider reads every profile column the gate checks',()=>{
 const source=fs.readFileSync('src/components/auth/AuthProvider.tsx','utf8');
 const selected=(source.match(/const MEMBER_COLUMNS = '([^']+)'/)||[])[1];
 assert.ok(selected,'MEMBER_COLUMNS should be a literal so Supabase can type the row');
 const columns=selected.split(',').map(column=>column.trim());
 for(const column of profile.REQUIRED_PROFILE_COLUMNS) assert.ok(columns.includes(column),`MEMBER_COLUMNS is missing ${column}`);
});
test('all roles have the correct default landing page',()=>{
 for(const [role,home] of [['member','/dashboard'],['trainer','/dashboard'],[null,'/dashboard'],['admin','/admin'],['super_admin','/super-admin']]) {
  for(const requested of ['', '/', '/dashboard']) assert.equal(routing.loginDestination(role,requested),home);
 }
});
test('redirects respect role boundaries and preserve authorized destinations',()=>{
 assert.equal(routing.loginDestination('admin','/admin/memberships?status=pending'),'/admin/memberships?status=pending');
 assert.equal(routing.loginDestination('super_admin','/super-admin/users'),'/super-admin/users');
 assert.equal(routing.loginDestination('super_admin','/admin/members/new'),'/admin/members/new');
 assert.equal(routing.loginDestination('member','/profile/edit'),'/profile/edit');
 assert.equal(routing.loginDestination('member','/admin/members'),'/dashboard');
 assert.equal(routing.loginDestination('member','/super-admin/users'),'/dashboard');
 assert.equal(routing.loginDestination('admin','/super-admin/users'),'/admin');
 assert.equal(routing.loginDestination('admin','/admin/members/new'),'/admin');
 assert.equal(routing.loginDestination('admin','/courses'),'/admin');
});
test('unsafe external redirects and authentication loops fall back to role home',()=>{
 for(const role of ['member','admin','super_admin']) for(const requested of ['https://evil.example','//evil.example','/\\evil.example','/%5Cevil.example','/%2Fadmin','/login','/login/admin','/signup','/auth/callback','/api/activity','/reset-password','/admin/../login','/%00','/%xx']) {
  assert.equal(routing.loginDestination(role,requested),routing.roleHome(role),requested);
 }
});
function response(location=null) { return {location,headers:new Headers(),cookies:{getAll:()=>[],set(){}}}; }
/**
 * The gate reads public.users and public.members, so the stub answers per
 * table. memberProfile defaults to a complete profile; pass null for a member
 * with no row yet, or a partial object for a half-filled one.
 */
function proxyFor(role,user=true,active=true,memberProfile=COMPLETE_PROFILE) {
 const db={auth:{getUser:async()=>({data:{user:user?{id:'test-user'}:null},error:null})},from:table=>{
  const result=table==='members'?{data:memberProfile,error:null}:{data:{role,is_active:active},error:null};
  const query={select:()=>query,eq:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>result};
  return query;
 }};
 return load('src/proxy.ts',{'next/server':{NextResponse:{next:()=>response(),redirect:url=>response(url.toString())}},'@supabase/ssr':{createServerClient:()=>db},'@/lib/auth-redirect':routing,'@/lib/content-security-policy':csp,'@/lib/profile':profile}).proxy;
}
const request=path=>({url:`http://localhost:3000${path}`,nextUrl:new URL(`http://localhost:3000${path}`),headers:new Headers(),cookies:{getAll:()=>[],set(){},toString(){return '';}}});

test('every visible admin destination survives both login routing and the server gate',async()=>{
 for(const role of ['admin','super_admin']) for(const group of navigation.groupsForRole(role)) for(const link of group.links){
  assert.equal(routing.loginDestination(role,link.href),link.href,`${role}: ${link.href}`);
  assert.equal((await proxyFor(role)(request(link.href))).location,null,`${role}: ${link.href}`);
 }
});

test('expanded admin tools still reject members, unknown sections and account creation',async()=>{
 for(const path of ['/admin/resources','/admin/events','/admin/documents','/admin/settings']){
  assert.equal((await proxyFor('member')(request(path))).location,'http://localhost:3000/admin/unauthorized');
 }
 for(const path of ['/admin/members/new','/admin/members/new/','/admin/unknown']){
  assert.equal(routing.loginDestination('admin',path),'/admin');
  assert.equal((await proxyFor('admin')(request(path))).location,'http://localhost:3000/admin');
 }
});
test('every protected area sends unauthenticated visitors to the shared login',async()=>{
 for(const path of ['/dashboard','/admin/memberships','/super-admin/users']) {
  const result=await proxyFor(null,false)(request(path));const url=new URL(result.location);
  assert.equal(url.pathname,'/login');assert.equal(url.searchParams.get('redirect'),path);
 }
});

test('temporary auth outages stop at an explicit retry page rather than a login loop',async()=>{
 const db={auth:{getUser:async()=>({data:{user:null},error:{name:'AuthRetryableFetchError',status:0}})}};
 const gate=load('src/proxy.ts',{'next/server':{NextResponse:{next:()=>response(),redirect:url=>response(url.toString())}},'@supabase/ssr':{createServerClient:()=>db},'@/lib/auth-redirect':routing,'@/lib/content-security-policy':csp,'@/lib/profile':profile}).proxy;
 const result=await gate(request('/dashboard'));
 const target=new URL(result.location);
 assert.equal(target.searchParams.get('error'),'auth_unavailable');
 assert.equal(target.searchParams.get('redirect'),'/dashboard');
 assert.equal(routing.authServiceUnavailable({status:503}),true);
 assert.equal(routing.authServiceUnavailable({status:401}),false);
 assert.equal(routing.authServiceUnavailable(null),false);
});
test('server routing enforces roles, defaults and disabled account handling',async()=>{
 assert.equal((await proxyFor('admin')(request('/dashboard'))).location,'http://localhost:3000/admin');
 assert.equal((await proxyFor('super_admin')(request('/dashboard'))).location,'http://localhost:3000/super-admin');
 assert.equal((await proxyFor('member')(request('/dashboard'))).location,null);
 assert.equal((await proxyFor('member')(request('/admin/memberships'))).location,'http://localhost:3000/admin/unauthorized');
 assert.equal((await proxyFor('admin')(request('/super-admin/users'))).location,'http://localhost:3000/admin');
 assert.equal((await proxyFor('super_admin')(request('/super-admin/users'))).location,null);
 assert.equal((await proxyFor('admin',true,false)(request('/admin'))).location,'http://localhost:3000/login?error=disabled');
});
test('legacy admin URL redirects to the shared login and preserves return destination',async()=>{
 const legacy=load('src/app/login/admin/page.tsx',{'next/navigation':{redirect:path=>{throw new Error(path);}}}).default;
 await assert.rejects(legacy({searchParams:Promise.resolve({})}),{message:'/login'});
 await assert.rejects(legacy({searchParams:Promise.resolve({redirect:'/admin/memberships'})}),{message:'/login?redirect=%2Fadmin%2Fmemberships'});
});

test('OAuth callback uses trusted roles for all accounts and blocks disabled accounts',async()=>{
 for(const [role,active,target] of [['member',true,'/dashboard'],['admin',true,'/admin'],['super_admin',true,'/super-admin'],['admin',false,'/login?error=disabled']]) {
  const db={auth:{exchangeCodeForSession:async()=>({error:null}),getUser:async()=>({data:{user:{id:'test-user',app_metadata:{provider:'google'}}}})},from:table=>{
   if(table==='users')return {select:()=>({eq:()=>({maybeSingle:async()=>({data:{role,is_active:active}})})})};
   if(table==='members')return {select:()=>({eq:()=>({order:()=>({limit:()=>({maybeSingle:async()=>({data:{id:'member-id'}})})})})})};
   return {insert:async()=>({error:null})};
  }};
  const callback=load('src/app/auth/callback/route.ts',{'next/server':{NextResponse:{redirect:url=>response(url.toString())}},'@/lib/supabase/server':{createClient:async()=>db},'@/lib/auth-redirect':routing}).GET;
  const result=await callback(new Request('http://localhost:3000/auth/callback?code=test&next=/dashboard'));
  assert.equal(result.location,'http://localhost:3000'+target);
 }
});

test('retired organization links always return to the correct role home',async()=>{
 for(const role of ['member','trainer','admin','super_admin']) {
  for(const path of ['/organizations','/organizations/fsp/settings']) {
   assert.equal(routing.loginDestination(role,path),routing.roleHome(role));
   assert.equal((await proxyFor(role)(request(path))).location,'http://localhost:3000'+routing.roleHome(role));
  }
 }
});

test('task progress allows both admin roles and rejects member access',async()=>{
 for(const role of ['admin','super_admin']) {
  assert.equal(routing.loginDestination(role,'/admin/task-progress'),'/admin/task-progress');
  assert.equal((await proxyFor(role)(request('/admin/task-progress'))).location,null);
 }
 assert.equal(routing.loginDestination('member','/admin/task-progress'),'/dashboard');
 assert.equal((await proxyFor('member')(request('/admin/task-progress'))).location,'http://localhost:3000/admin/unauthorized');
});

const GATED=['/dashboard','/courses','/tasks','/challenge-community','/community','/events','/membership','/payments','/resources','/notifications','/documents'];
const GATE_EXEMPT=['/profile','/profile/edit','/settings'];
const gateTarget=result=>result.location&&new URL(result.location);

test('an incomplete profile is held at the profile form for every member route',async()=>{
 for(const missing of profile.REQUIRED_PROFILE_COLUMNS){
  const partial={...COMPLETE_PROFILE};delete partial[missing];
  for(const path of GATED){
   const url=gateTarget(await proxyFor('member',true,true,partial)(request(path)));
   assert.ok(url,`${path} should be gated when ${missing} is missing`);
   assert.equal(url.pathname,'/profile/edit',`${path} with ${missing} missing`);
   assert.equal(url.searchParams.get('reason'),'profile_incomplete');
  }
 }
});

test('a blank, whitespace-only or missing member row counts as incomplete',async()=>{
 for(const row of [null,{},{...COMPLETE_PROFILE,phone:'   '},{...COMPLETE_PROFILE,occupation:''}]){
  const url=gateTarget(await proxyFor('member',true,true,row)(request('/dashboard')));
  assert.equal(url.pathname,'/profile/edit',JSON.stringify(row));
 }
});

test('the gate leaves the profile form, settings and auth reachable so it cannot loop',async()=>{
 for(const path of GATE_EXEMPT){
  assert.equal((await proxyFor('member',true,true,{})(request(path))).location,null,path);
 }
});

test('a complete profile passes the gate and trainers are gated on the same rules',async()=>{
 for(const path of [...GATED,...GATE_EXEMPT]){
  assert.equal((await proxyFor('member')(request(path))).location,null,path);
  assert.equal((await proxyFor('trainer')(request(path))).location,null,path);
 }
 assert.equal(gateTarget(await proxyFor('trainer',true,true,{})(request('/tasks'))).pathname,'/profile/edit');
});

test('administrative accounts are never gated by a member profile they do not fill in',async()=>{
 for(const role of ['admin','super_admin']){
  for(const path of ['/admin','/admin/task-progress','/admin/members']){
   assert.equal((await proxyFor(role,true,true,null)(request(path))).location,null,`${role}: ${path}`);
  }
 }
 assert.equal((await proxyFor('super_admin',true,true,null)(request('/super-admin/points'))).location,null);
});

test('a failed member read does not lock a member out of their own dashboard',async()=>{
 const db={auth:{getUser:async()=>({data:{user:{id:'test-user'},error:null}})},from:table=>{
  const result=table==='members'?{data:null,error:{message:'timeout'}}:{data:{role:'member',is_active:true},error:null};
  const query={select:()=>query,eq:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>result};
  return query;
 }};
 const gate=load('src/proxy.ts',{'next/server':{NextResponse:{next:()=>response(),redirect:url=>response(url.toString())}},'@supabase/ssr':{createServerClient:()=>db},'@/lib/auth-redirect':routing,'@/lib/content-security-policy':csp,'@/lib/profile':profile}).proxy;
 assert.equal((await gate(request('/dashboard'))).location,null);
});

test('the sidebar hides exactly the routes the server gate refuses',()=>{
 const gated=navigation.gateGroups(navigation.groupsForRole('member'),true).flatMap(group=>group.links.map(link=>link.href));
 for(const href of gated) assert.equal(profile.profileGateRedirect(href,{}),null,`sidebar offers ${href} but the gate blocks it`);
 const all=navigation.groupsForRole('member').flatMap(group=>group.links.map(link=>link.href));
 for(const href of all.filter(href=>!gated.includes(href))) {
  assert.equal(profile.profileGateRedirect(href,{}),'/profile/edit',`sidebar hides ${href} but the gate allows it`);
 }
 assert.ok(gated.includes('/profile'),'a gated member must still be able to reach their profile');
});

test('challenge community uses role-specific routes and keeps admin moderation protected',async()=>{
 for(const role of ['admin','super_admin']){
  assert.equal(routing.loginDestination(role,'/admin/challenge-community'),'/admin/challenge-community');
  assert.equal((await proxyFor(role)(request('/admin/challenge-community'))).location,null);
 }
 assert.equal(routing.loginDestination('member','/challenge-community'),'/challenge-community');
 assert.equal((await proxyFor('member')(request('/challenge-community'))).location,null);
 assert.equal((await proxyFor('member')(request('/admin/challenge-community'))).location,'http://localhost:3000/admin/unauthorized');
});
