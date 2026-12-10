const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const enabled=!!PGlite;

/**
 * 031_real_30_day_task_plan.sql against a real Postgres.
 *
 * The risk this file guards is not the wording: it is that replacing the task
 * rows would detach every member's saved progress. The tasks are referenced by
 * id from offering_task_completions, so the migration must update in place.
 */
const PLAN = fs.readFileSync('database/migrations/031_real_30_day_task_plan.sql','utf8');

/* 016's shape, with its placeholder plan, and one member part-way through. */
const STUB = `
CREATE TABLE offerings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text UNIQUE);
CREATE TABLE offering_daily_tasks(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id uuid NOT NULL REFERENCES offerings(id),
  day_number integer NOT NULL CHECK(day_number BETWEEN 1 AND 30),
  title text NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 150),
  instructions text NOT NULL CHECK(char_length(btrim(instructions)) BETWEEN 1 AND 5000),
  UNIQUE(offering_id,day_number));
CREATE TABLE offering_task_completions(
  enrollment_id uuid NOT NULL,
  task_id uuid NOT NULL REFERENCES offering_daily_tasks(id),
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(enrollment_id,task_id));
INSERT INTO offerings(code) VALUES ('FSP-30DC');
INSERT INTO offering_daily_tasks(offering_id,day_number,title,instructions)
SELECT o.id, d, 'Day ' || d || ': placeholder', 'placeholder instructions'
FROM offerings o, generate_series(1,30) AS d WHERE o.code='FSP-30DC';
/* A member who has saved the first five days. */
INSERT INTO offering_task_completions(enrollment_id,task_id)
SELECT '11111111-1111-1111-1111-111111111111'::uuid, id
FROM offering_daily_tasks WHERE day_number <= 5;
`;

const sqltest=(name,fn)=>test(name,{skip:enabled?false:'PGlite unavailable'},fn);

let db, idsBefore;
if(enabled) test.before(async()=>{
  db=new PGlite();
  await db.exec(STUB);
  idsBefore=(await db.query('select day_number,id from offering_daily_tasks order by day_number')).rows;
  await db.exec(PLAN);
});
if(enabled) test.after(async()=>{ await db?.close(); });

sqltest('all thirty days carry the real plan and none of the placeholder',async()=>{
  const rows=(await db.query('select day_number,title,instructions from offering_daily_tasks order by day_number')).rows;
  assert.equal(rows.length,30);
  assert.deepEqual(rows.map(r=>r.day_number),[...Array(30)].map((_,i)=>i+1),'every day 1-30 is present');
  for(const row of rows){
    assert.doesNotMatch(row.title,/placeholder/i,`day ${row.day_number} still reads as a placeholder`);
    assert.doesNotMatch(row.instructions,/placeholder/i);
  }
});

sqltest('the day the member is on is the day they were promised',async()=>{
  const day=async n=>(await db.query('select title,instructions from offering_daily_tasks where day_number=$1',[n])).rows[0];
  assert.match((await day(1)).instructions,/one-line facilitator identity/);
  assert.match((await day(9)).instructions,/keeps checking their mobile/,'all three situations must survive');
  assert.match((await day(9)).instructions,/Situation 3 - The participant who joins late/,'the third situation was mislabelled "1" in the source');
  assert.match((await day(20)).instructions,/3-hour or a 1-day proposal/);
  assert.match((await day(26)).instructions,/Upload the video on YouTube/);
  assert.match((await day(30)).instructions,/Before vs after/);
});

sqltest('saved progress is never detached: the task rows keep their ids',async()=>{
  const after=(await db.query('select day_number,id from offering_daily_tasks order by day_number')).rows;
  assert.deepEqual(after,idsBefore,'updating in place is the whole point; re-inserting would orphan completions');
  const done=(await db.query(`select count(*)::int as n from offering_task_completions c
    join offering_daily_tasks t on t.id=c.task_id`)).rows[0].n;
  assert.equal(done,5,'the member who had saved five days still has five days saved');
});

sqltest('no title repeats the day number the screens already show',async()=>{
  const rows=(await db.query(`select day_number,title from offering_daily_tasks
    where title ilike 'Day %'`)).rows;
  assert.deepEqual(rows,[],'"Day 7" beside "Day 7: ..." read as a stutter');
});

sqltest('every title and instruction fits what the table accepts',async()=>{
  const bad=(await db.query(`select day_number from offering_daily_tasks
    where char_length(btrim(title)) NOT BETWEEN 1 AND 150
       or char_length(btrim(instructions)) NOT BETWEEN 1 AND 5000`)).rows;
  assert.deepEqual(bad,[]);
});

sqltest('running it again changes nothing',async()=>{
  const before=(await db.query('select id,day_number,title,instructions from offering_daily_tasks order by day_number')).rows;
  await db.exec(PLAN);
  assert.deepEqual((await db.query('select id,day_number,title,instructions from offering_daily_tasks order by day_number')).rows,before);
});

sqltest('it refuses to run when the challenge offering is missing',async()=>{
  const other=new PGlite();
  await other.exec(STUB.replace("INSERT INTO offerings(code) VALUES ('FSP-30DC');",''));
  await assert.rejects(other.exec(PLAN),/FSP-30DC offering does not exist|Expected 30 daily tasks/);
  await other.close();
});

sqltest('no day leaves a member guessing what to actually produce',async()=>{
  const rows=(await db.query('select day_number,instructions from offering_daily_tasks order by day_number')).rows;
  /* "Write a letter." and "Complete your BEST rating." both shipped once. A
     task a member opens at 6am has to say what they are handing in. Every
     offender is listed, so they get fixed in one pass rather than one a run. */
  const thin=rows.filter(r=>r.instructions.length<60)
    .map(r=>`day ${r.day_number}: "${r.instructions}"`);
  assert.deepEqual(thin,[],'too thin to act on:\n'+thin.join('\n'));
});

sqltest('the rating days say what to produce without inventing the model',async()=>{
  const day=async n=>(await db.query('select instructions from offering_daily_tasks where day_number=$1',[n])).rows[0];
  for(const [n,model] of [[6,'BEST'],[7,'COACH'],[10,'IDEEA']]){
    const {instructions}=await day(n);
    assert.match(instructions,new RegExp(`score for each letter of ${model}`),`day ${n} must ask for a score per letter`);
    assert.match(instructions,/one real example/,`day ${n} must ask for evidence, not just a number`);
    assert.match(instructions,/two weakest letters/,`day ${n} must turn the score into an action`);
    /* FSP teaches what the letters mean in the live session. The task must not
       put a guessed expansion of the acronym on screen. */
    assert.doesNotMatch(instructions,/stands for|means:/i,`day ${n} must not invent what ${model} expands to`);
  }
});

sqltest('the Day 8 letter is read back on Day 30',async()=>{
  const read=async n=>(await db.query('select instructions from offering_daily_tasks where day_number=$1',[n])).rows[0].instructions;
  assert.match(await read(8),/dated one year from today/);
  assert.match(await read(8),/read it again on Day 30/);
  assert.match(await read(30),/letter you wrote to yourself on Day 8/,'the loop must close, or Day 8 was busywork');
});

sqltest('Day 14 asks for three briefing points and three debriefing points',async()=>{
  const {instructions}=(await db.query('select instructions from offering_daily_tasks where day_number=14')).rows[0];
  assert.match(instructions,/3 briefing points/);
  assert.match(instructions,/3 debriefing points/);
});
