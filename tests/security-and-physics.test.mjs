import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const HTML_PATH = path.join(ROOT, 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

function createMockElement(tagName = 'div') {
  const attrs = new Map();
  const children = [];
  const classSet = new Set();
  const el = {
    tagName: tagName.toUpperCase(),
    style: {},
    dataset: {},
    value: '',
    checked: false,
    disabled: false,
    max: '0',
    clientWidth: 1024,
    clientHeight: 640,
    width: 1024,
    height: 640,
    textContent: '',
    children,
    classList: {
      add: (...c) => c.forEach((x) => classSet.add(x)),
      remove: (...c) => c.forEach((x) => classSet.delete(x)),
      toggle: (c, force) => (force === undefined ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true)) : (force ? (classSet.add(c), true) : (classSet.delete(c), false))),
      contains: (c) => classSet.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    appendChild: (node) => { children.push(node); return node; },
    replaceChildren: (...nodes) => { children.length = 0; children.push(...nodes); },
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getContext: () => ({
      canvas: el,
      clearRect: () => {},
      fillRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      save: () => {},
      restore: () => {},
      setLineDash: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      ellipse: () => {},
    }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 640 }),
  };
  el.parentElement = { clientWidth: 1024, clientHeight: 640 };
  return el;
}

function loadCollisionLabRuntime() {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'Inline script must exist in index.html');
  let scriptBody = match[1];
  scriptBody = scriptBody.replace(
    "window.addEventListener('DOMContentLoaded', () => MAIN.init());",
    'globalThis.__LAB__ = { SECURITY, CONSTANTS, UNITS, PHYSICS, PARTICLES, COLLISION, CLASSIFIER, EFFECTS, AUDIO, RENDERER, CAMERA, ANIMATIONS, VALIDATION, UI, MAIN };'
  );

  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createMockElement(id.includes('Canvas') ? 'canvas' : 'div'));
    return elements.get(id);
  };

  class MockWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.lastPosted = null;
    }
    postMessage(data) {
      this.lastPosted = data;
    }
    terminate() {
      this.terminated = true;
    }
  }

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    JSON,
    Float32Array,
    Float64Array,
    Int32Array,
    Uint8Array,
    ArrayBuffer,
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    Blob: class MockBlob { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Worker: MockWorker,
    document: {
      hidden: false,
      documentElement: createMockElement('html'),
      getElementById: getEl,
      querySelectorAll: () => [],
      createElement: (tag) => createMockElement(tag),
      createElementNS: (_ns, tag) => createMockElement(tag),
      addEventListener: () => {},
    },
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 2,
      scrollY: 0,
      addEventListener: () => {},
      matchMedia: () => ({ matches: false }),
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(scriptBody, sandbox, { filename: 'index.html' });
  const lab = sandbox.__LAB__;
  if (lab && lab.PARTICLES && typeof lab.PARTICLES._stepKernel === 'function') {
    lab.PARTICLES._stepKernel = (new Function('return (' + Function.prototype.toString.call(lab.PARTICLES._stepKernel) + ')'))();
  }
  return { lab, elements, getEl };
}

test('Static Security Audit: CSP SHA-256, SRI attributes, zero unsafe HTML sinks, zero secrets', () => {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Inline script tag present');
  const expectedSha = crypto.createHash('sha256').update(scriptMatch[1]).digest('base64');

  const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(cspMatch, 'CSP meta tag must exist');
  const csp = cspMatch[1];

  assert.match(csp, new RegExp(`'sha256-${expectedSha.replace(/[+/=]/g, '\\$&')}'`), 'CSP script-src must match inline script SHA-256');
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/, 'CSP script-src must NOT permit unsafe-inline');
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-eval'/, 'CSP script-src must NOT permit unsafe-eval');
  assert.match(csp, /object-src\s+'none'/, 'CSP must set object-src none');
  assert.match(csp, /base-uri\s+'self'/, 'CSP must lock base-uri');
  assert.match(csp, /form-action\s+'none'/, 'CSP must block form submissions');

  const cdnScripts = [...html.matchAll(/<script\s+[^>]*src="https:\/\/cdn\.jsdelivr\.net[^"]+"[^>]*>/g)];
  assert.equal(cdnScripts.length, 2, 'Two external Three.js CDN scripts expected');
  for (const [tag] of cdnScripts) {
    assert.match(tag, /integrity="sha384-[A-Za-z0-9+/=]+"/, `Missing SHA-384 integrity on: ${tag}`);
    assert.match(tag, /crossorigin="anonymous"/, `Missing crossorigin="anonymous" on: ${tag}`);
  }

  assert.doesNotMatch(html, /\b(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write\s*\(/, 'No unsafe DOM HTML sinks allowed');
  assert.doesNotMatch(html, /\beval\s*\(|\bnew\s+Function\s*\(/, 'No dynamic code execution primitives allowed');

  const headersFile = fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8');
  assert.match(headersFile, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headersFile, /X-Frame-Options:\s*SAMEORIGIN/);
  assert.match(headersFile, /Referrer-Policy:\s*no-referrer/);
  assert.match(headersFile, new RegExp(`'sha256-${expectedSha.replace(/[+/=]/g, '\\$&')}'`));

  const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.doesNotMatch(envExample, /AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}/);
});

test('Input Validation & Prototype-Pollution Defense (SECURITY + VALIDATION)', () => {
  const { lab, getEl } = loadCollisionLabRuntime();
  const { SECURITY, VALIDATION, CONSTANTS } = lab;

  assert.equal(Object.isFrozen(CONSTANTS), true);
  assert.equal(Object.isFrozen(CONSTANTS.PRESETS.earth_theia.bodyA), true);

  assert.equal(SECURITY.hasOwn(CONSTANTS.PRESETS, 'earth_theia'), true);
  assert.equal(SECURITY.hasOwn(CONSTANTS.PRESETS, '__proto__'), false);
  assert.equal(SECURITY.hasOwn(CONSTANTS.PRESETS, 'constructor'), false);
  assert.equal(SECURITY.hasOwn(CONSTANTS.COMPOSITIONS, 'toString'), false);

  const polluterJson = '{"__proto__":{"polluted":true},"constructor":{"prototype":{"p2":true}},"safe":42,"bad":null}';
  const parsed = SECURITY.safeJsonParse(polluterJson);
  assert.equal(({}).polluted, undefined, 'Object.prototype must not be polluted');
  assert.equal(({}).p2, undefined, 'Object.prototype must not be polluted via constructor');
  assert.equal(parsed.safe, 42);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);

  const huge = 'a'.repeat(SECURITY.MAX_JSON_BYTES + 10);
  assert.equal(SECURITY.safeJsonParse(huge), null, 'Oversized JSON payloads must be rejected');

  const dirtyConfig = {
    bodyA: { name: '<script>alert(1)</script>\n\tEarth', massEarth: -999, densityGcm3: NaN, comp: '__proto__', manualRadius: false, radiusKm: 1, spinRevDay: 999, tiltDeg: -10 },
    bodyB: { name: '<img src=x onerror=alert(1)>', massEarth: 999, densityGcm3: 999, comp: 'plasma', manualRadius: true, radiusKm: 9999999, spinRevDay: -5, tiltDeg: 400 },
    separationKm: 10,
    vInfKms: 9999,
    angleDeg: -20,
    flybyFactor: 999,
    thirdBody: 'constructor',
    particleCount: 999999999,
  };
  const errors = VALIDATION.validateConfig(dirtyConfig);
  assert.ok(errors.length >= 4);
  assert.equal(dirtyConfig.bodyA.massEarth, 0.0001);
  assert.equal(dirtyConfig.bodyB.massEarth, 300);
  const infConfig = {
    bodyA: { ...dirtyConfig.bodyA, massEarth: Infinity },
    bodyB: { ...dirtyConfig.bodyB },
    separationKm: 120000, vInfKms: 4, angleDeg: 45,
  };
  VALIDATION.validateConfig(infConfig);
  assert.equal(infConfig.bodyA.massEarth, 1.0);
  assert.equal(dirtyConfig.bodyA.densityGcm3, 5.51);
  assert.equal(dirtyConfig.bodyB.densityGcm3, 12);
  assert.equal(dirtyConfig.bodyA.comp, 'rocky');
  assert.equal(dirtyConfig.bodyB.comp, 'rocky');
  assert.equal(dirtyConfig.thirdBody, 'none');
  assert.equal(dirtyConfig.particleCount, SECURITY.MAX_PARTICLE_COUNT);
  assert.doesNotMatch(dirtyConfig.bodyA.name, /[<>]/);
  assert.doesNotMatch(dirtyConfig.bodyB.name, /[<>]/);
  assert.ok(dirtyConfig.separationKm >= (dirtyConfig.bodyA.radiusKm + dirtyConfig.bodyB.radiusKm) * 1.15);

  const banner = getEl('validationBanner');
  assert.ok(banner.textContent.length > 0);
  assert.equal(VALIDATION.validateSlingshotVel({ x: NaN, y: 100 }), null);
  const capped = VALIDATION.validateSlingshotVel({ x: 200000, y: 0, z: 0 });
  assert.ok(Math.abs(Math.hypot(capped.x, capped.y, capped.z) - 80000) < 1e-6);
});

test('XSS Injection Containment in Label DOM Renderer & SVG/CSS Sanitizers', () => {
  const { lab, getEl } = loadCollisionLabRuntime();
  const { RENDERER, SECURITY, CLASSIFIER, PHYSICS, CONSTANTS } = lab;

  const p = CONSTANTS.PRESETS.earth_theia;
  const state = PHYSICS.createInitialState({
    bodyA: { ...p.bodyA, name: '<img src=x onerror=alert(1)>' },
    bodyB: { ...p.bodyB, name: '<svg onload=alert(2)>Theia' },
    separationKm: p.separationKm,
    vInfKms: p.vInfKms,
    angleDeg: p.angleDeg,
    flybyFactor: 1,
    is2D: false,
    thirdBody: 'none',
    particleCount: 1500,
  });

  const layer = getEl('bodyLabelsLayer');
  RENDERER._renderLabelDOM(layer, state, { visible: true, x: 100, y: 120 }, { visible: true, x: 240, y: 180 });
  assert.equal(layer.children.length, 2);
  assert.doesNotMatch(layer.children[0].children[0].textContent, /[<>]/);
  assert.doesNotMatch(layer.children[1].children[0].textContent, /[<>]/);

  assert.equal(CLASSIFIER.getOutcomeSvg('__proto__'), CLASSIFIER.getOutcomeSvg('partial_accretion'));
  assert.equal(SECURITY.sanitizeCssStyle('background:url(javascript:alert(1))'), '');
  assert.equal(SECURITY.sanitizeCssStyle('width:expression(alert(1))'), '');
});

test('Web Worker Message Validation & Malformed Payload Rejection', () => {
  const { lab } = loadCollisionLabRuntime();
  const { PARTICLES } = lab;

  const posted = [];
  const workerSandbox = {
    Math, Number, ArrayBuffer, Float32Array, Int32Array, Uint8Array,
    self: { postMessage: (msg) => posted.push(msg) },
  };
  workerSandbox.globalThis = workerSandbox;
  vm.runInNewContext(PARTICLES.getWorkerSource(), workerSandbox);
  assert.equal(typeof workerSandbox.self.onmessage, 'function');

  // 1. Oversized allocation DoS attempt
  workerSandbox.self.onmessage({ data: { runId: 1, count: 99999999, substeps: 3 } });
  assert.equal(posted.at(-1).error, 'invalid_count');

  // 2. Excess substeps CPU DoS attempt
  workerSandbox.self.onmessage({ data: { runId: 2, count: 400, substeps: 100000 } });
  assert.equal(posted.at(-1).error, 'invalid_substeps');

  // 3. Invalid NaN / negative scalars
  workerSandbox.self.onmessage({ data: { runId: 3, count: 400, substeps: 3, hSmooth: NaN, gSoft: 1e5, totalMass: 1e24, dt: 10 } });
  assert.equal(posted.at(-1).error, 'invalid_scalars');

  // 4. Truncated buffer lengths
  workerSandbox.self.onmessage({
    data: {
      runId: 4, count: 400, substeps: 3, hSmooth: 1e6, gSoft: 1e6, totalMass: 6e24, dt: 10,
      pos: new ArrayBuffer(12), vel: new ArrayBuffer(400 * 12), mass: new ArrayBuffer(400 * 4),
      temp: new ArrayBuffer(400 * 4), matId: new ArrayBuffer(400), flags: new ArrayBuffer(400),
    },
  });
  assert.equal(posted.at(-1).error, 'invalid_buffers');

  // 5. Valid worker step succeeds cleanly
  const N = 400;
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const mass = new Float32Array(N).fill(1e22);
  const temp = new Float32Array(N).fill(350);
  const matId = new Uint8Array(N).fill(1);
  const flags = new Uint8Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = (i - N / 2) * 5e4; }
  workerSandbox.self.onmessage({
    data: {
      runId: 5, count: N, substeps: 2, hSmooth: 2e6, gSoft: 2e6, totalMass: N * 1e22, dt: 10,
      pos: pos.buffer, vel: vel.buffer, mass: mass.buffer, temp: temp.buffer, matId: matId.buffer, flags: flags.buffer,
    },
  });
  const okMsg = posted.at(-1);
  assert.equal(okMsg.error, undefined);
  assert.equal(okMsg.runId, 5);
  assert.equal(okMsg.pos.byteLength, N * 12);

  // 6. Main-thread worker.onmessage rejects bad buffers and safely drops back
  PARTICLES.active = true;
  PARTICLES.count = 400;
  PARTICLES.runId = 7;
  PARTICLES.workerFailed = false;
  PARTICLES.ensureWorker();
  PARTICLES.worker.onmessage({ data: { runId: 7, pos: new ArrayBuffer(8), vel: new ArrayBuffer(8), temp: new ArrayBuffer(4) } });
  assert.equal(PARTICLES.workerFailed, true);
  assert.equal(PARTICLES.worker, null);
});

test('WebGL Fallback, Viewport Clamping & 6-Preset + 14-Outcome Physics Regression', () => {
  const { lab, getEl } = loadCollisionLabRuntime();
  const { RENDERER, CONSTANTS, PHYSICS, CLASSIFIER, COLLISION } = lab;

  // Missing THREE falls back cleanly to 2D canvas and caps oversized resize dimensions
  const mount = getEl('simCanvasMount');
  const fb = getEl('simFallbackCanvas');
  RENDERER.init(mount, fb);
  assert.equal(RENDERER.mode, '2d');
  RENDERER.resize(999999, 999999);
  assert.equal(fb.width, 4096);
  assert.equal(fb.height, 4096);
  RENDERER.resize(NaN, -100);
  assert.equal(fb.width, 4096);

  // Verify all 6 astrophysical presets conserve energy/momentum cleanly
  for (const key of Object.keys(CONSTANTS.PRESETS)) {
    const p = CONSTANTS.PRESETS[key];
    const cfg = {
      bodyA: { ...p.bodyA }, bodyB: { ...p.bodyB },
      separationKm: p.separationKm, vInfKms: p.vInfKms, angleDeg: p.angleDeg,
      flybyFactor: p.flybyFactor, is2D: false, thirdBody: p.thirdBody, particleCount: 1500,
    };
    const st = PHYSICS.createInitialState(cfg);
    for (let i = 0; i < 60 && !st.collided; i++) PHYSICS.stepVerlet(st);
    assert.ok(st.energyErrorPct < 0.5, `Preset ${key} energy drift too high: ${st.energyErrorPct}%`);
    assert.ok(st.momentumErrorPct < 0.05, `Preset ${key} momentum drift too high: ${st.momentumErrorPct}%`);
  }

  // Confirm all 14 outcomes exist and Earth-Theia reaches agreement in SPH CPU settlement
  assert.equal(Object.keys(CLASSIFIER.OUTCOMES).length, 14);
  const et = CONSTANTS.PRESETS.earth_theia;
  const etCfg = {
    bodyA: { ...et.bodyA }, bodyB: { ...et.bodyB },
    separationKm: et.separationKm, vInfKms: et.vInfKms, angleDeg: et.angleDeg,
    flybyFactor: 1, is2D: false, thirdBody: 'none', particleCount: 1500,
  };
  const state = PHYSICS.createInitialState(etCfg);
  for (let i = 0; i < 2000 && !state.collided; i++) PHYSICS.stepVerlet(state);
  assert.equal(state.collided, true);
  COLLISION.beginContact(state, etCfg);
  lab.PARTICLES.workerFailed = true; // exercise CPU fallback deterministically
  for (let i = 0; i < 60; i++) COLLISION.stepPostImpact(state, 0.15, 1);
  const cmp = CLASSIFIER.compareWithParticles(state.ruleOutcome, state.particleResult);
  assert.match(cmp.badgeText, /Agreement|Borderline/);
});
