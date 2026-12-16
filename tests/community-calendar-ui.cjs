const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript'), React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

/**
 * The 30-Day Calendar tab.
 *
 * It sits beside the feed on the community page and shows the whole challenge
 * at once: which task is next, how far the member has got, and where the group
 * has been writing. Each day leads into that day's reflections.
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

const TASKS = Array.from({ length: 30 }, (_, i) => ({ day_number: i + 1, title: `Task ${i + 1}` }));

const REWARD = {
  completed_tasks: 7, window_open: true, net_points: 350, earned_points: 350,
  completion_dates: Array.from({ length: 7 }, (_, i) => `2026-12-0${i + 1}T12:00:00+05:30`),
  missed_days: 0, penalty_points: 0,
};

const DIGEST = [{ day_number: 1, day_total: 4 }, { day_number: 3, day_total: 6 }];

let asked;
/* The loader is async, so what it asked for is only known once it settles. */
let pending;

/* The plan logic is the real one: these tests are about what the calendar
   shows, and stubbing the states would prove nothing. */
const PLAN = load('src/lib/challenge-plan.ts', {
  './challenge-calendar': { indiaDate: v => String(v).slice(0, 10) },
});

function deps({ tasks = TASKS, reward = REWARD, digest = DIGEST, role = 'member' } = {}) {
  return {
    '@/lib/challenge-plan': PLAN,
    './CommunityPost': { communitySetupMessage: (role, file) => `needs ${file}` },
    '@/lib/auth': { useAuth: () => ({ role, user: { id: 'u1' } }) },
    '@/lib/useAsync': {
      useAsync: (fn) => {
        /* The loader is run for its recorded calls; its result is supplied
           below, because a static render cannot await. */
        try { pending.push(Promise.resolve(fn())); } catch { /* stubs never throw */ }
        return { data: data(tasks, reward, digest), error: null, loading: false, reload() {}, setData() {} };
      },
    },
    '@/lib/data/challenge-community': {
      getChallengeTaskDays() { asked.push('tasks'); return Promise.resolve(tasks); },
      getChallengeCommunityDigest(days, after, perDay) { asked.push({ digest: days, after, perDay }); return Promise.resolve(digest); },
    },
    '@/lib/data/challenge-rewards': { getMyChallengeRewards(id) { asked.push({ rewards: id }); return Promise.resolve(reward ? [reward] : []); } },
    '@/lib/data/member': { getMyProfile() { asked.push('profile'); return Promise.resolve({ id: 'm1' }); } },
    'next/link': { __esModule: true, default: ({ children, href, className }) => React.createElement('a', { href, className }, children) },
    'lucide-react': new Proxy({}, { get: () => () => null }),
  };
}

/** What the loader would have produced, built with the real plan logic. */
function data(tasks, reward, digest) {
  const counts = new Map((digest ?? []).map(d => [d.day_number, d.day_total]));
  return { days: PLAN.challengePlan(tasks, reward, counts), reward: reward ?? null };
}

function render(options = {}) {
  asked = []; pending = [];
  const mod = load('src/components/member/ChallengeCommunityCalendar.tsx', deps(options));
  return renderToStaticMarkup(React.createElement(mod.ChallengeCommunityCalendar, { base: options.base ?? '/challenge-community' }));
}

test('all 30 days are on the page', () => {
  const html = render();
  for (const n of [1, 8, 15, 30]) assert.match(html, new RegExp(`Day ${n}<`), `Day ${n} should be shown`);
  assert.equal((html.match(/data-state="/g) || []).length >= 30, true);
});

test('a locked day still shows its task title', () => {
  /* Seeing what is coming is half the reason to open the calendar. */
  assert.match(render(), /Task 30/);
});

test('the day that is open is marked, and only that one', () => {
  const html = render();
  const tiles = html.match(/class="dayCell" data-state="(\w+)"/g) || [];
  assert.equal(tiles.length, 30, 'one tile per task');
  assert.equal(tiles.filter(t => t.includes('"open"')).length, 1, 'tasks are taken in order');
  assert.equal(tiles.filter(t => t.includes('"saved"')).length, 7);
});

test('a day that has reflections says how many', () => {
  const html = render();
  assert.match(html, /4 reflections/);
  assert.match(html, /6 reflections/);
  assert.match(html, /Nothing shared yet/, 'a saved day with none should say so');
});

test('a saved day leads to that day in the community', () => {
  /* With the window closed there is no open day, so the first saved day that
     has reflections is the one shown. */
  const html = render({ reward: { ...REWARD, completed_tasks: 30, window_open: false } });
  assert.match(html, /href="\/challenge-community\/day\/1"/);
  assert.match(html, /Read 4 reflections/);
});

test('the open day leads to the task, not to an empty day page', () => {
  /* Nothing of yours is in the community for a task you have not saved. */
  const html = render();
  assert.match(html, /href="\/tasks"/);
  assert.match(html, /Do this task/);
  assert.doesNotMatch(html, /href="\/challenge-community\/day\/8"/);
});

test('an admin stays inside /admin', () => {
  const html = render({ base: '/admin/challenge-community', role: 'admin', reward: { ...REWARD, completed_tasks: 30, window_open: false } });
  assert.match(html, /href="\/admin\/challenge-community\/day\/1"/);
});

test('the headline figure is the balance held, not the lifetime total', () => {
  const html = render({ reward: { ...REWARD, net_points: 150, earned_points: 350 } });
  assert.match(html, /Points you have/);
  assert.match(html, />150</);
  assert.doesNotMatch(html, />350</, 'the lifetime total would overstate what they hold');
});

test('missed days are reported as a count, never as a day on the grid', () => {
  const html = render({ reward: { ...REWARD, missed_days: 4, penalty_points: 200 } });
  assert.match(html, /Days missed/);
  assert.match(html, /-200/);
  assert.doesNotMatch(html, /data-state="missed"/, 'a task is never missed: dates are');
});

test('a member with no challenge is told, not shown an empty grid', () => {
  const html = render({ tasks: [] });
  assert.match(html, /isn&#x27;t open to you yet|isn’t open to you yet/);
  assert.doesNotMatch(html, /Day 1</);
});

test('the counts are asked for across all 30 days, one post each', async () => {
  render();
  await Promise.all(pending);
  const call = asked.find(a => a && a.digest);
  assert.deepEqual(call, { digest: 30, after: null, perDay: 1 },
    'asking for more posts per day would be a larger answer for no gain');
});

test('the calendar is scoped to this member', async () => {
  render();
  await Promise.all(pending);
  assert.ok(asked.includes('profile'), 'the member id comes from the profile');
  assert.deepEqual(asked.find(a => a && a.rewards !== undefined), { rewards: 'm1' });
});

test('the community page offers both views', () => {
  const source = fs.readFileSync('src/components/member/ChallengeCommunity.tsx', 'utf8');
  assert.match(source, /role="tablist"/);
  assert.match(source, /30-Day Calendar/);
  assert.match(source, /ChallengeCommunityCalendar/);
  /* The feed is what the page has always been, so it is what opens. */
  assert.match(source, /useState<CommunityView>\('feed'\)/);
});

test('the feed does not keep loading while the calendar is shown', () => {
  const source = fs.readFileSync('src/components/member/ChallengeCommunity.tsx', 'utf8');
  assert.match(source, /const feed = compact \|\| view === 'feed';/);
  assert.match(source, /cursor\?\.post_id, order, feed\],\s*\n\s*feed,/, 'useAsync should be disabled off the feed');
});
