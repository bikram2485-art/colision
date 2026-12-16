/**
 * Phase 5 Validation & Verification Suite: Integration, UI/Docs Honesty & Regression
 *
 * Covers CollisionLab (/index.html), metadata, documentation, and repo hygiene:
 *   1. Metadata, HTML, README, and package.json honesty & synchronization.
 *   2. End-to-end MAIN lifecycle, stepVerletSymmetric toggle, 100-orbit reversibility,
 *      flyby step-through, and timeline snapshot scrub-back.
 *   3. UI aftermath & live-HUD honesty (pure-bin hint suffix, flyby energy/spin,
 *      SPH vs orbital energy badge, Roche-breach/truncated labels, v'_esc, Q*'_RD,
 *      rigid Roche, and ls12RemnantApplicable flag).
 *   4. Static security & repository hygiene regression (unsafe sink scan across all
 *      5 validation suites, 3-way CSP SHA-256 parity, zero storage/network calls,
 *      SECURITY.md limit alignment).
 *   5. Honest Node.js VM CPU timing benchmarks (orbital approach, 6-preset prediction,
 *      and single-frame SPH step at N = 400 and N = 1500).
 *
 * Security: executes the inline script strictly via vm.runInNewContext.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance as nodePerf } from 'node:perf_hooks';
import vm from 'node:vm';

const ROOT = process.cwd();
const HTML_PATH = path.join(ROOT, 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

const RESULTS = [];
function record(name, scope, measured, threshold, status, notes = '') {
  RESULTS.push({ name, scope, measured, threshold, status, notes });
}

function fmt(x, digits = 3) {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return '0';
  const ax = Math.abs(x);
  if (ax >= 1e-3 && ax < 1e4) return x.toPrecision(digits);
  return x.toExponential(digits);
}

function createMockElement(tagName = 'div', id = '') {
  const attrs = new Map();
  const children = [];
  const classSet = new Set();
  const listeners = new Map();

  const ctx = {
    canvas: null,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    shadowBlur: 0,
    shadowColor: 'transparent',
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    rect: () => {},
    arc: () => {},
    arcTo: () => {},
    ellipse: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    bezierCurveTo: () => {},
    fill: () => {},
    stroke: () => {},
    clip: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    setTransform: () => {},
    setLineDash: () => {},
    fillText: () => {},
    strokeText: () => {},
    measureText: (txt) => ({ width: String(txt || '').length * 7 }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  };

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    style: {},
    dataset: {},
    value: '',
    checked: false,
    disabled: false,
    max: '0',
    min: '0',
    step: '1',
    clientWidth: 1024,
    clientHeight: 640,
    offsetWidth: 1024,
    offsetHeight: 640,
    width: 1024,
    height: 640,
    textContent: '',
    children,
    get className() {
      return [...classSet].join(' ');
    },
    set className(val) {
      classSet.clear();
      String(val || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classSet.add(c));
    },
    classList: {
      add: (...c) => c.forEach((x) => { if (x) classSet.add(x); }),
      remove: (...c) => c.forEach((x) => classSet.delete(x)),
      toggle: (c, force) => (force === undefined
        ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true))
        : (force ? (classSet.add(c), true) : (classSet.delete(c), false))),
      contains: (c) => classSet.has(c),
    },
    setAttribute: (k, v) => {
      attrs.set(k, String(v));
      if (k === 'class') el.className = String(v);
    },
    getAttribute: (k) => attrs.get(k) ?? null,
    removeAttribute: (k) => attrs.delete(k),
    appendChild: (node) => {
      if (node && typeof node === 'object') node.parentNode = el;
      children.push(node);
      return node;
    },
    removeChild: (node) => {
      const i = children.indexOf(node);
      if (i >= 0) children.splice(i, 1);
      return node;
    },
    replaceChildren: (...nodes) => {
      children.length = 0;
      nodes.forEach((n) => children.push(n));
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent: (evt) => {
      const type = typeof evt === 'string' ? evt : evt.type;
      const eventObj = typeof evt === 'string'
        ? { type, target: el, currentTarget: el, preventDefault: () => {}, stopPropagation: () => {} }
        : { preventDefault: () => {}, stopPropagation: () => {}, target: el, currentTarget: el, ...evt };
      const list = listeners.get(type) || [];
      for (const fn of [...list]) fn(eventObj);
      return true;
    },
    click: () => el.dispatchEvent('click'),
    focus: () => {},
    blur: () => {},
    scrollIntoView: () => {},
    closest: () => null,
    contains: (other) => other === el || children.includes(other),
    querySelector: () => null,
    querySelectorAll: () => [],
    getContext: (kind) => (kind === '2d' ? ctx : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 640, right: 1024, bottom: 640 }),
  };
  ctx.canvas = el;
  el.parentElement = { clientWidth: 1024, clientHeight: 640, appendChild: () => {}, removeChild: () => {} };
  el.parentNode = el.parentElement;
  return el;
}

function loadFullRuntime({ allowWorker = false } = {}) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'Inline script must exist in index.html');
  const scriptBody = match[1].replace(
    "window.addEventListener('DOMContentLoaded', () => MAIN.init());",
    'globalThis.__LAB__ = { SECURITY, CONSTANTS, UNITS, PHYSICS, PARTICLES, COLLISION, CLASSIFIER, EFFECTS, AUDIO, RENDERER, CAMERA, ANIMATIONS, VALIDATION, UI, MAIN };'
  );

  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) {
      const isCanvas = /canvas/i.test(id);
      const isBtn = /btn/i.test(id);
      const isInput = /input|slider|scrubber|check|toggle/i.test(id);
      const isSelect = /select/i.test(id);
      const tag = isCanvas ? 'canvas' : isBtn ? 'button' : isSelect ? 'select' : isInput ? 'input' : 'div';
      elements.set(id, createMockElement(tag, id));
    }
    return elements.get(id);
  };

  // Seed initial class/aria attributes for the integrator toggle buttons from index.html
  const asymBtn = getEl('intAsymBtn');
  asymBtn.classList.add('active');
  asymBtn.setAttribute('aria-pressed', 'true');
  const symBtn = getEl('intSymBtn');
  symBtn.setAttribute('aria-pressed', 'false');

  class MockWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
    }
    postMessage() {}
    terminate() { this.terminated = true; }
  }

  let rafSeq = 0;
  const docListeners = new Map();
  const winListeners = new Map();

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
    Date,
    RegExp,
    Error,
    TypeError,
    RangeError,
    isFinite,
    isNaN,
    parseFloat,
    parseInt,
    Float64Array,
    Float32Array,
    Int32Array,
    Uint32Array,
    Uint16Array,
    Uint8Array,
    ArrayBuffer,
    performance: { now: () => nodePerf.now() },
    requestAnimationFrame: () => ++rafSeq,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    Blob: class MockBlob { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Worker: allowWorker ? MockWorker : undefined,
    document: {
      hidden: false,
      activeElement: null,
      body: createMockElement('body'),
      documentElement: createMockElement('html'),
      getElementById: getEl,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => createMockElement(tag),
      createElementNS: (_ns, tag) => createMockElement(tag),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      addEventListener: (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      removeEventListener: () => {},
    },
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 1,
      scrollY: 0,
      addEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      scrollTo: () => {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(scriptBody, sandbox, { filename: 'index.html' });
  return { lab: sandbox.__LAB__, elements, getEl, sandbox };
}

function advancePresetToContact(lab, presetKey) {
  const { CONSTANTS, PHYSICS, VALIDATION } = lab;
  const p = CONSTANTS.PRESETS[presetKey];
  const cfg = {
    bodyA: { ...p.bodyA },
    bodyB: { ...p.bodyB },
    separationKm: p.separationKm,
    vInfKms: p.vInfKms,
    angleDeg: p.angleDeg,
    flybyFactor: p.flybyFactor,
    is2D: false,
    symmetricIntegrator: false,
    thirdBody: p.thirdBody,
    particleCount: 400,
  };
  VALIDATION.validateConfig(cfg);
  const state = PHYSICS.createInitialState(cfg, null);
  let steps = 0;
  while (!state.collided && !state.flybyTriggered && steps < 4000) {
    PHYSICS.stepVerlet(state);
    steps++;
  }
  return { cfg, state, steps };
}

/* ============================================================================
 * TEST 1: Metadata, HTML, README & package.json Honesty
 * ========================================================================== */
test('1. Metadata, HTML, README, and package.json honesty & synchronization', () => {
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'metadata.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const { lab } = loadFullRuntime();

  assert.equal(meta.name, 'CollisionLab', 'metadata.json name must stay CollisionLab');
  const metaDescMatch = html.match(/<meta\s+name="description"\s+content="([^"]+)"\s*\/?>/i);
  const ogDescMatch = html.match(/<meta\s+property="og:description"\s+content="([^"]+)"\s*\/?>/i);
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const ogTitleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"\s*\/?>/i);

  assert.ok(metaDescMatch && ogDescMatch && titleMatch && ogTitleMatch, 'HTML title/description/og tags must exist');
  assert.equal(metaDescMatch[1], meta.description, 'meta description must match metadata.json verbatim');
  assert.equal(ogDescMatch[1], meta.description, 'og:description must match metadata.json verbatim');
  assert.match(titleMatch[1], /CollisionLab/, '<title> must contain CollisionLab');
  assert.match(ogTitleMatch[1], /CollisionLab/, 'og:title must contain CollisionLab');

  const unbuiltRe = /machine[\s-]learning|tensorflow|chart\.js/i;
  assert.doesNotMatch(JSON.stringify(meta), unbuiltRe, 'metadata.json must not claim unbuilt ML/TF/Chart.js');
  assert.doesNotMatch(html, unbuiltRe, 'index.html must not claim unbuilt ML/TF/Chart.js');
  assert.doesNotMatch(html, /\d+%\s*confidence\)/i, 'index.html must not label rule margins as % confidence)');
  assert.equal(
    lab.CLASSIFIER.OUTCOMES.vaporization.name,
    'Super-catastrophic disruption',
    'vaporization display label must be Super-catastrophic disruption'
  );

  record(
    '1a. Meta/HTML honesty',
    'metadata.json + index.html',
    'desc exact match; 0 ML/TF/Chart.js; 0 "% confidence)"',
    'exact match & 0 false claims',
    'PASS',
    `vaporization.name="${lab.CLASSIFIER.OUTCOMES.vaporization.name}"`
  );

  assert.match(readme, /npm run validate/, 'README.md must document npm run validate');
  assert.match(readme, /Known Simplifications/i, 'README.md must document Known Simplifications');
  const validateScript = pkg.scripts && pkg.scripts.validate ? pkg.scripts.validate : '';
  const requiredSuites = [
    'security-and-physics.test.mjs',
    'phase1-conservation.test.mjs',
    'phase2-orbital-and-integrator.test.mjs',
    'phase3-particles-sph.test.mjs',
    'phase4-scaling-and-classifier.test.mjs',
    'phase5-integration-and-regression.test.mjs',
  ];
  for (const s of requiredSuites) {
    assert.ok(validateScript.includes(s), `package.json validate script must include ${s}`);
  }

  record(
    '1b. README & npm validate',
    'README.md + package.json',
    '6/6 suites wired; README synced',
    'all 6 suites in scripts.validate',
    'PASS',
    'Documents scope, known simplifications, and npm run validate'
  );
});

/* ============================================================================
 * TEST 2: End-to-End MAIN Lifecycle & stepVerletSymmetric Toggle
 * ========================================================================== */
test('2. End-to-end MAIN lifecycle, stepVerletSymmetric toggle, 100-orbit boundness, flyby scrub', () => {
  const { lab, getEl } = loadFullRuntime();
  const { MAIN, VALIDATION, PHYSICS, CONSTANTS } = lab;

  MAIN.init();
  assert.equal(MAIN._initialized, true);
  assert.equal(MAIN.config.symmetricIntegrator, false, 'Default integrator must be adaptive (false)');
  assert.equal(MAIN.state.phase, 'APPROACH');

  // Toggle symmetric on via #intSymBtn click
  getEl('intSymBtn').click();
  assert.equal(MAIN.config.symmetricIntegrator, true, 'Clicking #intSymBtn enables symmetricIntegrator');
  assert.equal(getEl('intSymBtn').classList.contains('active'), true);
  assert.equal(getEl('intSymBtn').getAttribute('aria-pressed'), 'true');
  assert.equal(getEl('intAsymBtn').classList.contains('active'), false);
  assert.equal(getEl('intAsymBtn').getAttribute('aria-pressed'), 'false');

  // Preserved across loadPreset
  MAIN.loadPreset('mars_mars');
  assert.equal(MAIN.config.symmetricIntegrator, true, 'symmetricIntegrator preserved across loadPreset');

  // Toggle back off via #intAsymBtn click
  getEl('intAsymBtn').click();
  assert.equal(MAIN.config.symmetricIntegrator, false, 'Clicking #intAsymBtn disables symmetricIntegrator');
  assert.equal(getEl('intAsymBtn').classList.contains('active'), true);
  assert.equal(getEl('intAsymBtn').getAttribute('aria-pressed'), 'true');
  assert.equal(getEl('intSymBtn').classList.contains('active'), false);

  // Coercion in VALIDATION.validateConfig
  const cYes = structuredClone(MAIN.config);
  cYes.symmetricIntegrator = 'yes';
  VALIDATION.validateConfig(cYes);
  assert.strictEqual(cYes.symmetricIntegrator, true);
  const cZero = structuredClone(MAIN.config);
  cZero.symmetricIntegrator = 0;
  VALIDATION.validateConfig(cZero);
  assert.strictEqual(cZero.symmetricIntegrator, false);

  record(
    '2a. MAIN init & toggle',
    'MAIN + UI + VALIDATION',
    'default=false; click toggles; preset-preserved; bool-coerced',
    'exact DOM/state sync',
    'PASS',
    'Checked #intSymBtn/#intAsymBtn .active & aria-pressed'
  );

  // predictTrajectory parity on all 6 presets (earth_theia, near_miss, and the rest)
  let worstRelT = 0;
  let worstRelMin = 0;
  let worstDb = 0;
  for (const key of Object.keys(CONSTANTS.PRESETS)) {
    const p = CONSTANTS.PRESETS[key];
    const baseCfg = {
      bodyA: { ...p.bodyA },
      bodyB: { ...p.bodyB },
      separationKm: p.separationKm,
      vInfKms: p.vInfKms,
      angleDeg: p.angleDeg,
      flybyFactor: p.flybyFactor,
      is2D: false,
      thirdBody: p.thirdBody,
      particleCount: 1500,
    };
    const cfgA = { ...baseCfg, symmetricIntegrator: false };
    const cfgS = { ...baseCfg, symmetricIntegrator: true };
    VALIDATION.validateConfig(cfgA);
    VALIDATION.validateConfig(cfgS);
    const predA = PHYSICS.predictTrajectory(cfgA);
    const predS = PHYSICS.predictTrajectory(cfgS);
    assert.equal(predA.truncated, false, `${key} asym must not truncate`);
    assert.equal(predS.truncated, false, `${key} sym must not truncate`);
    assert.equal(predS.willCollide, predA.willCollide, `${key} willCollide parity`);
    const relT = Math.abs(predS.timeToEvent - predA.timeToEvent) / Math.max(Math.abs(predA.timeToEvent), 1);
    const relMin = Math.abs(predS.minSep - predA.minSep) / Math.max(Math.abs(predA.minSep), 1);
    worstRelT = Math.max(worstRelT, relT);
    worstRelMin = Math.max(worstRelMin, relMin);
    const bA = predA.collisionData?.bActual;
    const bS = predS.collisionData?.bActual;
    if (Number.isFinite(bA) && Number.isFinite(bS)) {
      worstDb = Math.max(worstDb, Math.abs(bS - bA));
    }
  }
  assert.ok(worstRelT < 5e-4, `predictTrajectory timeToEvent rel diff ${worstRelT} >= 5e-4`);
  assert.ok(worstRelMin < 1e-6, `predictTrajectory minSep rel diff ${worstRelMin} >= 1e-6`);
  assert.ok(worstDb < 5e-4, `predictTrajectory bActual diff ${worstDb} >= 5e-4`);

  // 100-orbit bound ellipse (e = 0.7) via stepVerletSymmetric starting at periapsis
  const G = CONSTANTS.G;
  const mA = CONSTANTS.M_EARTH;
  const mB = CONSTANTS.M_EARTH;
  const mTot = mA + mB;
  const e = 0.7;
  const a = 20 * CONSTANTS.R_EARTH;
  const rP = a * (1 - e);
  const vP = Math.sqrt((G * mTot * (1 + e)) / rP);
  const T = 2 * Math.PI * Math.sqrt((a ** 3) / (G * mTot));

  const ellCfg = {
    bodyA: { name: 'A', massEarth: 1, densityGcm3: 5.51, comp: 'rock', manualRadius: false, radiusKm: 6371, spinRevDay: 0, tiltDeg: 0 },
    bodyB: { name: 'B', massEarth: 1, densityGcm3: 5.51, comp: 'rock', manualRadius: false, radiusKm: 6371, spinRevDay: 0, tiltDeg: 0 },
    separationKm: rP / 1000,
    vInfKms: 1,
    angleDeg: 0,
    flybyFactor: 1,
    is2D: true,
    symmetricIntegrator: true,
    thirdBody: 'none',
    particleCount: 400,
  };
  VALIDATION.validateConfig(ellCfg);
  const ellState = PHYSICS.createInitialState(ellCfg, null);
  ellState.bodyA.pos = { x: -0.5 * rP, y: 0, z: 0 };
  ellState.bodyB.pos = { x: 0.5 * rP, y: 0, z: 0 };
  ellState.bodyA.vel = { x: 0, y: -0.5 * vP, z: 0 };
  ellState.bodyB.vel = { x: 0, y: 0.5 * vP, z: 0 };
  const e0 = PHYSICS.computeTotalEnergy(ellState);
  assert.ok(Number.isFinite(e0) && e0 < 0, 'Bound ellipse must have finite negative E0');
  ellState.energy0 = e0;
  ellState.energyNow = e0;
  ellState.energyScale0 = PHYSICS.computeEnergyScale(ellState);
  ellState.energyScaleMax = ellState.energyScale0;

  let firstHalfMax = 0;
  let lastHalfMax = 0;
  let ellSteps = 0;
  const tEnd = 100 * T;
  const tMid = 50 * T;
  while (ellState.time < tEnd && ellSteps < 400000) {
    PHYSICS.stepVerletSymmetric(ellState);
    assert.equal(ellState.collided, false, 'e=0.7 ellipse must not collide');
    const relE = Math.abs(ellState.energyNow - e0) / Math.abs(e0);
    if (ellState.time <= tMid) firstHalfMax = Math.max(firstHalfMax, relE);
    else lastHalfMax = Math.max(lastHalfMax, relE);
    ellSteps++;
  }
  assert.ok(ellState.time >= tEnd, 'Must complete 100 orbits within step budget');
  const driftRatio = lastHalfMax / Math.max(firstHalfMax, 1e-15);
  assert.ok(driftRatio < 1.05, `100-orbit secular growth ratio ${driftRatio} >= 1.05`);
  assert.ok(lastHalfMax < 1e-2, `100-orbit max |dE/E0| ${lastHalfMax} >= 1e-2`);

  record(
    '2b. Sym parity & 100-orbit',
    '6 presets + e=0.7 ellipse',
    `relT=${fmt(worstRelT)}, relMin=${fmt(worstRelMin)}, dB=${fmt(worstDb)}, 100T ratio=${fmt(driftRatio)}, max|dE/E0|=${fmt(lastHalfMax)}`,
    'relT,dB<5e-4; relMin<1e-6; ratio<1.05',
    'PASS',
    `steps=${ellSteps}, firstHalf=${fmt(firstHalfMax)}, lastHalf=${fmt(lastHalfMax)}`
  );

  // Near-miss flyby step-through & scrub-back
  MAIN.loadPreset('near_miss');
  assert.equal(MAIN.state.phase, 'APPROACH');
  let clicks = 0;
  while (MAIN.state.phase !== 'AFTERMATH' && clicks < 400) {
    MAIN.stepForwardOnce();
    clicks++;
  }
  assert.equal(MAIN.state.phase, 'AFTERMATH', `near_miss must reach AFTERMATH (stopped at ${MAIN.state.phase} after ${clicks})`);
  assert.equal(MAIN.state.ruleOutcome.id, 'flyby');
  const flybySpin = getEl('afRemnantSpin').textContent;
  const flybyE = getEl('afImpactEnergy').textContent;
  assert.equal(getEl('agreementBadge').textContent, '● Rule vs Particles: Agreement');
  assert.equal(flybySpin, 'Unchanged (flyby)');
  assert.equal(flybyE, '0 J (no contact)');

  MAIN.scrubToSnapshot(0);
  assert.equal(MAIN.state.phase, 'APPROACH');
  assert.equal(MAIN.state.time, 0);
  assert.equal(MAIN.state.collided, false);

  record(
    '2c. Flyby step & scrub',
    'MAIN near_miss lifecycle',
    `AFTERMATH in ${clicks} steps; scrub(0) restored`,
    'flyby + Agreement + scrub=0',
    'PASS',
    `spin="${flybySpin}", E="${flybyE}"`
  );
});

/* ============================================================================
 * TEST 3: UI Honesty & ls12RemnantApplicable
 * ========================================================================== */
test('3. UI aftermath & live-HUD honesty and ls12RemnantApplicable flag', () => {
  const { lab, getEl } = loadFullRuntime();
  const { MAIN, UI, CLASSIFIER, PHYSICS, CONSTANTS, VALIDATION } = lab;

  MAIN.init();

  // 3a. Aftermath panel pure-bin disclosure & disk label
  const craterRule = { id: 'cratering', name: 'Cratering', confidence: 89, reason: 'Small high-speed impactor.' };
  const craterStats = {
    largestRemnantPct: 99,
    secondRemnantPct: 0,
    diskPct: 0.5,
    escapedPct: 0.5,
    debrisFracPct: 1,
    moonFormed: false,
    remnantSpinHours: 24,
    mix: { iron: 30, rock: 70, ice: 0, gas: 0 },
    momentumErrorPct: 0,
    angMomentumErrorPct: 0,
    energyErrorPct: 0.004,
  };
  UI.updateAftermathPanel(MAIN.state, craterRule, craterStats);
  const simOutText = getEl('afSimOutcome').textContent;
  const diskText = getEl('afDiskMass').textContent;
  assert.match(simOutText, /\(pure bins: Perfect merger\)/, `Expected pure-bin hint in "${simOutText}"`);
  assert.doesNotMatch(diskText, />\s*Roche/i, `Disk label must not claim "> Roche": "${diskText}"`);
  assert.match(diskText, /Bound orbiting disk:/, `Expected "Bound orbiting disk:" in "${diskText}"`);

  record(
    '3a. Aftermath panel honesty',
    'UI.updateAftermathPanel',
    `sim="${simOutText}"`,
    'contains pure bins; no "> Roche"',
    'PASS',
    `disk="${diskText}"`
  );

  // 3b. Live HUD badge & telemetry strings
  MAIN.state.phase = 'APPROACH';
  MAIN.state.energyErrorPct = 0.012;
  MAIN.state.particleResult = null;
  const truncRochePred = { willCollide: false, rocheTriggered: true, truncated: true, minSep: 1e7, timeToEvent: 100 };
  UI.updateLiveHUD(MAIN.state, truncRochePred, 0, 1);

  const badgeApproach = getEl('energyBadge').textContent;
  assert.match(badgeApproach, /ΔE\/E_scale/, `Expected ΔE/E_scale in "${badgeApproach}"`);
  assert.doesNotMatch(badgeApproach, /ΔE\/E₀/, `Must not show ΔE/E₀ in "${badgeApproach}"`);
  assert.match(getEl('hudPredStatus').textContent, /Flyby \(Roche Breach\)/);
  assert.match(getEl('hudPredStatus').textContent, /\(truncated\)/);
  assert.match(getEl('valTimeToImpact').textContent, /\(step cap\)/);
  assert.match(getEl('valEscVel').textContent, /v'_esc:/);
  assert.match(getEl('valQrRatio').textContent, /Q\*'_RD/);
  assert.match(getEl('valAngMomentum').textContent, /rigid /);

  MAIN.state.phase = 'AFTERMATH';
  MAIN.state.particleResult = craterStats;
  UI.updateLiveHUD(MAIN.state, truncRochePred, 0, 1);
  const badgeAfter = getEl('energyBadge').textContent;
  assert.match(badgeAfter, /SPH ΔE\/E_s/, `Expected SPH ΔE/E_s post-impact in "${badgeAfter}"`);

  record(
    '3b. Live HUD honesty',
    'UI.updateLiveHUD',
    'ΔE/E_scale -> SPH ΔE/E_s; Roche/truncated/v\'_esc/Q*\'_RD/rigid',
    'all honest labels present',
    'PASS',
    `approach="${badgeApproach}"; after="${badgeAfter}"`
  );

  // 3c. ls12RemnantApplicable flag
  const classifyPreset = (key) => {
    const p = CONSTANTS.PRESETS[key];
    const cfg = {
      bodyA: { ...p.bodyA },
      bodyB: { ...p.bodyB },
      separationKm: p.separationKm,
      vInfKms: p.vInfKms,
      angleDeg: p.angleDeg,
      flybyFactor: p.flybyFactor,
      is2D: false,
      symmetricIntegrator: false,
      thirdBody: p.thirdBody,
      particleCount: 400,
    };
    VALIDATION.validateConfig(cfg);
    const st = PHYSICS.createInitialState(cfg, null);
    const pr = PHYSICS.predictTrajectory(cfg);
    return { st, out: CLASSIFIER.classify(st, pr) };
  };

  const hnr = classifyPreset('hit_and_run').out;
  const fly = classifyPreset('near_miss').out;
  const et = classifyPreset('earth_theia').out;
  const cm = classifyPreset('comet_moon').out;
  const nmState = classifyPreset('near_miss').st;
  const tidalOut = CLASSIFIER.classify(nmState, {
    willCollide: false,
    rocheTriggered: true,
    minSep: 0.7 * nmState.metrics.dRoche,
    timeToEvent: 1000,
  });

  assert.equal(hnr.id, 'hit_and_run');
  assert.equal(fly.id, 'flyby');
  assert.equal(tidalOut.id, 'tidal_disruption');
  assert.strictEqual(hnr.ls12RemnantApplicable, false, 'hit_and_run ls12RemnantApplicable must be false');
  assert.strictEqual(fly.ls12RemnantApplicable, false, 'flyby ls12RemnantApplicable must be false');
  assert.strictEqual(tidalOut.ls12RemnantApplicable, false, 'tidal flyby ls12RemnantApplicable must be false');
  assert.strictEqual(et.ls12RemnantApplicable, true, 'earth_theia ls12RemnantApplicable must be true');
  assert.strictEqual(cm.ls12RemnantApplicable, true, 'comet_moon ls12RemnantApplicable must be true');

  for (const [label, o] of [['hit_and_run', hnr], ['flyby', fly], ['tidal', tidalOut], ['earth_theia', et], ['comet_moon', cm]]) {
    assert.ok(Number.isFinite(o.ls12RemnantFrac), `${label} ls12RemnantFrac must be finite`);
    assert.ok(o.ls12RemnantFrac >= 0 && o.ls12RemnantFrac <= 1, `${label} ls12RemnantFrac in [0,1]`);
  }

  record(
    '3c. ls12RemnantApplicable',
    'CLASSIFIER.classify',
    'false: H&R/flyby/tidal; true: E-T/comet; all finite',
    'exact boolean regime flag',
    'PASS',
    `E-T frac=${fmt(et.ls12RemnantFrac)}, H&R frac=${fmt(hnr.ls12RemnantFrac)}`
  );
});

/* ============================================================================
 * TEST 4: Static Security & Repo Hygiene Regression
 * ========================================================================== */
test('4. Static security and repository hygiene regression', () => {
  // Build unsafe sink pattern via concatenation so this file holds zero banned literals
  const UNSAFE_SINK_RE = new RegExp(
    '\\b(' + ['inner', 'HTML'].join('') + '|' + ['outer', 'HTML'].join('') + '|' + ['insertAdjacent', 'HTML'].join('') + ')\\b|'
    + ['document', 'write'].join('\\.') + '\\s*\\(|'
    + '\\b' + ['ev', 'al'].join('') + '\\s*\\(|'
    + '\\bnew\\s+' + ['Func', 'tion'].join('') + '\\s*\\('
  );

  const valDir = path.join(ROOT, 'tests', 'validation');
  const valFiles = fs.readdirSync(valDir).filter((f) => f.endsWith('.test.mjs')).sort();
  assert.ok(valFiles.length >= 5, `Expected at least 5 validation suites, found ${valFiles.length}`);

  const offending = [];
  for (const f of valFiles) {
    const src = fs.readFileSync(path.join(valDir, f), 'utf8');
    if (UNSAFE_SINK_RE.test(src)) offending.push(f);
  }
  assert.deepEqual(offending, [], `All 5 validation suites must have zero unsafe sink matches; hit: ${offending.join(', ')}`);
  assert.equal(UNSAFE_SINK_RE.test(html), false, 'index.html must have zero unsafe sink matches');

  // 3-way CSP SHA-256 parity
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const computed = 'sha256-' + crypto.createHash('sha256').update(scriptMatch[1], 'utf8').digest('base64');
  const htmlCsp = (html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i) || [])[1] || '';
  const headers = fs.readFileSync(path.join(ROOT, 'public', '_headers'), 'utf8');
  assert.ok(htmlCsp.includes(`'${computed}'`), 'index.html CSP hash must match inline script');
  assert.ok(headers.includes(`'${computed}'`), 'public/_headers CSP hash must match inline script');

  record(
    '4a. Sinks & 3-way CSP',
    '5 suites + index.html + _headers',
    `0 sink hits; ${computed.slice(0, 19)}... matched 3/3`,
    '0 hits & exact 3-way hash',
    'PASS',
    `Checked: ${valFiles.join(', ')}`
  );

  // Zero browser storage / network APIs in index.html
  const forbiddenApiRe = /\b(localStorage|sessionStorage|XMLHttpRequest)\b|document\.cookie|\bfetch\s*\(/;
  assert.doesNotMatch(html, forbiddenApiRe, 'index.html must not use browser storage or network APIs');

  // SECURITY.md limit alignment
  const { lab } = loadFullRuntime();
  const secMd = fs.readFileSync(path.join(ROOT, 'SECURITY.md'), 'utf8');
  assert.equal(lab.SECURITY.MAX_PARTICLE_COUNT, 10000);
  assert.match(secMd, /10000/, 'SECURITY.md must document MAX_PARTICLE_COUNT=10000');
  assert.match(secMd, /substeps\s*<=\s*24/, 'SECURITY.md must document substeps <= 24');
  assert.match(secMd, /rejectedFrames/, 'SECURITY.md must document rejectedFrames');

  record(
    '4b. Storage & SECURITY.md',
    'index.html + SECURITY.md',
    '0 storage/fetch; MAX_N=10000, substeps<=24, rejectedFrames',
    '0 API hits & doc aligned',
    'PASS',
    'Single-file zero-network invariant holds'
  );
});

/* ============================================================================
 * TEST 5: Honest Node.js VM CPU Timing Benchmarks
 * ========================================================================== */
test('5. Honest Node.js VM CPU timing benchmarks', () => {
  const { lab } = loadFullRuntime();
  const { CONSTANTS, PHYSICS, VALIDATION, PARTICLES, COLLISION } = lab;

  // 5a. earth_theia approach (asym vs sym) + 6-preset predictTrajectory
  const runApproach = (sym) => {
    const p = CONSTANTS.PRESETS.earth_theia;
    const cfg = {
      bodyA: { ...p.bodyA },
      bodyB: { ...p.bodyB },
      separationKm: p.separationKm,
      vInfKms: p.vInfKms,
      angleDeg: p.angleDeg,
      flybyFactor: p.flybyFactor,
      is2D: false,
      symmetricIntegrator: sym,
      thirdBody: p.thirdBody,
      particleCount: 400,
    };
    VALIDATION.validateConfig(cfg);
    const st = PHYSICS.createInitialState(cfg, null);
    const t0 = nodePerf.now();
    let steps = 0;
    while (!st.collided && steps < 5000) {
      if (sym) PHYSICS.stepVerletSymmetric(st);
      else PHYSICS.stepVerlet(st);
      steps++;
    }
    const ms = nodePerf.now() - t0;
    assert.equal(st.collided, true);
    return { ms, steps };
  };

  const asymApp = runApproach(false);
  const symApp = runApproach(true);
  assert.ok(asymApp.ms < 2000, `asym approach ${asymApp.ms} ms >= 2000 ms`);
  assert.ok(symApp.ms < 2000, `sym approach ${symApp.ms} ms >= 2000 ms`);

  const presetKeys = Object.keys(CONSTANTS.PRESETS);
  assert.equal(presetKeys.length, 6);
  const tPred0 = nodePerf.now();
  for (const sym of [false, true]) {
    for (const key of presetKeys) {
      const p = CONSTANTS.PRESETS[key];
      const cfg = {
        bodyA: { ...p.bodyA },
        bodyB: { ...p.bodyB },
        separationKm: p.separationKm,
        vInfKms: p.vInfKms,
        angleDeg: p.angleDeg,
        flybyFactor: p.flybyFactor,
        is2D: false,
        symmetricIntegrator: sym,
        thirdBody: p.thirdBody,
        particleCount: 1500,
      };
      VALIDATION.validateConfig(cfg);
      const pr = PHYSICS.predictTrajectory(cfg);
      assert.equal(pr.truncated, false, `predictTrajectory(${key}, sym=${sym}) truncated`);
    }
  }
  const predTotalMs = nodePerf.now() - tPred0;
  assert.ok(predTotalMs < 5000, `12 predictTrajectory runs ${predTotalMs} ms >= 5000 ms`);

  record(
    '5a. Orbital CPU timings',
    'Node VM (1 thread)',
    `asym=${fmt(asymApp.ms)}ms/${asymApp.steps}st; sym=${fmt(symApp.ms)}ms/${symApp.steps}st; 12 pred=${fmt(predTotalMs)}ms`,
    '<2000ms app; <5000ms pred',
    'PASS',
    'All 6 presets untruncated in both modes'
  );

  // 5b. Single-frame SPH CPU timing at N = 400 (pairwise_plummer) and N = 1500 (com_monopole_exact_grad)
  const benchSph = (N) => {
    const { state } = advancePresetToContact(lab, 'earth_theia');
    PARTICLES.worker = null;
    PARTICLES.workerFailed = true;
    PARTICLES.spawnFromContact(state, N);
    const simRate = PARTICLES.simDuration / COLLISION.interactionRealSec;
    const simDt = Math.min((1 / 60) * simRate, PARTICLES.dtStep * 2.5);
    // Warm-up 1 frame, then average 3 frames
    PARTICLES.step(state, simDt);
    const t0 = nodePerf.now();
    const frames = 3;
    for (let i = 0; i < frames; i++) PARTICLES.step(state, simDt);
    const avgMs = (nodePerf.now() - t0) / frames;
    assert.ok(Number.isFinite(PARTICLES.pos[0]) && Number.isFinite(PARTICLES.vel[0]), `N=${N} finite after step`);
    assert.ok(avgMs < 10000, `N=${N} avgMs ${avgMs} >= 10000`);
    const regime = N <= PARTICLES.DIRECT_GRAV_MAX_N ? 'pairwise_plummer' : 'com_monopole_exact_grad';
    PARTICLES.active = false;
    return { avgMs, regime, simDt };
  };

  const b400 = benchSph(400);
  const b1500 = benchSph(1500);

  record(
    '5b. SPH frame CPU timings',
    'Node VM stepFallbackCPU',
    `N=400: ${fmt(b400.avgMs)}ms/fr; N=1500: ${fmt(b1500.avgMs)}ms/fr`,
    'finite & <10000ms/fr',
    'PASS',
    `400=${b400.regime}, 1500=${b1500.regime}; avg of 3 frames after 1 warmup`
  );
});

after(() => {
  console.log('\n=== PHASE 5 INTEGRATION & REGRESSION SUMMARY ===');
  for (const r of RESULTS) {
    console.log(`[${r.status}] ${r.name} | ${r.scope} | measured: ${r.measured} | threshold: ${r.threshold} | ${r.notes}`);
  }
  const passed = RESULTS.filter((r) => r.status === 'PASS').length;
  console.log(`TOTAL CHECKS: ${passed}/${RESULTS.length} PASS\n`);
});
