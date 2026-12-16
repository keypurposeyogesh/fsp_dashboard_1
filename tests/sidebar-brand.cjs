const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs');

/**
 * The brand column.
 *
 * The sidebar sits against the page header, and the mark at the top of it is
 * the same tile the browser tab shows. Both of those are pairings that look
 * broken the moment one half moves on its own, so they are checked here
 * rather than left to be noticed on a screenshot.
 */
const sidebar = fs.readFileSync('src/components/shell/Sidebar.tsx', 'utf8');
const header = fs.readFileSync('src/components/shell/Header.tsx', 'utf8');
const logo = fs.readFileSync('src/components/ui/Logo.tsx', 'utf8');

/** The classes on the first element matching a marker, as a set. */
const classesAfter = (source, marker) => {
  const at = source.indexOf(marker);
  assert.notEqual(at, -1, `expected to find ${marker}`);
  const found = source.slice(at).match(/className="([^"]*)"/);
  assert.ok(found, `no className near ${marker}`);
  return found[1].split(/\s+/);
};

test('the mark is the square tile, not the wide lockup', () => {
  assert.match(logo, /\/fsp-icon\.png/, 'the badge should use the square tile');
  assert.doesNotMatch(logo, /\/fsp-logo\.png/,
    'the lockup is wide and its letters are white: it cannot be a badge');
  assert.ok(fs.existsSync('public/fsp-icon.png'), 'the tile has to exist to be served');
});

test('the tile the UI shows is the tile the browser tab shows', () => {
  /* Byte-for-byte: one generator writes both, so if these ever differ it is
     because somebody replaced one of them by hand. */
  assert.deepEqual(
    fs.readFileSync('public/fsp-icon.png'),
    fs.readFileSync('src/app/icon.png'),
    'public/fsp-icon.png and the tab icon should come from the same build',
  );
  assert.match(fs.readFileSync('scripts/generate-icons.mjs', 'utf8'), /fsp-icon\.png/,
    'the generator should be what writes it');
});

test('the mark is drawn square at every size', () => {
  const config = logo.match(/const sizeConfig = \{[\s\S]*?\};/);
  assert.ok(config, 'Logo should size its mark from one place');
  assert.match(logo, /width=\{config\.icon\}\s*\n?\s*height=\{config\.icon\}/,
    'width and height should be the same number, or the mark is squeezed again');
});

test('the sidebar brand block lines up with the page header', () => {
  /* Both carry the gold rule across the top of the screen. Different heights
     or different rules and the line visibly steps where they meet. */
  const aside = classesAfter(sidebar, 'The brand block');
  const bar = classesAfter(header, '<header');
  for (const shared of ['h-16', 'border-b-[3px]', 'border-[var(--brand-yellow)]']) {
    assert.ok(aside.includes(shared), `the sidebar brand block should carry ${shared}`);
    assert.ok(bar.includes(shared), `the page header should carry ${shared}`);
  }
});

test('the page you are on is marked by more than a fill', () => {
  /* fsp-rail is the gold edge. Colour alone is not a safe way to say which
     row is current. */
  assert.match(sidebar, /fsp-rail/);
  assert.match(sidebar, /aria-current=\{active \? "page" : undefined\}/);
});

test('a collapsed group still says so to a screen reader', () => {
  assert.match(sidebar, /aria-expanded=\{expanded \|\| containsActive\}/);
  assert.match(sidebar, /aria-controls=\{listId\}/);
});

test('every colour in the sidebar comes from a brand token', () => {
  /* Slate is Tailwind's own grey and is used for inactive text; everything
     else should be named, so a brand change reaches the sidebar too. */
  const hex = sidebar.match(/#[0-9a-fA-F]{3,8}\b/g);
  assert.equal(hex, null, `these are hard-coded colours: ${hex}`);
});
