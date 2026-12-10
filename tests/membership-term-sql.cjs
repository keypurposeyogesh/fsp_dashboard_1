const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const enabled=!!PGlite;

/**
 * 029_membership_term_six_months.sql against a real Postgres.
 *
 * Three different RPCs grant a membership, and before 029 two of them ignored
 * the Super Admin setting entirely. The point of these tests is that all three
 * now answer the same question the same way, and that the migration refuses to
 * commit if any of them is left behind.
 */
const sql = file => fs.readFileSync('database/migrations/' + file, 'utf8');
const MIGRATION = sql('029_membership_term_six_months.sql');

let db;
const value = async (query, args=[]) => (await db.query(query, args)).rows[0].value;

/* The smallest world 029 needs: the settings table and three functions that
   grant a term the way the real ones do. */
const STUB = `
CREATE TABLE app_settings(key text PRIMARY KEY, value jsonb NOT NULL);
INSERT INTO app_settings(key,value) VALUES ('membership_term_months','{"months": 12}');
CREATE TABLE memberships(id serial PRIMARY KEY, member_id int, start_date date, end_date date, status text);

-- 005: reads the setting, but falls back to twelve.
CREATE FUNCTION public.review_application(p_member int) RETURNS date
LANGUAGE plpgsql AS $f$
DECLARE v_months int; v_end date;
BEGIN
  SELECT COALESCE((value->>'months')::int, 12) INTO v_months FROM public.app_settings WHERE key='membership_term_months';
  v_months := COALESCE(v_months, 12);
  v_end := (CURRENT_DATE + make_interval(months => v_months))::date;
  RETURN v_end;
END; $f$;

-- 008: a hard-coded year, and a message that states the length.
CREATE FUNCTION public.review_enrollment_payment(p_member int) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v_end date; v_message text;
BEGIN
  v_end := (CURRENT_DATE + interval '1 year')::date;
  v_message := 'Your qualifying course payment has activated your one-year FSP membership.';
  RETURN v_end::text || '|' || v_message;
END; $f$;

-- 020: a hard-coded year from a chosen start date.
CREATE FUNCTION public.admin_save_membership(p_start date) RETURNS date
LANGUAGE plpgsql AS $f$
DECLARE v_end date;
BEGIN
  v_end := (p_start + interval '1 year')::date;
  RETURN v_end;
END; $f$;
`;

async function fresh() {
  const fresh = new PGlite();
  await fresh.exec(`CREATE ROLE anon; CREATE ROLE authenticated;`);
  await fresh.exec(STUB);
  return fresh;
}

if (enabled) test.before(async () => {
  db = await fresh();
  await db.exec(MIGRATION);
});
if (enabled) test.after(async () => { await db?.close(); });

const sqltest = (name, fn) => test(name, { skip: enabled ? false : 'PGlite unavailable' }, fn);

sqltest('the stored term becomes six months', async () => {
  assert.equal(await value(`select value->>'months' as value from app_settings where key='membership_term_months'`), '6');
  assert.equal(await value('select public.membership_term_months() as value'), 6);
});

sqltest('every path that grants a membership gives the same six months', async () => {
  const expected = await value(`select (CURRENT_DATE + interval '6 months')::date as value`);
  assert.deepEqual(await value('select public.review_application(1) as value'), expected);
  assert.deepEqual(await value('select public.admin_save_membership(CURRENT_DATE) as value'), expected);
  const [end, message] = (await value('select public.review_enrollment_payment(1) as value')).split('|');
  assert.equal(end, expected.toISOString().slice(0, 10));
  /* The member is told the length they were actually given. */
  assert.match(message, /activated your 6-month FSP membership/);
  assert.doesNotMatch(message, /one-year/);
});

sqltest('a start date in the past still ends six months after it, not after today', async () => {
  const end = await value(`select public.admin_save_membership(DATE '2026-01-15') as value`);
  assert.equal(end.toISOString().slice(0, 10), '2026-07-15');
});

sqltest('changing the setting moves every path at once', async () => {
  await db.query(`update app_settings set value='{"months": 9}' where key='membership_term_months'`);
  const expected = await value(`select (CURRENT_DATE + interval '9 months')::date as value`);
  assert.equal(await value('select public.membership_term_months() as value'), 9);
  assert.deepEqual(await value('select public.review_application(1) as value'), expected);
  assert.deepEqual(await value('select public.admin_save_membership(CURRENT_DATE) as value'), expected);
  assert.match(await value('select public.review_enrollment_payment(1) as value'), /9-month/);
});

sqltest('a nonsense stored term can never produce a membership that is already over', async () => {
  for (const stored of ['{"months": 0}', '{"months": -5}', '{"months": 900}', '{"wrong": 6}', '{}']) {
    await db.query('update app_settings set value=$1 where key=$2', [stored, 'membership_term_months']);
    const months = await value('select public.membership_term_months() as value');
    assert.ok(months >= 1 && months <= 60, `${stored} produced ${months}`);
    const end = await value('select public.admin_save_membership(CURRENT_DATE) as value');
    assert.ok(end > new Date(Date.now() - 86400000), `${stored} produced an end date of ${end}`);
  }
  /* A missing row falls back to six, not to nothing. */
  await db.query(`delete from app_settings where key='membership_term_months'`);
  assert.equal(await value('select public.membership_term_months() as value'), 6);
  await db.query(`insert into app_settings(key,value) values('membership_term_months','{"months": 6}')`);
});

sqltest('running the migration again changes nothing and never fails', async () => {
  const before = await value('select public.admin_save_membership(CURRENT_DATE) as value');
  await db.exec(MIGRATION);
  await db.exec(MIGRATION);
  assert.deepEqual(await value('select public.admin_save_membership(CURRENT_DATE) as value'), before);
  assert.equal(await value('select public.membership_term_months() as value'), 6);
});

sqltest('a term an administrator chose later is not reset to six', async () => {
  const other = await fresh();
  await other.exec(MIGRATION);
  await other.query(`update app_settings set value='{"months": 18}' where key='membership_term_months'`);
  await other.exec(MIGRATION);
  const row = await other.query(`select value->>'months' as months from app_settings where key='membership_term_months'`);
  assert.equal(row.rows[0].months, '18', 'a deliberate choice must survive a re-run');
  await other.close();
});

sqltest('a function that sets its own term aborts the migration instead of being missed', async () => {
  const other = new PGlite();
  await other.exec(`CREATE ROLE anon; CREATE ROLE authenticated;`);
  await other.exec(STUB);
  /* Someone has given this one a term the migration cannot recognise. */
  await other.exec(`CREATE OR REPLACE FUNCTION public.admin_save_membership(p_start date) RETURNS date
    LANGUAGE plpgsql AS $f$ BEGIN RETURN (p_start + interval '18 months')::date; END; $f$;`);
  await assert.rejects(other.exec(MIGRATION), /admin_save_membership/);
  /* The whole migration rolled back: nothing half-applied. */
  await other.exec('ROLLBACK');
  assert.equal((await other.query(`select value->>'months' as m from app_settings where key='membership_term_months'`)).rows[0].m, '12');
  assert.equal((await other.query(`select count(*)::int as n from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace
    where ns.nspname='public' and p.proname='membership_term_months'`)).rows[0].n, 0,
    'the helper must not survive a failed migration');
  await other.close();
});

sqltest('the migration refuses to run before the functions it rewrites exist', async () => {
  const other = new PGlite();
  await other.exec(`CREATE ROLE anon; CREATE ROLE authenticated;`);
  await other.exec(`CREATE TABLE app_settings(key text PRIMARY KEY, value jsonb NOT NULL);`);
  await assert.rejects(other.exec(MIGRATION), /Run migrations 005, 008 and 020 first/);
  await other.close();
});

sqltest('no membership row is touched', async () => {
  const other = await fresh();
  await other.query(`insert into memberships(member_id,start_date,end_date,status)
    values (1, DATE '2026-08-12', DATE '2027-08-12', 'active'), (2, DATE '2026-03-03', DATE '2027-03-03', 'active')`);
  const before = (await other.query('select * from memberships order by member_id')).rows;
  await other.exec(MIGRATION);
  const after = (await other.query('select * from memberships order by member_id')).rows;
  assert.deepEqual(after, before, 'existing memberships must keep the dates they were given');
  await other.close();
});
