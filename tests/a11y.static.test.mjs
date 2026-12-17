import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const bodyMatch = html.match(/<body[\s\S]*?<\/body>/i);
assert.ok(bodyMatch, 'index.html must contain <body>');
const bodyHtml = bodyMatch[0].replace(/<script[\s\S]*?<\/script>/gi, '');
const cleanBodyHtml = bodyHtml.replace(/<!--[\s\S]*?-->/g, '');
const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/i);
const linkedCssHrefs = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/gi)].map((m) => m[1]);
const css = styleMatch
  ? styleMatch[1]
  : linkedCssHrefs
      .map((href) => {
        const rel = href.startsWith('/') ? href.slice(1) : href;
        const p = path.join(ROOT, rel);
        assert.ok(fs.existsSync(p), `Missing linked stylesheet: ${rel}`);
        return fs.readFileSync(p, 'utf8');
      })
      .join('\n');
assert.ok(css.length > 0, 'Expected CSS in <style> or linked <link rel="stylesheet">');
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
assert.ok(scriptMatch, 'index.html must contain inline <script>');
const js = scriptMatch[1];

function parseHex(hex) {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}

function relLuminance([r, g, b]) {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hex1, hex2) {
  const l1 = relLuminance(parseHex(hex1));
  const l2 = relLuminance(parseHex(hex2));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function parseAttrs(tag) {
  const attrs = {};
  const re = /([\w:-]+)(?:\s*=\s*"([^"]*)")?/g;
  let m;
  while ((m = re.exec(tag)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : '';
  }
  return attrs;
}

const allIds = new Set();
for (const m of cleanBodyHtml.matchAll(/\bid="([^"]+)"/g)) {
  allIds.add(m[1]);
}

const labelForMap = new Map();
for (const m of cleanBodyHtml.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/gi)) {
  const attrs = parseAttrs(m[1]);
  if (attrs.for) {
    const txt = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    labelForMap.set(attrs.for, txt);
  }
}

test('A1. Document language, landmarks, skip link, and heading hierarchy', () => {
  assert.match(html, /<html[^>]*\blang="en"/i, 'html element must specify lang="en"');
  assert.match(cleanBodyHtml, /^\s*<body[^>]*>\s*<a\s+href="#main"\s+class="skip-link">\s*Skip to main content\s*<\/a>/i, 'Skip link must be the first interactive element in body');
  assert.match(cleanBodyHtml, /<main\b[^>]*id="main"[^>]*tabindex="-1"/i, '<main id="main" tabindex="-1"> must exist');

  for (const landmark of ['header', 'nav', 'main', 'aside', 'footer']) {
    assert.match(cleanBodyHtml, new RegExp(`<${landmark}\\b`, 'i'), `Landmark <${landmark}> must exist`);
  }

  const headings = [...cleanBodyHtml.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({
    level: Number(m[1]),
    text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  }));
  assert.ok(headings.length >= 6, 'Expected at least 6 headings');
  assert.equal(headings[0].level, 1, 'First heading must be h1');
  for (let i = 1; i < headings.length; i++) {
    assert.ok(
      headings[i].level <= headings[i - 1].level + 1,
      `Skipped heading level from h${headings[i - 1].level} ("${headings[i - 1].text}") to h${headings[i].level} ("${headings[i].text}")`
    );
  }
});

test('A2/B2. Zero positive tabindex and valid ARIA ID references', () => {
  for (const m of cleanBodyHtml.matchAll(/\btabindex="([^"]+)"/gi)) {
    const val = Number(m[1]);
    assert.ok(Number.isInteger(val) && val <= 0, `Positive tabindex="${val}" is forbidden`);
  }

  for (const attrName of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
    const re = new RegExp(`\\b${attrName}="([^"]+)"`, 'gi');
    for (const m of cleanBodyHtml.matchAll(re)) {
      const refs = m[1].trim().split(/\s+/);
      for (const id of refs) {
        assert.ok(allIds.has(id), `${attrName} references missing ID "${id}"`);
      }
    }
  }

  for (const forId of labelForMap.keys()) {
    assert.ok(allIds.has(forId), `<label for="${forId}"> references missing control ID`);
  }
});

test('B1/B3. Accessible names on all interactive controls, canvases, dialogs & live regions', () => {
  for (const m of cleanBodyHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const attrs = parseAttrs(m[1]);
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const hasName = Boolean(text || attrs['aria-label'] || attrs['aria-labelledby']);
    assert.ok(hasName, `Button missing accessible name: <button ${m[1]}>`);
  }

  for (const m of cleanBodyHtml.matchAll(/<(input|select)\b([^>]*)>/gi)) {
    const attrs = parseAttrs(m[2]);
    const id = attrs.id || '';
    const hasName = Boolean(
      attrs['aria-label']
      || attrs['aria-labelledby']
      || (id && labelForMap.has(id) && labelForMap.get(id).length > 0)
    );
    assert.ok(hasName, `${m[1]}#${id || '(no-id)'} missing accessible name`);
  }

  // WAI-ARIA tabs structure (attribute-order independent)
  assert.match(cleanBodyHtml, /role="tablist"/);
  const tabAMatch = cleanBodyHtml.match(/<button\b([^>]*\bid="tabBodyA"[^>]*)>/i);
  const tabBMatch = cleanBodyHtml.match(/<button\b([^>]*\bid="tabBodyB"[^>]*)>/i);
  const panelMatch = cleanBodyHtml.match(/<div\b([^>]*\bid="bodyTabPanel"[^>]*)>/i);
  assert.ok(tabAMatch && tabBMatch && panelMatch, 'Expected tabBodyA, tabBodyB, and bodyTabPanel elements');
  const tabAAttrs = parseAttrs(tabAMatch[1]);
  const tabBAttrs = parseAttrs(tabBMatch[1]);
  const panelAttrs = parseAttrs(panelMatch[1]);
  assert.equal(tabAAttrs.role, 'tab');
  assert.equal(tabAAttrs['aria-selected'], 'true');
  assert.equal(tabAAttrs['aria-controls'], 'bodyTabPanel');
  assert.equal(tabBAttrs.role, 'tab');
  assert.equal(tabBAttrs['aria-selected'], 'false');
  assert.equal(tabBAttrs['aria-controls'], 'bodyTabPanel');
  assert.equal(tabBAttrs.tabindex, '-1');
  assert.equal(panelAttrs.role, 'tabpanel');
  assert.equal(panelAttrs['aria-labelledby'], 'tabBodyA');

  // Dialog & focus trap + inert
  assert.match(cleanBodyHtml, /id="shortcutsModal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="shortcutsTitle"/);
  assert.match(js, /setBodyInertOutsideModal/);
  assert.match(js, /e\.key === 'Tab'/);

  // Canvases & live regions
  assert.match(cleanBodyHtml, /<canvas id="heroCanvas" aria-hidden="true"/);
  assert.match(cleanBodyHtml, /<canvas id="simFallbackCanvas" role="img" aria-label="[^"]+" aria-describedby="simCanvasDesc"/);
  assert.match(js, /renderer\.domElement\.setAttribute\('role', 'img'\)/);
  assert.match(cleanBodyHtml, /id="a11yAnnouncerPolite"[^>]*aria-live="polite"/);
  assert.match(cleanBodyHtml, /id="a11yAnnouncerAssertive"[^>]*aria-live="assertive"/);
});

test('C1/E1/F2. WCAG contrast thresholds, forced-colors, high-contrast & reduced-flash guards', () => {
  const hexToken = (name) => {
    const m = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})`));
    assert.ok(m, `Missing CSS hex token ${name}`);
    return m[1];
  };
  const compositedToken = (name, backdropHex) => {
    const mHex = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})`));
    if (mHex) return mHex[1];
    const mRgba = css.match(new RegExp(`${name}:\\s*rgba\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*([0-9.]+)\\s*\\)`));
    assert.ok(mRgba, `Missing CSS color token ${name}`);
    const [br, bg, bb] = parseHex(backdropHex);
    const a = Number(mRgba[4]);
    const comp = [Number(mRgba[1]), Number(mRgba[2]), Number(mRgba[3])].map((c, idx) => {
      const base = [br, bg, bb][idx];
      return Math.round(c * a + base * (1 - a)).toString(16).padStart(2, '0');
    });
    return `#${comp.join('')}`;
  };

  const bgDeep = hexToken('--bg-deep');
  const bgSolid = hexToken('--bg-surface-solid');
  const bgElevated = compositedToken('--bg-elevated', bgDeep);
  const textPrimary = hexToken('--text-primary');
  const textSecondary = hexToken('--text-secondary');
  const textMuted = hexToken('--text-muted');
  const textDisabled = hexToken('--text-disabled');
  const accentDanger = hexToken('--accent-danger');
  const focusOuter = hexToken('--focus-outer');
  const focusInner = hexToken('--focus-inner');

  assert.ok(contrastRatio(textPrimary, bgElevated) >= 7.0, 'Primary text contrast >= 7.0 (AAA)');
  assert.ok(contrastRatio(textSecondary, bgElevated) >= 4.5, 'Secondary text contrast >= 4.5 (AA)');
  assert.ok(contrastRatio(textMuted, bgElevated) >= 4.5, 'Muted text contrast >= 4.5 (AA)');
  assert.ok(contrastRatio(textMuted, bgSolid) >= 4.5, 'Muted text contrast on solid card >= 4.5 (AA)');
  assert.ok(contrastRatio(textDisabled, bgSolid) >= 4.5, 'Disabled control text contrast >= 4.5 (AA)');
  assert.ok(contrastRatio(accentDanger, bgElevated) >= 4.5, 'Danger accent contrast >= 4.5 (AA)');
  assert.ok(contrastRatio(focusOuter, focusInner) >= 3.0, 'Two-tone focus indicator contrast >= 3.0');

  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/);
  assert.match(css, /html\.high-contrast/);
  assert.match(css, /\.skip-link:focus/);

  // Reduced flash & cooldown safeguards
  assert.match(js, /_flashCooldownMs:\s*500/);
  assert.match(js, /_flashMaxOpacity:\s*0\.45/);

  // Zero inline event handler attributes (on*=)
  assert.doesNotMatch(cleanBodyHtml, /\son[a-z]+\s*=/i, 'Inline on* attributes are forbidden');
});
