const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
function load(path,deps){const m={exports:{}};new Function('require','exports','module',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(name=>{if(name in deps)return deps[name];throw Error(`Unexpected import ${name}`);},m.exports,m);return m.exports;}
function harness(user=null,active=true){
  const writes=[];let lookups=0;
  const db={auth:{getUser:async()=>({data:{user},error:null})},from(table){lookups++;return{
    select:()=>({eq:()=>({maybeSingle:async()=>({data:table==='users'?{is_active:active}:{id:'member-id'},error:null})})}),
    insert:async row=>{writes.push(row);return{error:null};}
  };}};
  const route=load('src/app/api/activity/route.ts',{'@/lib/supabase/server':{createClient:async()=>db},'next/server':{NextResponse:{json:(body,{status=200}={})=>({status,body})}}});
  return{writes,lookups:()=>lookups,post:body=>route.POST(new Request('http://localhost/api/activity',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}))};
}
test('anonymous failed-login payloads cannot insert any activity row',async()=>{
  const h=harness();for(let i=0;i<20;i++)assert.equal((await h.post({action:'AUTH_LOGIN_FAILED',details:{email:'untrusted@example.test'}})).status,401);
  assert.equal(h.writes.length,0);assert.equal(h.lookups(),0);
});
test('anonymous generic and spoofed headers never create activity',async()=>{
  const h=harness();assert.equal((await h.post({action:'RESOURCE_VIEW',details:{}})).status,401);assert.equal(h.writes.length,0);
});
test('signed-in callers cannot fabricate failed authentication events',async()=>{
  const h=harness({id:'user-id'});assert.equal((await h.post({action:'AUTH_LOGIN_FAILED',details:{email:'untrusted@example.test'}})).status,400);assert.equal(h.writes.length,0);
});
test('authenticated normal activity stays scoped to the session and disabled profiles cannot write',async()=>{
  const h=harness({id:'user-id'});assert.equal((await h.post({action:'RESOURCE_VIEW',user_id:'other',details:{resource_id:'r'}})).status,200);
  assert.equal(h.writes.length,1);assert.equal(h.writes[0].user_id,'user-id');assert.equal(h.writes[0].member_id,'member-id');
  const disabled=harness({id:'user-id'},false);assert.equal((await disabled.post({action:'RESOURCE_VIEW',details:{}})).status,403);assert.equal(disabled.writes.length,0);
});
test('browser failed-login telemetry never makes a network request',async()=>{
  let calls=0;const original=global.fetch;global.fetch=async()=>{calls++;return new Response('{}');};
  try{const client=load('src/lib/activity-log.ts',{'@/lib/error-message':{errorMessage:String}});await client.logMemberActivity('AUTH_LOGIN_FAILED',{email:'untrusted@example.test'});assert.equal(calls,0);}finally{global.fetch=original;}
});
