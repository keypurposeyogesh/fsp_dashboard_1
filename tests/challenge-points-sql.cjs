const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const enabled=!!PGlite;

/**
 * 028_challenge_points_v2.sql against a real Postgres.
 *
 * The staged points curve, the missed-day penalty, milestone confirmation and
 * the profile gate all have to agree with each other, so they are proved here
 * rather than only in the JavaScript mirror (tests/challenge-points.cjs).
 */
const member   = '00000000-0000-4000-8000-000000000001';
const admin    = '00000000-0000-4000-8000-000000000002';
const blank    = '00000000-0000-4000-8000-000000000003';
const idle     = '00000000-0000-4000-8000-000000000004';
const offering = '00000000-0000-4000-8000-000000000010';
const enrollment      = '00000000-0000-4000-8000-000000000020';
const blankEnrollment = '00000000-0000-4000-8000-000000000021';
const idleEnrollment  = '00000000-0000-4000-8000-000000000022';

let db, tasks;
const sql = file => fs.readFileSync('database/migrations/' + file, 'utf8');
const identity = id => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
const value = async (query, args=[]) => (await db.query(query, args)).rows[0].value;
const reward = async (id=enrollment) => (await value('select get_challenge_rewards($1) as value', [id]))[0];
const complete = (task, id=enrollment) => db.query(
  'select complete_daily_task($1,$2,$3,$4,$5)',
  [id, task.id, 'I practiced this task with a real group today.', 'I learned to pause before responding.', true]
);
/** A full profile for every required field in src/lib/profile.ts. */
const PROFILE = "'First','Last','+91 90000 00001','https://example.test/a.png','1 Street','City','State','600001','India','Facilitator'";

if (enabled) test.before(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  CREATE TABLE users(id uuid PRIMARY KEY,email text,name text,role text,is_active boolean DEFAULT true);
  CREATE TABLE members(id uuid PRIMARY KEY,user_id uuid REFERENCES users(id),member_number text,
    first_name text,last_name text,phone text,avatar_url text,address text,city text,state text,
    postal_code text,country text,occupation text,organization text);
  CREATE TABLE offerings(id uuid PRIMARY KEY,code text,title text);
  CREATE TABLE offering_enrollments(id uuid PRIMARY KEY,member_id uuid REFERENCES members(id),
    offering_id uuid REFERENCES offerings(id),status text,reviewed_at timestamptz,created_at timestamptz DEFAULT now());
  CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$SELECT coalesce((SELECT role IN ('admin','super_admin') FROM users WHERE id=auth.uid() AND is_active),false)$$;
  CREATE FUNCTION public._audit(text,text,uuid,jsonb) RETURNS void LANGUAGE sql AS $$SELECT$$;
  INSERT INTO users VALUES
    ('${member}','member@example.test','Member One','member',true),
    ('${admin}','admin@example.test','Admin','super_admin',true),
    ('${blank}','blank@example.test','Blank Profile','member',true),
    ('${idle}','idle@example.test','Idle Member','member',true);
  INSERT INTO members(id,user_id,first_name,last_name,phone,avatar_url,address,city,state,postal_code,country,occupation) VALUES
    ('${member}','${member}',${PROFILE}),
    ('${idle}','${idle}',${PROFILE});
  INSERT INTO members(id,user_id,first_name,last_name) VALUES ('${blank}','${blank}','Blank','Profile');
  INSERT INTO offerings VALUES('${offering}','FSP-30DC','30 Day Challenge');`);
  for (const file of ['016_course_daily_tasks.sql','022_challenge_rewards.sql','023_challenge_reflections.sql','024_single_task_explanation.sql'])
    await db.exec(sql(file));
  await db.exec(`INSERT INTO offering_enrollments(id,member_id,offering_id,status) VALUES
    ('${enrollment}','${member}','${offering}','active'),
    ('${blankEnrollment}','${blank}','${offering}','active'),
    ('${idleEnrollment}','${idle}','${offering}','active')`);
  tasks = (await db.query('select id,day_number from offering_daily_tasks order by day_number')).rows;
  // Ten tasks saved under the old flat model, so the 028 backfill has history
  // to confirm rather than a clean slate.
  await identity(member);
  for (const task of tasks.slice(0, 10)) await complete(task);
  // Five days of the window have already passed with nothing saved on them.
  await db.exec(`update challenge_reward_windows set started_at=now()-interval '5 days' where enrollment_id='${enrollment}'`);
  await db.exec(`update challenge_reward_windows set started_at=now()-interval '41 days',deadline_at=now()-interval '1 day' where enrollment_id='${idleEnrollment}'`);
  await db.exec(sql('028_challenge_points_v2.sql'));
  await identity(member);
});
if (enabled) test.after(async () => db.close());
const sqltest = (name, fn) => test(name, { skip: !enabled }, fn);

sqltest('the points schedule is 50 for days 1-20 and 100 for days 21-30', async () => {
  for (const [day, points] of [[1,50],[10,50],[11,50],[20,50],[21,100],[30,100],[31,0],[0,0]])
    assert.equal(await value('select challenge_task_points($1) as value', [day]), points, `day ${day}`);
  for (const [done, confirmed] of [[0,0],[9,0],[10,500],[19,500],[20,1000],[29,1000],[30,2000]])
    assert.equal(await value('select challenge_confirmed_points($1) as value', [done]), confirmed, `after ${done}`);
  assert.equal(await value('select sum(challenge_task_points(day_number))::int as value from offering_daily_tasks'), 2000);
});

sqltest('the migration backfills milestones already earned, timed from the task that crossed them', async () => {
  const rows = (await db.query('select milestone,points,confirmed_at from challenge_point_confirmations where enrollment_id=$1 order by milestone', [enrollment])).rows;
  assert.deepEqual(rows.map(r => [r.milestone, r.points]), [[10, 500]]);
  const tenth = await value('select max(c.completed_at)::text as value from offering_task_completions c join offering_daily_tasks t on t.id=c.task_id where c.enrollment_id=$1', [enrollment]);
  assert.equal(new Date(rows[0].confirmed_at).toISOString(), new Date(tenth).toISOString());
});

sqltest('re-running the migration changes no balance and no confirmation timestamp', async () => {
  // server_now is the clock snapshot and always moves; everything else must not.
  const settled = row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'server_now'));
  const before = settled(await reward());
  const stamps = (await db.query('select milestone,confirmed_at from challenge_point_confirmations order by enrollment_id,milestone')).rows;
  await db.exec(sql('028_challenge_points_v2.sql'));
  await identity(member);
  assert.deepEqual(settled(await reward()), before);
  assert.deepEqual((await db.query('select milestone,confirmed_at from challenge_point_confirmations order by enrollment_id,milestone')).rows, stamps);
});

sqltest('ten tasks earn 500 confirmed points that are not yet redeemable, less the missed days', async () => {
  const r = await reward();
  assert.equal(r.completed_tasks, 10);
  assert.equal(r.earned_points, 500);
  assert.equal(r.confirmed_points, 500);
  assert.equal(r.pending_points, 0);
  assert.equal(r.missed_days, 5);
  assert.equal(r.penalty_points, 250);
  assert.equal(r.net_points, 250);
  // Confirmed is not redeemable: that only opens at task 30.
  assert.equal(r.redeemable_points, 0);
  assert.equal(r.available_points, 0);
  assert.equal(r.next_milestone, 20);
  assert.deepEqual(r.blocks.map(b => [b.milestone, b.completed, b.confirmed]), [[10,10,true],[20,0,false],[30,0,false]]);
});

sqltest('points earned past a milestone stay pending until the next milestone confirms them', async () => {
  for (const task of tasks.slice(10, 15)) await complete(task);
  const r = await reward();
  assert.equal(r.completed_tasks, 15);
  assert.equal(r.earned_points, 750);
  assert.equal(r.confirmed_points, 500);
  assert.equal(r.pending_points, 250);
  assert.equal(r.next_milestone, 20);
  assert.equal(await value('select count(*)::int as value from challenge_point_confirmations where enrollment_id=$1', [enrollment]), 1);
});

sqltest('crossing task 20 confirms 1,000 points and writes one ledger row', async () => {
  for (const task of tasks.slice(15, 20)) await complete(task);
  const r = await reward();
  assert.equal(r.confirmed_points, 1000);
  assert.equal(r.earned_points, 1000);
  assert.equal(r.pending_points, 0);
  assert.equal(r.redeemable_points, 0);
  assert.deepEqual(
    (await db.query('select milestone,points from challenge_point_confirmations where enrollment_id=$1 order by milestone', [enrollment])).rows.map(r => [r.milestone, r.points]),
    [[10, 500], [20, 1000]]
  );
});

sqltest('the last ten tasks are worth 100 each and task 30 unlocks redemption', async () => {
  for (const task of tasks.slice(20, 29)) await complete(task);
  const before = await reward();
  assert.equal(before.earned_points, 1900);
  assert.equal(before.confirmed_points, 1000);
  assert.equal(before.redeemable_points, 0);

  const result = await value('select complete_daily_task($1,$2,$3,$4,$5) as value', [enrollment, tasks[29].id, 'I completed the final task with my group.', 'I learned to close a session well.', true]);
  assert.equal(result.completed, 30);
  assert.equal(result.milestone, 30);
  assert.equal(result.confirmed_points, 2000);

  const r = await reward();
  assert.equal(r.completed_tasks, 30);
  assert.equal(r.earned_points, 2000);
  assert.equal(r.confirmed_points, 2000);
  assert.equal(r.missed_days, 5);
  assert.equal(r.penalty_points, 250);
  // 2,000 confirmed less 250 deducted for the five days nothing was saved.
  assert.equal(r.redeemable_points, 1750);
  assert.equal(r.available_points, 1750);
  assert.equal(r.net_points, 1750);
  assert.equal(r.next_milestone, null);
  assert.equal(r.confirmations.length, 3);
});

sqltest('redemption caps at the balance left after deductions and stays idempotent', async () => {
  await identity(admin);
  await assert.rejects(db.query('select redeem_challenge_points($1,1800,$2,$3)', [enrollment, 'Invoice-over', '00000000-0000-4000-8000-000000000050']), /Not enough redeemable points/);
  const id = '00000000-0000-4000-8000-000000000051';
  assert.equal((await value('select redeem_challenge_points($1,1750,$2,$3) as value', [enrollment, 'Invoice-1', id])).success, true);
  assert.equal((await value('select redeem_challenge_points($1,1750,$2,$3) as value', [enrollment, 'Invoice-1', id])).duplicate, true);
  const r = await reward();
  assert.equal(r.redeemed_points, 1750);
  assert.equal(r.redeemable_points, 0);
  assert.equal(r.net_points, 0);
  await identity(member);
});

sqltest('a member who stops accrues 50 a day, goes negative, and stops at day 40', async () => {
  await identity(idle);
  const r = await reward(idleEnrollment);
  assert.equal(r.completed_tasks, 0);
  assert.equal(r.earned_points, 0);
  assert.equal(r.missed_days, 40, 'the penalty never runs past the 40-day window');
  assert.equal(r.penalty_points, 2000);
  assert.equal(r.net_points, -2000, 'the net balance is allowed to go negative');
  assert.equal(r.confirmed_points, 0);
  assert.equal(r.redeemable_points, 0);
  await identity(member);
});

sqltest('today is never counted as a missed day and a window opened today has no penalty', async () => {
  const today = await value("select public._challenge_missed_days(now(),now(),0,null,'[]'::jsonb) as value");
  assert.equal(today, 0);
  const yesterday = await value("select public._challenge_missed_days(now()-interval '1 day',now(),0,null,'[]'::jsonb) as value");
  assert.equal(yesterday, 1);
  // A task saved on the missed day clears that day.
  const saved = await value("select public._challenge_missed_days(now()-interval '1 day',now(),1,null,jsonb_build_array((now()-interval '1 day')::text)) as value");
  assert.equal(saved, 0);
});

sqltest('an incomplete profile cannot save a task, in the database as well as the UI', async () => {
  await identity(blank);
  assert.equal(await value('select public.profile_is_complete($1) as value', [blank]), false);
  assert.equal(await value('select public.profile_is_complete($1) as value', [member]), true);
  await assert.rejects(complete(tasks[0], blankEnrollment), /Complete your member profile/);
  assert.equal(await value('select count(*)::int as value from offering_task_completions where enrollment_id=$1', [blankEnrollment]), 0);

  // Only first name, phone, photo and occupation are required. Address, last
  // name and the rest stay empty here on purpose: if the gate still wanted
  // them, this call would be refused and the test would fail.
  await db.query(
    `update members set first_name=$2, phone=$2, avatar_url=$2, occupation=$2,
       last_name=null, address=null, city=null, state=null, postal_code=null, country=null
     where id=$1`, [blank, 'Filled in']);
  assert.equal(await value('select public.profile_is_complete($1) as value', [blank]), true);
  await complete(tasks[0], blankEnrollment);
  assert.equal((await reward(blankEnrollment)).completed_tasks, 1);

  // Each of the four closes the gate on its own; none of the optional ones do.
  for (const column of ['first_name', 'phone', 'avatar_url', 'occupation']) {
    await db.query(`update members set ${column}=$2 where id=$1`, [blank, '   ']);
    assert.equal(await value('select public.profile_is_complete($1) as value', [blank]), false, `${column} should be required`);
    await db.query(`update members set ${column}=$2 where id=$1`, [blank, 'Filled in']);
  }
  for (const column of ['last_name', 'address', 'city', 'state', 'postal_code', 'country']) {
    await db.query(`update members set ${column}=null where id=$1`, [blank]);
    assert.equal(await value('select public.profile_is_complete($1) as value', [blank]), true, `${column} should be optional`);
  }

  await db.query('update members set occupation=$2 where id=$1', [blank, '   ']);
  await assert.rejects(complete(tasks[1], blankEnrollment), /Complete your member profile/);
  await identity(member);
});

sqltest('the database and the application agree on which fields are required', async () => {
  const fs = require('node:fs'), ts = require('typescript');
  const mod = { exports: {} };
  new Function('require', 'exports', 'module', ts.transpileModule(fs.readFileSync('src/lib/profile.ts', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText)(() => ({}), mod.exports, mod);
  const required = [...mod.exports.REQUIRED_PROFILE_COLUMNS].sort();

  /* Read the columns the deployed function actually tests, rather than the
     migration file: this is what will refuse a member's task save. */
  const body = await value(`select pg_get_functiondef(p.oid) as value from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='profile_is_complete'`);
  const checked = [...new Set([...body.matchAll(/coalesce\(m\.([a-z_]+),/g)].map(m => m[1]))].sort();
  assert.deepEqual(checked, required,
    'profile_is_complete() and REQUIRED_PROFILE_COLUMNS disagree; a member would pass the form and still be refused');
});

sqltest('the admin overview lists every member with points and rejects members', async () => {
  await assert.rejects(db.query('select get_challenge_points_overview()'), /Administrator access required/);
  await identity(admin);
  const rows = await value('select get_challenge_points_overview() as value');
  assert.equal(rows.length, 3, 'one row per active challenge enrollment');
  const mine = rows.find(row => row.enrollment_id === enrollment);
  assert.equal(mine.email, 'member@example.test');
  assert.equal(mine.name, 'First Last');
  assert.equal(mine.offering_title, '30 Day Challenge');
  assert.equal(mine.completed_tasks, 30);
  assert.equal(mine.confirmed_points, 2000);
  assert.equal(mine.redeemed_points, 1750);
  assert.equal(mine.profile_complete, true);
  assert.ok(mine.last_task_at, 'the overview shows when the member last did something');
  // Sorted by net points, highest first; the member who stopped is last.
  assert.equal(rows.at(-1).enrollment_id, idleEnrollment);
  await identity(member);
});

sqltest('members cannot write their own points, confirmations or deductions', async () => {
  await db.exec('SET ROLE authenticated');
  for (const statement of [
    'insert into challenge_point_confirmations(enrollment_id,milestone,points) values(gen_random_uuid(),30,2000)',
    'delete from challenge_point_confirmations',
    'update challenge_point_confirmations set points=9999',
    'delete from challenge_point_redemptions',
    'delete from offering_task_completions',
  ]) await assert.rejects(db.exec(statement), /permission denied/, statement);
  await db.exec('RESET ROLE');
});

sqltest('anonymous and disabled accounts get no balance and no overview', async () => {
  await identity('');
  await assert.rejects(db.query('select get_challenge_rewards()'), /active account/);
  await assert.rejects(db.query('select get_challenge_points_overview()'), /Administrator access required/);
  await identity(member);
  await db.query('update users set is_active=false where id=$1', [member]);
  await assert.rejects(db.query('select get_challenge_rewards()'), /active account/);
  await db.query('update users set is_active=true where id=$1', [member]);
});
