const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs');
const { execSync } = require('node:child_process');

/**
 * The type rule.
 *
 * Inter carries the page and sets every page and section title at 700.
 * Barlow sets the headings under those and the small uppercase labels.
 * It is declared once, globally, so a new screen is in the right type the
 * moment it is written - these tests are what keeps it that way.
 */
const layout = fs.readFileSync('src/app/layout.tsx', 'utf8');
const globals = fs.readFileSync('src/app/globals.css', 'utf8');

/** The rule body for a selector list in globals.css. */
function rule(selector) {
  const found = globals.match(
    new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`),
  );
  assert.ok(found, `globals.css should hold a rule for ${selector}`);
  return found[2];
}

test('Inter and Barlow are loaded, and Geist Mono stays', () => {
  assert.match(layout, /from "next\/font\/google"/);
  assert.match(layout, /\bInter\b/);
  assert.match(layout, /\bBarlow\b/);
  assert.match(layout, /Geist_Mono/, 'columns of IPs and keys still need a mono face');
});

test('every loaded font reaches the page', () => {
  for (const variable of ['inter.variable', 'barlow.variable', 'geistMono.variable']) {
    assert.ok(layout.includes(variable), `${variable} should be on the html element`);
  }
});

test('Barlow names its weights, because it is not a variable font', () => {
  const barlow = layout.match(/const barlow = Barlow\(\{[\s\S]*?\}\);/);
  assert.ok(barlow, 'Barlow should be configured');
  assert.match(barlow[0], /weight:\s*\[/, 'a static font must say which weights to fetch');
});

test('the three families are tokens, not names repeated in components', () => {
  assert.match(globals, /--font-sans:\s*var\(--font-inter\)/);
  assert.match(globals, /--font-heading:\s*var\(--font-inter\)/);
  assert.match(globals, /--font-subheading:\s*var\(--font-barlow\)/);
});

test('a page falls back to Inter if Barlow has not arrived', () => {
  const token = globals.match(/--font-subheading:([^;]*);/);
  assert.ok(token);
  assert.match(token[1], /var\(--font-inter\)/, 'the subheading stack should fall back to Inter, not to a system face');
});

test('page and section titles are Inter Bold', () => {
  const body = rule('h1, h2');
  assert.match(body, /font-family:\s*var\(--font-heading\)/);
  assert.match(body, /font-weight:\s*700/);
});

test('the headings under those are Barlow', () => {
  assert.match(rule('h3, h4, h5, h6'), /font-family:\s*var\(--font-subheading\)/);
});

test('the small uppercase labels are Barlow', () => {
  assert.match(rule('.uppercase'), /font-family:\s*var\(--font-subheading\)/);
  assert.match(rule('th'), /font-family:\s*var\(--font-subheading\)/, 'a table header is a label by another name');
});

test('a label a module styles itself is Barlow too', () => {
  /* These set their own uppercase and letter-spacing rather than using the
     Tailwind class, so the global rule cannot reach them. */
  for (const file of [
    'src/components/member/ChallengeCommunity.module.css',
    'src/components/member/ChallengeGraphics.module.css',
    'src/components/member/ChallengeRewards.module.css',
  ]) {
    assert.match(fs.readFileSync(file, 'utf8'), /var\(--font-subheading\)/, `${file} should use the token`);
  }
});

test('nothing still asks for the font that was replaced', () => {
  /* grep rather than a read: a stale --font-geist-sans anywhere would mean a
     screen quietly falling back to a system face. */
  const hits = execSync('git grep -l -- --font-geist-sans -- src || true', { encoding: 'utf8' }).trim();
  assert.equal(hits, '', `these still name the old font token:\n${hits}`);
});

test('no component names a font family of its own', () => {
  /* Every font-family in the app resolves to one of the three tokens. A
     literal family name in a component is how a page drifts out of the rule. */
  const found = execSync(
    'git grep -n "font-family:" -- src ":(exclude)src/app/globals.css" || true',
    { encoding: 'utf8' },
  ).trim().split('\n').filter(Boolean);
  const literal = found.filter(line => !/var\(--font-(sans|heading|subheading|mono)\)/.test(line));
  assert.deepEqual(literal, [], 'these name a family instead of using a token');
});
