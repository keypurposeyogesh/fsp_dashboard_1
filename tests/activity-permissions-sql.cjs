const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');let db;
const migration=fs.readFileSync('database/migrations/027_close_anonymous_activity_writes.sql','utf8');
test.before(async()=>{db=new PGlite();await db.exec(`
CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated;
CREATE TABLE member_activity_logs(id integer GENERATED ALWAYS AS IDENTITY,user_id uuid,action text,metadata jsonb);
ALTER TABLE member_activity_logs ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON member_activity_logs TO anon,authenticated;
GRANT USAGE ON SEQUENCE member_activity_logs_id_seq TO anon,authenticated;
CREATE POLICY "Allow anonymous failed login logs" ON member_activity_logs FOR INSERT TO anon WITH CHECK(action='AUTH_LOGIN_FAILED' AND user_id IS NULL);
CREATE POLICY own_activity ON member_activity_logs FOR INSERT TO authenticated WITH CHECK(user_id=auth.uid());
INSERT INTO member_activity_logs(action,metadata) VALUES('AUTH_LOGIN_FAILED','{"email":"historical@example.test"}');
`);});
test.after(async()=>db.close());
async function attempt(role,action,uid=''){
 await db.query("SELECT set_config('test.uid',$1,false)",[uid]);await db.exec(`SET ROLE ${role}`);
 try{return await db.query('INSERT INTO member_activity_logs(user_id,action) VALUES(nullif($1,\'\')::uuid,$2)',[uid,action]);}
 finally{await db.exec('RESET ROLE');}
}
test('migration closes direct anonymous inserts and preserves historical rows',async()=>{
 await db.exec(migration);await assert.rejects(attempt('anon','AUTH_LOGIN_FAILED'),/permission denied/);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM member_activity_logs')).rows[0].n,1);
});
test('normal own-user activity works and authenticated callers cannot forge failed auth events',async()=>{
 const uid='00000000-0000-4000-8000-000000000001';await attempt('authenticated','RESOURCE_VIEW',uid);
 await assert.rejects(attempt('authenticated','AUTH_LOGIN_FAILED',uid),/row-level security/);
});
test('repeat migration preserves data and restrictive policy survives accidental anon grant restoration',async()=>{
 await db.exec(migration);await db.exec('GRANT INSERT ON member_activity_logs TO anon');
 await db.exec(`CREATE POLICY accidental_anon_insert ON member_activity_logs FOR INSERT TO anon WITH CHECK(true)`);
 await assert.rejects(attempt('anon','AUTH_LOGIN_FAILED'),/row-level security/);
 await assert.rejects(attempt('anon','RESOURCE_VIEW'),/row-level security/);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM member_activity_logs')).rows[0].n,2);
});
