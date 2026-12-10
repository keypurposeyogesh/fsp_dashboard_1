const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const enabled=!!PGlite;

/**
 * 032_community_by_day.sql against a real Postgres.
 *
 * Reading by day is only useful if a day is whole: every reflection for Day 4
 * together, in one order, with paging that cannot drop or repeat a row.
 */
const MIGRATION = fs.readFileSync('database/migrations/032_community_by_day.sql','utf8');

const STUB = `
DO $r$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
END $r$;
CREATE SCHEMA auth;
CREATE TABLE users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, is_active boolean DEFAULT true);
CREATE TABLE members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id), first_name text, last_name text);
CREATE TABLE offerings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text UNIQUE);
CREATE TABLE offering_enrollments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid REFERENCES members(id), offering_id uuid REFERENCES offerings(id), status text);
CREATE TABLE offering_daily_tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), offering_id uuid REFERENCES offerings(id), day_number integer, title text);
CREATE TABLE challenge_task_reflections(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid REFERENCES offering_enrollments(id),
  task_id uuid REFERENCES offering_daily_tasks(id),
  reflection text, learning text, shared boolean, created_at timestamptz);
CREATE TABLE _who(id uuid);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT id FROM public._who LIMIT 1 $f$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;

INSERT INTO offerings(code) VALUES ('FSP-30DC');
INSERT INTO offering_daily_tasks(offering_id,day_number,title)
SELECT o.id, d, 'Task for day ' || d FROM offerings o, generate_series(1,30) d WHERE o.code='FSP-30DC';
`;

/* Three members, each sharing on several days, written in a deliberately
   jumbled clock order so day order and clock order cannot coincide. */
const SEED = `
INSERT INTO users(name) VALUES ('Yogesh waran'),('Karunai Prakash'),('Venkat Prakash');
INSERT INTO members(user_id,first_name) SELECT id, split_part(name,' ',1) FROM users;
INSERT INTO offering_enrollments(member_id,offering_id,status)
SELECT m.id, o.id, 'active' FROM members m, offerings o WHERE o.code='FSP-30DC';

INSERT INTO challenge_task_reflections(enrollment_id,task_id,reflection,learning,shared,created_at)
SELECT e.id, t.id,
       m.first_name || ' on day ' || t.day_number, NULL, true,
       -- Later days were written later, so a newest-first read runs Day 7
       -- down to Day 1: the exact reverse of day order, never the same as it.
       timestamptz '2026-12-01 09:00+05:30' + make_interval(hours => t.day_number * 3 + s.n)
FROM offering_enrollments e
JOIN members m ON m.id=e.member_id
JOIN offering_daily_tasks t ON t.day_number IN (1,2,3,4,7)
CROSS JOIN LATERAL (SELECT row_number() OVER (ORDER BY m.first_name)::int AS n) s;
`;

const sqltest=(name,fn)=>test(name,{skip:enabled?false:'PGlite unavailable'},fn);

let db;
const call=async(args='')=>(await db.query(`select public.get_challenge_community(${args}) as j`)).rows[0].j;

if(enabled) test.before(async()=>{
  db=new PGlite();
  await db.exec(STUB);
  await db.exec(MIGRATION);
  await db.exec(SEED);
  await db.exec(`INSERT INTO _who SELECT id FROM users WHERE name='Yogesh waran'`);
});
if(enabled) test.after(async()=>{ await db?.close(); });

sqltest('by day, the community reads Day 1 first and in order',async()=>{
  const rows=await call(`p_limit => 50, p_order => 'day'`);
  const days=rows.map(r=>r.day_number);
  assert.deepEqual(days,[...days].sort((a,b)=>a-b),'the days must climb, never jump back');
  assert.equal(days[0],1,'Day 1 leads');
  /* Each day arrives whole: a day never reappears after another has started. */
  assert.equal(new Set(days).size,[...new Set(days)].length);
  const seen=[];
  for(const d of days) if(seen.at(-1)!==d){
    assert.ok(!seen.includes(d),`day ${d} was split across the page`);
    seen.push(d);
  }
});

sqltest('inside a day the earliest reflection comes first, so it reads forward',async()=>{
  const rows=await call(`p_limit => 50, p_order => 'day', p_day => 3`);
  assert.ok(rows.length>1);
  assert.ok(rows.every(r=>r.day_number===3),'a filtered day returns only that day');
  const times=rows.map(r=>Date.parse(r.created_at));
  assert.deepEqual(times,[...times].sort((a,b)=>a-b));
});

sqltest('the newest-first feed still exists, unchanged',async()=>{
  const rows=await call(`p_limit => 50, p_order => 'latest'`);
  const times=rows.map(r=>Date.parse(r.created_at));
  assert.deepEqual(times,[...times].sort((a,b)=>b-a),'latest order is newest first');
  assert.notDeepEqual(rows.map(r=>r.day_number),[...rows.map(r=>r.day_number)].sort((a,b)=>a-b),
    'the seed must not let clock order and day order coincide, or this proves nothing');
});

sqltest('paging by day drops no reflection and repeats none',async()=>{
  const all=await call(`p_limit => 50, p_order => 'day'`);
  const collected=[];
  let cursor=null;
  for(let page=0;page<20;page++){
    const args=cursor
      ? `p_limit => 4, p_order => 'day', p_before => '${cursor.created_at}'::timestamptz, p_before_id => '${cursor.post_id}'::uuid, p_cursor_day => ${cursor.day_number}`
      : `p_limit => 4, p_order => 'day'`;
    const rows=await call(args);
    if(!rows.length) break;
    collected.push(...rows);
    cursor=rows.at(-1);
  }
  assert.deepEqual(collected.map(r=>r.post_id),all.map(r=>r.post_id),
    'walking the pages must reproduce the whole list exactly once');
});

sqltest('hiding a reflection takes it out of the day as well as the feed',async()=>{
  assert.equal((await call(`p_limit => 50, p_order => 'day', p_day => 2`)).length,3);
  await db.exec(`UPDATE challenge_task_reflections SET shared=false
    WHERE id=(SELECT r.id FROM challenge_task_reflections r
              JOIN offering_daily_tasks t ON t.id=r.task_id WHERE t.day_number=2 LIMIT 1)`);
  assert.equal((await call(`p_limit => 50, p_order => 'day', p_day => 2`)).length,2);
  const rest=await call(`p_limit => 50, p_order => 'day', p_day => 1`);
  assert.equal(rest.length,3,'hiding one reflection must not touch another day');
});

sqltest('no per-day count function is left behind for nothing to call',async()=>{
  const n=(await db.query(`select count(*)::int as n from pg_proc p
    join pg_namespace s on s.oid=p.pronamespace
    where s.nspname='public' and p.proname='get_challenge_community_days'`)).rows[0].n;
  assert.equal(n,0,'the day picker it fed was removed; the function goes with it');
});

sqltest('a bad page is refused rather than quietly served wrong',async()=>{
  for(const args of [
    `p_limit => 0`,
    `p_limit => 51`,
    `p_order => 'sideways'`,
    `p_day => 0`,
    `p_day => 31`,
    /* Day order pages on three values; two is not a position. */
    `p_order => 'day', p_before => now(), p_before_id => gen_random_uuid()`,
    /* The clock feed has no day in its key; passing one means a confused caller. */
    `p_order => 'latest', p_cursor_day => 3`,
  ]){
    await assert.rejects(call(args),/Invalid feed page/,`"${args}" should have been refused`);
    await db.exec('ROLLBACK').catch(()=>{});
  }
});

sqltest('a signed-out or disabled reader gets nothing, in either order',async()=>{
  await db.exec('DELETE FROM _who');
  await assert.rejects(call(`p_order => 'day'`),/Please sign in/);
  await db.exec('ROLLBACK').catch(()=>{});
  await assert.rejects(call(`p_order => 'latest'`),/Please sign in/,'neither order is a way in');
  await db.exec('ROLLBACK').catch(()=>{});
  await db.exec(`INSERT INTO _who SELECT id FROM users WHERE name='Yogesh waran'`);
  await db.exec(`UPDATE users SET is_active=false WHERE name='Yogesh waran'`);
  await assert.rejects(call(`p_order => 'day'`),/Please sign in/);
  await db.exec('ROLLBACK').catch(()=>{});
  await db.exec(`UPDATE users SET is_active=true WHERE name='Yogesh waran'`);
});

sqltest('only one get_challenge_community exists, so the API call is unambiguous',async()=>{
  const n=(await db.query(`select count(*)::int as n from pg_proc p
    join pg_namespace s on s.oid=p.pronamespace
    where s.nspname='public' and p.proname='get_challenge_community'`)).rows[0].n;
  assert.equal(n,1,'an overload would make PostgREST pick blindly between them');
});

sqltest('a day bigger than one page reports its real size on every page of it',async()=>{
  /* Day 1 gets 25 shared reflections: more than a 20-post page holds. */
  await db.exec(`INSERT INTO challenge_task_reflections(enrollment_id,task_id,reflection,shared,created_at)
    SELECT e.id, t.id, 'bulk ' || g, true, timestamptz '2026-12-20 08:00+05:30' + make_interval(mins => g)
    FROM offering_enrollments e
    JOIN offering_daily_tasks t ON t.day_number=1
    CROSS JOIN generate_series(1,22) g
    WHERE e.id=(SELECT id FROM offering_enrollments LIMIT 1)`);

  const total=(await call(`p_limit => 50, p_order => 'day', p_day => 1`)).length;
  assert.equal(total,25,'3 from the seed plus 22 more');

  const page=await call(`p_limit => 20, p_order => 'day'`);
  assert.equal(page.length,20,'a page is still a page');
  assert.ok(page.every(r=>r.day_number===1),'a day this big fills the page on its own');
  assert.ok(page.every(r=>r.day_total===25),
    'every row must carry the day’s real size, or the heading counts its own page');

  /* The next page continues the same day and still reports 25. */
  const last=page.at(-1);
  const next=await call(`p_limit => 20, p_order => 'day', p_before => '${last.created_at}'::timestamptz, p_before_id => '${last.post_id}'::uuid, p_cursor_day => ${last.day_number}`);
  assert.equal(next.filter(r=>r.day_number===1).length,5,'the remaining five of Day 1');
  assert.ok(next.filter(r=>r.day_number===1).every(r=>r.day_total===25));
  assert.ok(next.some(r=>r.day_number>1),'and then the page moves on to the next day');
});

sqltest('the day size counts the whole day, not what is left after the cursor',async()=>{
  const page=await call(`p_limit => 2, p_order => 'day', p_day => 1`);
  const last=page.at(-1);
  const next=await call(`p_limit => 2, p_order => 'day', p_day => 1, p_before => '${last.created_at}'::timestamptz, p_before_id => '${last.post_id}'::uuid, p_cursor_day => 1`);
  assert.ok(next.every(r=>r.day_total===25),'paging must not shrink the day it is paging through');
});

sqltest('a hidden reflection is gone from the day size too',async()=>{
  await db.exec(`UPDATE challenge_task_reflections SET shared=false
    WHERE reflection='bulk 1'`);
  const page=await call(`p_limit => 1, p_order => 'day', p_day => 1`);
  assert.equal(page[0].day_total,24,'the size follows what is visible, never a stored tally');
});
