import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const headersRaw = fs.readFileSync(path.join(ROOT, 'public', '_headers'), 'utf8');

function parseCsp(policy) {
  const directives = new Map();
  for (const rawPart of policy.split(';')) {
    const part = rawPart.trim();
    if (!part) continue;
    const tokens = part.split(/\s+/);
    const name = tokens[0].toLowerCase();
    assert.equal(directives.has(name), false, `Duplicate CSP directive "${name}"`);
    directives.set(name, tokens.slice(1));
  }
  return directives;
}

function parseNetlifyHeaders(raw) {
  const lines = raw.split(/\r?\n/);
  const headers = new Map();
  let sawRoute = false;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      sawRoute = true;
      continue;
    }
    assert.ok(sawRoute, 'Indented header line appeared before route path');
    const idx = line.indexOf(':');
    assert.ok(idx > 0, `Invalid header line syntax: ${line}`);
    const name = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    assert.ok(val.length > 0, `Empty header value for ${name}`);
    assert.equal(headers.has(name.toLowerCase()), false, `Duplicate HTTP header "${name}" in _headers`);
    headers.set(name.toLowerCase(), val);
  }
  return headers;
}

test('1. public/_headers syntax, single CSP, and required security headers', () => {
  const headers = parseNetlifyHeaders(headersRaw);
  const cspCount = (headersRaw.match(/^\s*Content-Security-Policy\s*:/gim) || []).length;
  assert.equal(cspCount, 1, 'public/_headers must contain exactly one Content-Security-Policy');

  for (const reqHeader of [
    'x-frame-options',
    'x-content-type-options',
    'referrer-policy',
    'permissions-policy',
    'x-permitted-cross-domain-policies',
    'strict-transport-security',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'content-security-policy'
  ]) {
    assert.ok(headers.has(reqHeader), `Missing security header ${reqHeader} in public/_headers`);
  }
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin');
});

test('2. Inline script SHA-256 matches <meta> CSP and public/_headers (and dist/ if built)', () => {
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 1, 'Expected exactly one inline <script> in index.html');
  const expectedSha = `'sha256-${crypto.createHash('sha256').update(scriptMatches[0][1], 'utf8').digest('base64')}'`;

  const metaMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(metaMatch, 'Fallback <meta http-equiv="Content-Security-Policy"> must exist');
  const metaCsp = parseCsp(metaMatch[1]);
  const headers = parseNetlifyHeaders(headersRaw);
  const headerCsp = parseCsp(headers.get('content-security-policy'));

  assert.ok(metaCsp.get('script-src')?.includes(expectedSha), 'Meta CSP script-src must include exact inline script SHA-256');
  assert.ok(headerCsp.get('script-src')?.includes(expectedSha), '_headers CSP script-src must include exact inline script SHA-256');

  const distHtmlPath = path.join(ROOT, 'dist', 'index.html');
  const distHeadersPath = path.join(ROOT, 'dist', '_headers');
  if (fs.existsSync(distHtmlPath) && fs.existsSync(distHeadersPath)) {
    const distHtml = fs.readFileSync(distHtmlPath, 'utf8');
    const distHeaders = fs.readFileSync(distHeadersPath, 'utf8');
    const distScript = distHtml.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(distScript, 'dist/index.html must contain inline script');
    const distSha = `'sha256-${crypto.createHash('sha256').update(distScript[1], 'utf8').digest('base64')}'`;
    assert.ok(distHtml.includes(distSha), 'dist/index.html CSP must match dist inline script SHA-256');
    assert.ok(distHeaders.includes(distSha), 'dist/_headers CSP must match dist inline script SHA-256');
  }
});

test('3. Meta CSP vs _headers parity, no unsafe-eval / script unsafe-inline, and origin allowlist check', () => {
  const metaMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(metaMatch);
  const metaCsp = parseCsp(metaMatch[1]);
  const headerCsp = parseCsp(parseNetlifyHeaders(headersRaw).get('content-security-policy'));

  // Disallow unsafe-eval everywhere and unsafe-inline in script-src and style-src
  for (const [name, csp] of [['meta', metaCsp], ['_headers', headerCsp]]) {
    for (const [dir, vals] of csp.entries()) {
      assert.equal(vals.includes("'unsafe-eval'"), false, `${name} ${dir} must NOT allow 'unsafe-eval'`);
    }
    assert.equal(csp.get('script-src')?.includes("'unsafe-inline'"), false, `${name} script-src must NOT allow 'unsafe-inline'`);
    assert.equal(csp.get('style-src')?.includes("'unsafe-inline'"), false, `${name} style-src must NOT allow 'unsafe-inline'`);
    assert.deepEqual(csp.get('style-src'), ["'self'"], `${name} style-src must be strictly 'self'`);
    assert.deepEqual(csp.get('font-src'), ["'self'"], `${name} font-src must be strictly 'self'`);
    assert.deepEqual(csp.get('default-src'), ["'none'"], `${name} default-src must be 'none'`);
    assert.deepEqual(csp.get('object-src'), ["'none'"], `${name} object-src must be 'none'`);
    assert.deepEqual(csp.get('base-uri'), ["'self'"], `${name} base-uri must be 'self'`);
    assert.deepEqual(csp.get('form-action'), ["'none'"], `${name} form-action must be 'none'`);
    assert.deepEqual(csp.get('connect-src'), ["'self'"], `${name} connect-src must be tightened to 'self'`);
  }

  // Directives ignored/omitted in <meta> must live in HTTP headers
  assert.equal(metaCsp.has('frame-ancestors'), false, '<meta> CSP must NOT include frame-ancestors (ignored by browsers)');
  assert.deepEqual(headerCsp.get('frame-ancestors'), ["'self'"], '_headers CSP must enforce frame-ancestors \'self\'');
  assert.equal(headerCsp.has('upgrade-insecure-requests'), true, '_headers CSP should include upgrade-insecure-requests');

  // Shared directives must agree verbatim between <meta> and _headers
  const sharedDirectives = [
    'default-src', 'script-src', 'worker-src', 'style-src',
    'font-src', 'img-src', 'connect-src', 'object-src', 'base-uri', 'form-action'
  ];
  for (const dir of sharedDirectives) {
    assert.deepEqual(metaCsp.get(dir), headerCsp.get(dir), `<meta> and _headers disagree on ${dir}`);
  }

  // Zero inline <style> tags, zero style="..." attributes, and zero CSSOM cssText/setAttribute('style') sinks
  assert.doesNotMatch(html, /<style[\s>]/i, 'index.html must not contain inline <style> blocks');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'index.html must not contain inline style="..." attributes');
  assert.doesNotMatch(html, /\.cssText\s*=|setAttribute\s*\(\s*['"]style['"]/i, 'index.html must not assign cssText or style attributes dynamically');

  // Zero external HTTPS script/style/font origins in HTML
  const externalScripts = [...html.matchAll(/<script\b[^>]*\bsrc="(https?:\/\/[^"]+)"/gi)];
  assert.equal(externalScripts.length, 0, 'Zero external script URLs allowed in index.html');
  const externalStyles = [...html.matchAll(/<link\b[^>]*href="(https?:\/\/[^"]+)"/gi)];
  assert.equal(externalStyles.length, 0, 'Zero external stylesheet/preconnect URLs allowed in index.html');

  const distHtmlPath = path.join(ROOT, 'dist', 'index.html');
  if (fs.existsSync(distHtmlPath)) {
    const distHtml = fs.readFileSync(distHtmlPath, 'utf8');
    assert.doesNotMatch(distHtml, /<style[\s>]/i, 'dist/index.html must not contain inline <style> blocks');
    assert.doesNotMatch(distHtml, /\sstyle\s*=/i, 'dist/index.html must not contain inline style="..." attributes');
    assert.doesNotMatch(distHtml, /https:\/\/(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)/i, 'dist/index.html must not reference external CDNs');
  }

  if (/\bnew\s+Worker\s*\(/.test(html) && /URL\.createObjectURL/.test(html)) {
    assert.ok(headerCsp.get('worker-src')?.includes('blob:'), 'Blob Worker requires blob: in worker-src');
  }
});
