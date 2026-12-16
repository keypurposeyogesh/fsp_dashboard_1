const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript'), React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

/**
 * The card one shared reflection is drawn in.
 *
 * Two cards sit side by side, so a member who writes 600 words would set the
 * height of the whole row and push the rest of the days off the screen. These
 * tests are about that: a long reflection folds, a short one is left alone,
 * and "Read more" opens the fold rather than sending the reader elsewhere.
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

const icon = name => () => React.createElement('i', { 'data-icon': name });
const ICONS = { CheckCircle2: icon('check'), ChevronDown: icon('down'), ChevronUp: icon('up') };

/** @param open what useState should hand back, i.e. whether the fold is open. */
function card(post, { open = false, ...props } = {}) {
  const deps = {
    'lucide-react': ICONS,
    react: { ...React, useState: value => [open === true ? true : value, () => {}] },
  };
  const { CommunityPost } = load('src/components/member/CommunityPost.tsx', deps);
  return renderToStaticMarkup(React.createElement(CommunityPost, { post, ...props }));
}

const { isLongReflection, CLAMP_LINES } = load('src/components/member/CommunityPost.tsx');

const SHORT = 'My facilitator identity is to create positive learning experiences and improve my skills.';
const LONG = Array.from({ length: 14 }, (_, i) => `Point ${i + 1}: something I noticed about the way the group answered me.`).join(' ');
const MANY_LINES = Array.from({ length: 9 }, (_, i) => `${i + 1}. a short line`).join('\n');

const post = (over = {}) => ({
  post_id: 'p1', author_name: 'Sanjeeva Gandhi', day_number: 1,
  task_title: 'Your facilitator identity', reflection: SHORT, learning: null,
  created_at: '2026-12-10T20:26:00+05:30', can_hide: false, day_total: 4, ...over,
});

test('a short reflection is shown whole, with nothing to press', () => {
  const html = card(post());
  assert.ok(html.includes(SHORT), 'the reflection should be there in full');
  assert.doesNotMatch(html, /Read more/, 'nothing is hidden, so nothing is offered');
  assert.doesNotMatch(html, /clamped/, 'a short reflection should not be clamped');
});

test('a long reflection is folded and offers Read more', () => {
  const html = card(post({ reflection: LONG }));
  assert.match(html, /clamped/, 'a long reflection should be clamped');
  assert.match(html, /Read more/);
  /* Folded, not truncated: the whole text is in the page, CSS hides the rest,
     so opening it needs no second request and copy-paste still gets it all. */
  assert.ok(html.includes(LONG), 'the full text should still be in the markup');
});

test('a reflection written as many short lines folds too', () => {
  assert.ok(MANY_LINES.length < 300, 'this one is short by character count');
  assert.ok(isLongReflection(MANY_LINES), 'but it fills more than the clamp');
  assert.match(card(post({ reflection: MANY_LINES })), /Read more/);
});

test('opening the fold shows the text unclamped and offers Show less', () => {
  const html = card(post({ reflection: LONG }), { open: true });
  assert.doesNotMatch(html, /clamped/, 'an open reflection carries no clamp');
  assert.match(html, /Show less/);
  assert.doesNotMatch(html, /Read more/);
  assert.match(html, /aria-expanded="true"/);
});

test('the fold is announced to a screen reader', () => {
  assert.match(card(post({ reflection: LONG })), /aria-expanded="false"/);
});

test('the earlier learning note folds on its own', () => {
  const html = card(post({ reflection: SHORT, learning: LONG }));
  assert.match(html, /Earlier learning note/);
  /* One Read more, for the long note - not for the short reflection above it. */
  assert.equal(html.match(/Read more/g).length, 1);
});

test('the dashboard teaser is untouched by the fold', () => {
  const html = card(post({ reflection: LONG }), { excerpt: true });
  assert.match(html, /excerpt/);
  assert.doesNotMatch(html, /Read more/, 'the teaser already shows a line and links on');
  assert.doesNotMatch(html, /Task explanation/);
});

test('hiding a post still works alongside the fold', () => {
  const html = card(post({ reflection: LONG, can_hide: true }), { onHide() {} });
  assert.match(html, /Hide from community/);
  assert.match(html, /Read more/);
});

test('the clamp the CSS applies matches the one the component counts to', () => {
  const css = fs.readFileSync('src/components/member/ChallengeCommunity.module.css', 'utf8');
  const clamp = css.match(/\.clamped\s*\{[^}]*?-webkit-line-clamp:\s*(\d+)/);
  assert.ok(clamp, '.clamped should clamp the line count');
  assert.equal(Number(clamp[1]), CLAMP_LINES, 'CSS and component should agree on the fold');
  assert.match(css, /\.clamped[\s\S]*?overflow:\s*hidden/, 'a clamp without overflow hides nothing');
});

test('a reflection reads as a block set off down its left edge', () => {
  const css = fs.readFileSync('src/components/member/ChallengeCommunity.module.css', 'utf8');
  assert.match(css, /\.reflection\s*\{[^}]*border-left:/, 'the reflection should carry a left rule');
});

/*
 * The calendar tile was once called `.day` too. Because both live in one CSS
 * module, the tile's rules (a 136px-tall column) landed on the chip and blew
 * it up into a tall green box beside every author. Nothing in a type check or
 * a render catches a collision like that, so it is pinned here: the chip and
 * the tile must never answer to the same class again.
 */
test('the Day chip and the calendar tile do not share a class', () => {
  const css = fs.readFileSync('src/components/member/ChallengeCommunity.module.css', 'utf8');
  const tile = fs.readFileSync('src/components/member/ChallengeCommunityCalendar.tsx', 'utf8');

  assert.match(tile, /styles\.dayCell/, 'the calendar tile should use .dayCell');
  assert.doesNotMatch(tile, /styles\.day[^A-Za-z]/, 'the calendar tile must not use .day');

  const bare = css.match(/(^|\})\s*\.day\s*[,{]/);
  assert.equal(bare, null, '.day should only ever be reached through .author or .compact');

  assert.match(css, /\.author \.day\{[^}]*flex-shrink:\s*0/, 'the chip should never be squeezed');
});

test('the chip keeps its pill shape whatever the calendar does', () => {
  const html = card(post({ day_number: 1 }));
  assert.match(html, /Day 1/);
  const css = fs.readFileSync('src/components/member/ChallengeCommunity.module.css', 'utf8');
  const chip = css.match(/\.author \.day\{([^}]*)\}/);
  assert.ok(chip, 'the chip should still be styled');
  assert.doesNotMatch(chip[1], /flex-direction:\s*column/, 'the chip is a row, not a tile');
  assert.doesNotMatch(chip[1], /min-height/, 'the chip takes its height from its text');
});
