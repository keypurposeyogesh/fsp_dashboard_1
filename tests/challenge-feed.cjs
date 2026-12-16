const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript');

/**
 * The task feed: one post per day of the challenge.
 *
 * Two things are easy to get wrong and are pinned here. The order - the task
 * that is yours to do has to come first, not whichever day somebody happened
 * to write under this morning. And the states - a task is never "missed",
 * because tasks are taken in order.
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

const { challengeFeed, since } = load('src/lib/challenge-plan.ts');

const TASKS = Array.from({ length: 30 }, (_, i) => ({
  id: `t${i + 1}`, day_number: i + 1, title: `Task ${i + 1}`, instructions: `Do task ${i + 1}.`,
}));

/** Days 1-7 saved, so day 8 is the one to do. */
const DONE = new Set(TASKS.slice(0, 7).map(task => task.id));
const points = day => (day > 20 ? 100 : 50);

const feed = (over = {}) => challengeFeed({ tasks: TASKS, done: DONE, points, ...over });

test('the task that is yours to do comes first', () => {
  assert.equal(feed()[0].day_number, 8);
  assert.equal(feed()[0].state, 'open');
});

test('what you have finished reads newest first, under the open task', () => {
  const days = feed().filter(card => card.state === 'saved').map(card => card.day_number);
  assert.deepEqual(days, [7, 6, 5, 4, 3, 2, 1]);
});

test('what is still to come reads in order, at the end', () => {
  const days = feed().filter(card => card.state === 'locked').map(card => card.day_number);
  assert.equal(days[0], 9, 'the next one to open comes first of those');
  assert.deepEqual(days, [...days].sort((a, b) => a - b));
});

test('activity does not reorder the feed', () => {
  /* A member writing under Day 2 this morning must not push Day 2 above the
     task this member actually has to do today. */
  const activity = new Map([[2, { shared: 40, latest_author: 'Karunai', latest_at: new Date().toISOString() }]]);
  assert.equal(feed({ activity })[0].day_number, 8);
});

test('exactly one task is open', () => {
  assert.equal(feed().filter(card => card.state === 'open').length, 1);
});

test('no task is ever marked missed', () => {
  assert.deepEqual([...new Set(feed().map(card => card.state))].sort(), ['locked', 'open', 'saved']);
});

test('a member who has saved nothing starts on day 1', () => {
  const cards = feed({ done: new Set() });
  assert.equal(cards[0].day_number, 1);
  assert.equal(cards[0].state, 'open');
  assert.equal(cards.filter(card => card.state === 'saved').length, 0);
});

test('a member who has saved all 30 has nothing open', () => {
  const cards = feed({ done: new Set(TASKS.map(task => task.id)) });
  assert.equal(cards.filter(card => card.state === 'open').length, 0);
  assert.equal(cards[0].day_number, 30, 'the one just finished reads first');
});

test('each post carries what that day is worth', () => {
  const cards = feed();
  assert.equal(cards.find(card => card.day_number === 8).points, 50);
  assert.equal(cards.find(card => card.day_number === 21).points, 100);
});

test('a post carries the community activity under it', () => {
  const activity = new Map([[6, { shared: 5, latest_author: 'Sanjeeva Gandhi', latest_at: '2026-12-15T10:00:00Z' }]]);
  const card = feed({ activity }).find(c => c.day_number === 6);
  assert.equal(card.shared, 5);
  assert.equal(card.latest_author, 'Sanjeeva Gandhi');
  assert.equal(card.latest_at, '2026-12-15T10:00:00Z');
});

test('a day nobody has written under reads as zero, not as missing', () => {
  const card = feed({ activity: new Map() }).find(c => c.day_number === 6);
  assert.equal(card.shared, 0);
  assert.equal(card.latest_author, null);
});

test('a saved post carries the explanation this member wrote', () => {
  const mine = new Map([[3, { reflection: 'What I did on day three.', shared: true }]]);
  const card = feed({ mine }).find(c => c.day_number === 3);
  assert.equal(card.mine, 'What I did on day three.');
  assert.equal(card.shared_mine, true);
});

test('the feed survives a plan that arrives out of order', () => {
  const cards = challengeFeed({ tasks: [...TASKS].reverse(), done: DONE, points });
  assert.equal(cards[0].day_number, 8, 'the open task is still found by order, not by position');
});

/* ---- how long ago ---- */

const now = new Date('2026-12-16T12:00:00Z');
const ago = (iso) => since(iso, now);

test('anything under an hour old is "just now"', () => {
  assert.equal(ago('2026-12-16T11:30:00Z'), 'just now');
  assert.equal(ago('2026-12-16T11:00:01Z'), 'just now');
});

test('hours, then days, then weeks', () => {
  assert.equal(ago('2026-12-16T08:00:00Z'), '4h ago');
  assert.equal(ago('2026-12-15T11:00:00Z'), '1d ago');
  assert.equal(ago('2026-12-09T11:00:00Z'), '1w ago');
});

test('a time in the future is not reported as negative', () => {
  assert.equal(ago('2026-12-17T12:00:00Z'), 'just now');
});

test('nothing to show when there is no time', () => {
  assert.equal(ago(null), null);
  assert.equal(ago(undefined), null);
});
