const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript');

/**
 * The 30 days, as the calendar tab reads them.
 *
 * The thing most easily got wrong here is "missed". A missed day in this
 * challenge is a calendar DATE that ended with no saved task, not a task
 * number: tasks are taken in order, so task 5 is never skipped. Marking a
 * task as missed would tell a member something untrue about it, so these
 * tests pin that down along with the three states that do exist.
 */
function load(path) {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  new Function('require', 'exports', 'module', code)(
    name => name.includes('challenge-calendar') ? load('src/lib/challenge-calendar.ts') : require(name),
    mod.exports, mod);
  return mod.exports;
}

const { challengePlan, missedDays, planSummary } = load('src/lib/challenge-plan.ts');

const TASKS = Array.from({ length: 30 }, (_, i) => ({ day_number: i + 1, title: `Task ${i + 1}` }));

const reward = (over = {}) => ({
  completed_tasks: 7,
  window_open: true,
  completion_dates: Array.from({ length: 7 }, (_, i) => `2026-12-0${i + 1}T12:00:00+05:30`),
  missed_days: 0,
  penalty_points: 0,
  net_points: 350,
  earned_points: 350,
  ...over,
});

test('every task saved so far reads as saved', () => {
  const days = challengePlan(TASKS, reward());
  assert.equal(days.filter(d => d.state === 'saved').length, 7);
  assert.ok(days.slice(0, 7).every(d => d.state === 'saved'));
});

test('exactly one day is open, and it is the next one', () => {
  const days = challengePlan(TASKS, reward());
  const open = days.filter(d => d.state === 'open');
  assert.equal(open.length, 1, 'tasks are taken in order, so only one is open');
  assert.equal(open[0].day_number, 8);
});

test('no day is ever marked missed', () => {
  /* A member 7 tasks in who has missed 4 days still has no missed TASK. */
  const days = challengePlan(TASKS, reward({ missed_days: 4, penalty_points: 200 }));
  assert.deepEqual([...new Set(days.map(d => d.state))].sort(), ['locked', 'open', 'saved']);
});

test('the missed days are reported as a count, with what they cost', () => {
  assert.deepEqual(missedDays(reward({ missed_days: 4, penalty_points: 200 })), { days: 4, points: 200 });
  assert.deepEqual(missedDays(null), { days: 0, points: 0 });
});

test('a closed window leaves nothing open', () => {
  const days = challengePlan(TASKS, reward({ window_open: false }));
  assert.equal(days.filter(d => d.state === 'open').length, 0);
  assert.equal(days[7].state, 'locked');
});

test('a member who has not started sees 30 locked days and no crash', () => {
  const days = challengePlan(TASKS, null);
  assert.equal(days.length, 30);
  assert.ok(days.every(d => d.state === 'locked'));
  assert.equal(planSummary(days, null).saved, 0);
});

test('a saved day carries the IST date it was saved on', () => {
  const days = challengePlan(TASKS, reward());
  assert.equal(days[0].saved_on, '2026-12-01');
  assert.equal(days[7].saved_on, null, 'a day that is not saved has no date');
});

test('the shared counts come from the community, keyed by day', () => {
  const days = challengePlan(TASKS, reward(), new Map([[1, 4], [3, 6]]));
  assert.equal(days[0].shared, 4);
  assert.equal(days[1].shared, 0, 'a day with no reflections is 0, not undefined');
  assert.equal(days[2].shared, 6);
});

test('days are ordered even if the plan arrives shuffled', () => {
  const shuffled = [...TASKS].reverse();
  const days = challengePlan(shuffled, reward());
  assert.deepEqual(days.map(d => d.day_number), TASKS.map(t => t.day_number));
});

test('the summary leads with the balance held, not the lifetime total', () => {
  const days = challengePlan(TASKS, reward({ net_points: 150, earned_points: 350 }));
  const summary = planSummary(days, reward({ net_points: 150, earned_points: 350 }));
  assert.equal(summary.points, 150, 'deductions and redemptions have already come off');
  assert.equal(summary.saved, 7);
  assert.equal(summary.total, 30);
  assert.equal(summary.open.day_number, 8);
});

test('the summary counts every shared reflection across the days', () => {
  const days = challengePlan(TASKS, reward(), new Map([[1, 4], [2, 3], [3, 6]]));
  assert.equal(planSummary(days, reward()).shared, 13);
});
