const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript'), React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

/**
 * The Tasks page, read as a feed of day posts.
 *
 * What matters on this page is that the member can tell, without reading
 * carefully, which single task is theirs to do - and that a locked task
 * cannot be opened or saved from here, whatever the page offers.
 */
function load(path, deps = {}) {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(
    name => name in deps ? deps[name] : name.endsWith('.css')
      ? { __esModule: true, default: new Proxy({}, { get: (_, k) => typeof k === 'string' ? k : undefined }) }
      : require(name),
    mod, mod.exports);
  return mod.exports;
}

const PLAN = load('src/lib/challenge-plan.ts', {
  './challenge-calendar': { indiaDate: v => String(v).slice(0, 10) },
});
/* The real points schedule: 50 for days 1-20, 100 for 21-30. */
const POINTS = load('src/lib/challenge-points.ts');

const TASKS = Array.from({ length: 30 }, (_, i) => ({
  id: `t${i + 1}`, day_number: i + 1, title: `Task ${i + 1}`, instructions: `Do task ${i + 1}.`,
}));

const REWARD = { net_points: 350, confirmed_points: 0, completed_tasks: 7, earned_points: 350 };

function feedData(over = {}) {
  return {
    enrollment_id: 'e1',
    tasks: TASKS,
    done: new Set(TASKS.slice(0, 7).map(t => t.id)),
    reward: REWARD,
    activity: new Map([[6, { shared: 5, latest_author: 'Karunai Prakash', latest_at: new Date(Date.now() - 4 * 3600_000).toISOString() }]]),
    mine: new Map([[6, { reflection: 'What I did on day six.', shared: true }]]),
    ...over,
  };
}

function render(over = {}) {
  const data = feedData(over);
  const mod = load('src/components/member/ChallengeTaskFeed.tsx', {
    '@/lib/challenge-plan': PLAN,
    '@/lib/challenge-points': POINTS,
    '@/lib/auth': { useAuth: () => ({ user: { id: 'u1' } }) },
    '@/lib/useAsync': { useAsync: () => ({ data, error: null, loading: false, reload() {}, setData() {} }) },
    '@/lib/enrollment-refresh': { useEnrollmentRefresh() {}, notifyEnrollmentChanged() {} },
    '@/lib/data/challenge-feed': { getChallengeFeed: async () => data, saveChallengeTask: async () => 't8' },
    '@/lib/data/member': { getMyProfile: async () => ({ id: 'm1' }) },
    '@/lib/data/enrollments': { enrollmentError: e => String(e) },
    './TaskCompletionForm': { TaskCompletionForm: () => React.createElement('form', { 'data-form': true }) },
    'next/link': { __esModule: true, default: ({ children, href, className }) => React.createElement('a', { href, className }, children) },
    'lucide-react': new Proxy({}, { get: () => () => null }),
  });
  return renderToStaticMarkup(React.createElement(mod.ChallengeTaskFeed));
}

/** The day numbers in the order they are drawn. */
const order = html => [...html.matchAll(/Day (\d+): /g)].map(m => Number(m[1]));

test('every day of the challenge is a post', () => {
  assert.equal(order(render()).length, 30);
});

test('the task that is yours to do is drawn first and marked', () => {
  const html = render();
  assert.equal(order(html)[0], 8);
  assert.match(html, /Yours to do/);
  assert.equal((html.match(/data-state="open"/g) || []).length, 3, 'the card, its dot and its chip');
});

test('the posts you have finished follow, newest first', () => {
  assert.deepEqual(order(render()).slice(1, 8), [7, 6, 5, 4, 3, 2, 1]);
});

test('a finished post says so and offers your own explanation back', () => {
  const html = render();
  assert.match(html, /Saved</);
  assert.match(html, /Read your explanation/);
});

test('only the open task offers a way to mark it done', () => {
  const html = render();
  assert.equal((html.match(/Explain &amp; mark done/g) || []).length, 1);
});

test('a task that has not opened yet says why, and offers nothing to press', () => {
  const html = render();
  assert.match(html, /Opens later/);
  assert.match(html, /Opens once Day 8 is saved/);
  assert.match(html, /Not open yet/, 'a locked day links nowhere');
});

test('the reflections under a day are counted and lead to that day', () => {
  const html = render();
  assert.match(html, /5 reflections/);
  assert.match(html, /href="\/challenge-community\/day\/6"/);
  assert.match(html, /No reflections yet/, 'a day nobody wrote under says so');
});

test('the last person to write is named, with when', () => {
  const html = render();
  assert.match(html, /Karunai Prakash/);
  assert.match(html, /New reflection 4h ago/);
});

test('the rail leads with the balance held and progress', () => {
  const html = render();
  assert.match(html, /Points held/);
  assert.match(html, />350</);
  assert.match(html, /of 30 tasks saved/);
  assert.match(html, /width:23%/, 'seven of thirty');
});

test('the rail says what the next milestone takes', () => {
  assert.match(render(), /3 more tasks and your points so far are/);
});

test('a member with no challenge is told, not shown an empty page', () => {
  const html = render({ tasks: [], done: new Set(), enrollment_id: null });
  assert.match(html, /hasn&#x27;t started|hasn’t started/);
  assert.doesNotMatch(html, /Day 1:/);
});

test('the tasks page renders this feed', () => {
  const page = fs.readFileSync('src/app/(member)/tasks/page.tsx', 'utf8');
  assert.match(page, /ChallengeTaskFeed/);
  assert.doesNotMatch(page, /DailyCourseProgress/, 'the old list is replaced, not left beside it');
});
