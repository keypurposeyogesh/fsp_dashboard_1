const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const enabled=!!PGlite;

/**
 * 033_community_day_digest.sql against a real Postgres.
 *
 * The digest exists so one busy day cannot bury the rest. These tests load a
 * day far bigger than the page and check that the day still reports its real
 * size, that only its newest few come back, and that the days keep climbing.
 */
const BY_DAY = fs.readFileSync('database/migrations/032_community_by_day.sql','utf8');
const DIGEST = fs.readFileSync('database/migrations/033_community_day_digest.sql','utf8');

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
INSERT INTO users(name) VALUES ('Yogesh waran');
INSERT INTO members(user_id,first_name) SELECT id,'Yogesh' FROM users;
INSERT INTO offering_enrollments(member_id,offering_id,status)
SELECT m.id,o.id,'active' FROM members m, offerings o WHERE o.code='FSP-30DC';
`;

/* Day 1 is huge; days 2-14 hold three each. Day 15 holds one. */
const SEED = `
INSERT INTO challenge_task_reflections(enrollment_id,task_id,reflection,shared,created_at)
SELECT e.id, t.id, 'day1 #' || g, true, timestamptz '2026-12-01 08:00+05:30' + make_interval(mins => g)
FROM offering_enrollments e, offering_daily_tasks t, generate_series(1,25) g WHERE t.day_number=1;

INSERT INTO challenge_task_reflections(enrollment_id,task_id,reflection,shared,created_at)
SELECT e.id, t.id, 'day' || t.day_number || ' #' || g, true,
       timestamptz '2026-12-02 08:00+05:30' + make_interval(hours => t.day_number, mins => g)
FROM offering_enrollments e, offering_daily_tasks t, generate_series(1,3) g WHERE t.day_number BETWEEN 2 AND 14;

INSERT INTO challenge_task_reflections(enrollment_id,task_id,reflection,shared,created_at)
SELECT e.id, t.id, 'day15 only', true, timestamptz '2026-12-16 08:00+05:30'
FROM offering_enrollments e, offering_daily_tasks t WHERE t.day_number=15;
`;

const sqltest=(name,fn)=>test(name,{skip:enabled?false:'PGlite unavailable'},fn);

let db;
const digest=async(args='')=>(await db.query(`select public.get_challenge_community_digest(${args}) as j`)).rows[0].j;

if(enabled) test.before(async()=>{
  db=new PGlite();
  await db.exec(STUB);
  await db.exec(BY_DAY);
  await db.exec(DIGEST);
  await db.exec(SEED);
  await db.exec(`INSERT INTO _who SELECT id FROM users LIMIT 1`);
});
if(enabled) test.after(async()=>{ await db?.close(); });

sqltest('a day with 25 reflections no longer swallows the page',async()=>{
  const days=await digest();
  assert.equal(days.length,10,'ten days, not one day ten times over');
  assert.deepEqual(days.map(d=>d.day_number),[1,2,3,4,5,6,7,8,9,10]);
  assert.equal(days[0].day_total,25,'Day 1 reports what it really holds');
  assert.equal(days[0].posts.length,2,'but shows only its newest two');
});

sqltest('the two shown are the newest, which is what "last updated" means',async()=>{
  const [dayOne]=await digest();
  assert.deepEqual(dayOne.posts.map(p=>p.reflection),['day1 #25','day1 #24']);
  const times=dayOne.posts.map(p=>Date.parse(p.created_at));
  assert.ok(times[0]>times[1],'newest first');
});

sqltest('a day smaller than the cut is returned whole, with no "more" to find',async()=>{
  const days=await digest(`p_days => 30`);
  const fifteen=days.find(d=>d.day_number===15);
  assert.equal(fifteen.day_total,1);
  assert.equal(fifteen.posts.length,1,'one reflection, shown');
  const two=days.find(d=>d.day_number===2);
  assert.equal(two.day_total,3);
  assert.equal(two.posts.length,2,'three held, two shown, one behind Show more');
});

sqltest('paging walks forward through the days and repeats none',async()=>{
  const first=await digest();
  const next=await digest(`p_after_day => ${first.at(-1).day_number}`);
  assert.deepEqual(next.map(d=>d.day_number),[11,12,13,14,15]);
  assert.equal(next.at(-1).day_number,15,'and stops where the reflections stop');
  const overlap=next.filter(d=>first.some(f=>f.day_number===d.day_number));
  assert.deepEqual(overlap,[],'a day must not appear on two pages');
});

sqltest('the day size is counted before the cut, not after it',async()=>{
  /* With one post per day requested, Day 1 must still say 25. */
  const [dayOne]=await digest(`p_per_day => 1`);
  assert.equal(dayOne.posts.length,1);
  assert.equal(dayOne.day_total,25,'showing less must not make the day look smaller');
});

sqltest('hiding a reflection shrinks the day and can change which two show',async()=>{
  await db.exec(`UPDATE challenge_task_reflections SET shared=false WHERE reflection='day1 #25'`);
  const [dayOne]=await digest();
  assert.equal(dayOne.day_total,24);
  assert.deepEqual(dayOne.posts.map(p=>p.reflection),['day1 #24','day1 #23']);
  await db.exec(`UPDATE challenge_task_reflections SET shared=true WHERE reflection='day1 #25'`);
});

sqltest('the digest carries what a post needs to be rendered',async()=>{
  const [dayOne]=await digest();
  const post=dayOne.posts[0];
  for(const field of ['post_id','author_name','day_number','task_title','reflection','created_at','can_hide'])
    assert.ok(field in post,`a post without ${field} cannot be drawn`);
  assert.ok(!('rank' in post),'the internal ranking must not leak to the client');
});

sqltest('a nonsense digest page is refused rather than guessed at',async()=>{
  for(const args of [`p_days => 0`,`p_days => 31`,`p_per_day => 0`,`p_per_day => 11`,`p_after_day => 0`,`p_after_day => 31`]){
    await assert.rejects(digest(args),/Invalid digest page/,`"${args}" should have been refused`);
    await db.exec('ROLLBACK').catch(()=>{});
  }
});

sqltest('a signed-out reader gets no digest',async()=>{
  await db.exec('DELETE FROM _who');
  await assert.rejects(digest(),/Please sign in/);
  await db.exec('ROLLBACK').catch(()=>{});
  await db.exec(`INSERT INTO _who SELECT id FROM users LIMIT 1`);
});

sqltest('the digest refuses to be installed without the day page it links to',async()=>{
  const other=new PGlite();
  await other.exec(STUB);
  await assert.rejects(other.exec(DIGEST),/Run 032_community_by_day\.sql first/);
  await other.close();
});
