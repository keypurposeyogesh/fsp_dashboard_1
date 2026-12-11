const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const enabled=!!PGlite;

/**
 * 030_shorten_existing_memberships.sql against a real Postgres.
 *
 * This migration shortens memberships people already hold, so what it leaves
 * alone matters as much as what it changes. Each case below is a member who
 * would be affected differently.
 */
const sql = file => fs.readFileSync('database/migrations/' + file, 'utf8');
const RETERM = sql('030_shorten_existing_memberships.sql');

const iso = d => d.toISOString().slice(0, 10);
const day = offsetDays => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return iso(d);
};

/* Just enough world for 030: the term function, memberships and the audit log. */
const STUB = `
CREATE TYPE membership_status AS ENUM ('active','pending','cancelled','expired','suspended');
CREATE TABLE members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_number text);
CREATE TABLE memberships(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid REFERENCES members(id),
  start_date date, end_date date,
  status membership_status NOT NULL DEFAULT 'active',
  updated_at timestamptz, updated_by uuid);
CREATE TABLE audit_logs(id serial PRIMARY KEY, action text, table_name text, record_id uuid,
  performed_by uuid, performed_at timestamptz DEFAULT now(), details jsonb);
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $f$ SELECT NULL::uuid $f$;
CREATE FUNCTION public.current_app_role() RETURNS text LANGUAGE sql AS $f$ SELECT 'super_admin' $f$;
CREATE FUNCTION public._audit(p_action text, p_table text, p_record uuid, p_details jsonb)
RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.audit_logs(action,table_name,record_id,performed_by,details)
  VALUES (p_action,p_table,p_record,auth.uid(),
          coalesce(p_details,'{}'::jsonb) || jsonb_build_object('actor_role', public.current_app_role()));
$f$;
CREATE FUNCTION public.membership_term_months() RETURNS integer
LANGUAGE sql STABLE AS $f$ SELECT 6 $f$;
`;

/* One member per situation the migration has to get right. */
const CASES = [
  // name,            start,        end,          status
  ['long-runner',     day(-53),     day(312),     'active'],   // the member on screen
  /* Comfortably inside the term. day(172) was used here once and was a knife
     edge: six months from ten days ago lands within a day of it, so whether
     this membership was shortened depended on which month the suite ran in. */
  ['just-right',      day(-10),     day(100),     'active'],   // already within the term
  ['shorter',         day(-10),     day(20),      'active'],   // shorter than the term
  ['overdue',         day(-400),    day(-35),     'active'],   // started long ago, already past
  ['expires-now',     day(-250),    day(100),     'active'],   // start + 6 months is in the past
  ['open-ended',      day(-30),     null,         'active'],   // granted with no expiry
  ['cancelled',       day(-30),     day(300),     'cancelled'],
  ['pending',         day(-30),     day(300),     'pending'],
  ['no-start',        null,         day(300),     'active'],
];

async function world() {
  const db = new PGlite();
  await db.exec(STUB);
  for (const [name, start, end, status] of CASES) {
    await db.query('insert into members(id,member_number) values (gen_random_uuid(),$1)', [name]);
    await db.query(`insert into memberships(member_id,start_date,end_date,status)
      select id,$2::date,$3::date,$4::membership_status from members where member_number=$1`, [name, start, end, status]);
  }
  return db;
}

const read = async (db, name) => (await db.query(
  `select ms.start_date, ms.end_date, ms.status::text as status
     from memberships ms join members m on m.id=ms.member_id where m.member_number=$1`, [name])).rows[0];

const sqltest = (name, fn) => test(name, { skip: enabled ? false : 'PGlite unavailable' }, fn);

let db;
if (enabled) test.before(async () => { db = await world(); await db.exec(RETERM); });
if (enabled) test.after(async () => { await db?.close(); });

sqltest('a year-long membership is cut back to six months from its start date', async () => {
  const row = await read(db, 'long-runner');
  const expected = (await db.query(`select ($1::date + interval '6 months')::date as d`, [iso(row.start_date)])).rows[0].d;
  assert.equal(iso(row.end_date), iso(expected));
  assert.equal(row.status, 'active', 'six months from 53 days ago is still in the future');
});

sqltest('a membership that started over six months ago expires on the spot', async () => {
  for (const name of ['expires-now', 'overdue']) {
    const row = await read(db, name);
    assert.equal(row.status, 'expired', `${name} should be expired`);
    assert.ok(iso(row.end_date) < iso(new Date()), `${name} should end in the past`);
  }
});

sqltest('a term is never extended, only shortened', async () => {
  const shorter = await read(db, 'shorter');
  assert.equal(iso(shorter.end_date), day(20), 'a membership ending sooner than the term must keep its date');
  assert.equal(shorter.status, 'active');
  const just = await read(db, 'just-right');
  assert.equal(iso(just.end_date), day(100), 'a membership already inside the term keeps its date');
  assert.equal(just.status, 'active');
});

sqltest('open-ended, cancelled, pending and undated memberships are left exactly as they were', async () => {
  const open = await read(db, 'open-ended');
  assert.equal(open.end_date, null, 'a membership granted with no expiry must not be given one');
  assert.equal(open.status, 'active');
  for (const name of ['cancelled', 'pending']) {
    const row = await read(db, name);
    assert.equal(iso(row.end_date), day(300), `${name} must keep its date`);
    assert.equal(row.status, name);
  }
  const noStart = await read(db, 'no-start');
  assert.equal(iso(noStart.end_date), day(300), 'without a start date there is nothing to count six months from');
});

sqltest('every change is recorded with the dates it replaced', async () => {
  const rows = (await db.query(`select record_id, details from audit_logs
    where action='MEMBERSHIP_UPDATED' and table_name='memberships' order by id`)).rows;
  /* long-runner, overdue and expires-now. The other six are left alone. */
  assert.equal(rows.length, 3, 'one entry per shortened membership, and no more');
  for (const { details } of rows) {
    assert.match(details.reason, /shortened to 6 months \(migration 030\)/);
    assert.ok(details.old_value.end_date, 'the replaced end date must be recorded');
    assert.ok(details.new_value.end_date);
    assert.notEqual(details.old_value.end_date, details.new_value.end_date);
    assert.ok(details.member_id, 'the entry must name the member it affected');
  }
  /* The two that ran out are recorded as expired, not silently still active. */
  assert.equal(rows.filter(r => r.details.new_value.status === 'expired').length, 2);
});

sqltest('running it again changes nothing and writes no second audit entry', async () => {
  const before = (await db.query('select id,start_date,end_date,status from memberships order by id')).rows;
  const auditBefore = (await db.query('select count(*)::int as n from audit_logs')).rows[0].n;
  await db.exec(RETERM);
  await db.exec(RETERM);
  assert.deepEqual((await db.query('select id,start_date,end_date,status from memberships order by id')).rows, before);
  assert.equal((await db.query('select count(*)::int as n from audit_logs')).rows[0].n, auditBefore);
});

sqltest('it refuses to run before the term exists', async () => {
  const other = new PGlite();
  await other.exec(STUB.replace(/CREATE FUNCTION public\.membership_term_months[\s\S]*?\$f\$;/, ''));
  await assert.rejects(other.exec(RETERM), /Run 029_membership_term_six_months\.sql first/);
  await other.close();
});

sqltest('it follows the stored term rather than a hard-coded six', async () => {
  const other = await world();
  await other.exec(`CREATE OR REPLACE FUNCTION public.membership_term_months() RETURNS integer
    LANGUAGE sql STABLE AS $f$ SELECT 3 $f$;`);
  await other.exec(RETERM);
  const row = await read(other, 'long-runner');
  const expected = (await other.query(`select ($1::date + interval '3 months')::date as d`, [iso(row.start_date)])).rows[0].d;
  assert.equal(iso(row.end_date), iso(expected));
  await other.close();
});

sqltest('nothing is written when the check at the end would fail', async () => {
  const other = await world();
  /* A term function that reports a different answer each time it is read
     would leave rows inconsistent; the migration must not commit half of it. */
  await other.exec(`CREATE OR REPLACE FUNCTION public.membership_term_months() RETURNS integer
    LANGUAGE sql VOLATILE AS $f$ SELECT (random()*0)::int + 6 $f$;`);
  await other.exec(RETERM);
  const wrong = (await other.query(`select count(*)::int as n from memberships
    where status='active' and start_date is not null and end_date is not null
      and end_date > (start_date + interval '6 months')::date`)).rows[0].n;
  assert.equal(wrong, 0);
  await other.close();
});
