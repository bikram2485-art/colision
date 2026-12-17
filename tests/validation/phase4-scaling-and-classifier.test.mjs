/**
 * Phase 4 Verification & Validation Suite: Collision Scaling Laws & Classifier
 *
 * Covers CollisionLab (/index.html) scaling relations, Roche diagnostics,
 * 14-outcome classifier, flyby handling, and primary-anchored SPH settlement:
 *   1. Leinhardt & Stewart (2012) gravity-regime analytical scaling identities:
 *      equal-mass head-on, pure-energy limit, A<->B swap symmetry, unequal-mass
 *      monotonicity, spherical-cap alpha(b), oblique Q*'_RD(b), v'_esc limits,
 *      universal remnant-mass law continuity/slope, and removal of ad-hoc compMod.
 *   2. Contact obliquity consistency (collisionData uses actual contact bActual).
 *   3. manualRadius effective density consistency, fluid (2.44) vs rigid (1.26)
 *      Roche limits, deepRocheTidal sensitivity, and expectedPeriapsis match.
 *   4. 14-outcome classifier reachability, A<->B swap invariance, and uncalibrated
 *      boundary-margin score honesty (50% on thresholds, rising monotonically).
 *   5. COLLISION.beginFlyby Roche flag propagation and compareWithParticles
 *      flyby / tidal-flyby / rule-independence checks.
 *   6. 6-preset benchmark audit (plus hardcoded radiusKm discrepancy check) and
 *      primary-anchored SPH settlement recoil fix (hit_and_run, swapped mass, NaN).
 *   7. 1D monotonicity sweeps over vInf and angleDeg.
 *
 * Security: loads the inline script strictly via vm.runInNewContext.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const HTML_PATH = path.join(process.cwd(), 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

const RESULTS = [];
const PRESET_ROWS = [];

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

function createMockElement(tagName = 'div') {
  const attrs = new Map();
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
    children: [],
    classList: {
      add: (...c) => c.forEach((x) => classSet.add(x)),
      remove: (...c) => c.forEach((x) => classSet.delete(x)),
      toggle: (c, force) => (force === undefined
        ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true))
        : (force ? (classSet.add(c), true) : (classSet.delete(c), false))),
      contains: (c) => classSet.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    appendChild: (node) => node,
    replaceChildren: () => {},
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 640 }),
  };
  el.parentElement = { clientWidth: 1024, clientHeight: 640 };
  return el;
}

function loadRuntime() {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'Inline script must exist in index.html');
  const scriptBody = match[1].replace(
    "window.addEventListener('DOMContentLoaded', () => MAIN.init());",
    'globalThis.__LAB__ = { SECURITY, CONSTANTS, UNITS, PHYSICS, VALIDATION, CLASSIFIER, PARTICLES, COLLISION };'
  );
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createMockElement(id.includes('Canvas') ? 'canvas' : 'div'));
    return elements.get(id);
  };
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object,
    Float64Array, Float32Array, Uint8Array, Int32Array, Uint32Array, Uint16Array, ArrayBuffer,
    Map, Set, RegExp, Error, TypeError, RangeError, JSON, Promise, isNaN, isFinite, parseFloat, parseInt,
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    Blob: class MockBlob { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Worker: class MockWorker { postMessage() {} terminate() {} },
    document: {
      hidden: false,
      documentElement: createMockElement('html'),
      body: createMockElement('body'),
      getElementById: getEl,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => createMockElement(tag),
      createElementNS: (_ns, tag) => createMockElement(tag),
      addEventListener: () => {},
    },
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 1,
      scrollY: 0,
      addEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(scriptBody, sandbox, { filename: 'index.html' });
  return sandbox.__LAB__;
}

function makeConfig(CONSTANTS, overrides = {}) {
  const base = CONSTANTS.PRESETS.earth_theia;
  return {
    bodyA: { ...base.bodyA, ...(overrides.bodyA || {}) },
    bodyB: { ...base.bodyB, ...(overrides.bodyB || {}) },
    separationKm: overrides.separationKm ?? 120000,
    vInfKms: overrides.vInfKms ?? 4.0,
    angleDeg: overrides.angleDeg ?? 0,
    flybyFactor: overrides.flybyFactor ?? 1.0,
    is2D: overrides.is2D ?? false,
    thirdBody: overrides.thirdBody ?? 'none',
    particleCount: overrides.particleCount ?? 400,
  };
}

function presetConfig(CONSTANTS, key, overrides = {}) {
  const p = CONSTANTS.PRESETS[key];
  return {
    bodyA: { ...p.bodyA, ...(overrides.bodyA || {}) },
    bodyB: { ...p.bodyB, ...(overrides.bodyB || {}) },
    separationKm: overrides.separationKm ?? p.separationKm,
    vInfKms: overrides.vInfKms ?? p.vInfKms,
    angleDeg: overrides.angleDeg ?? p.angleDeg,
    flybyFactor: overrides.flybyFactor ?? p.flybyFactor,
    is2D: overrides.is2D ?? false,
    thirdBody: overrides.thirdBody ?? p.thirdBody,
    particleCount: overrides.particleCount ?? 400,
  };
}

const lab = loadRuntime();

// ============================================================================
// TEST 1: Leinhardt & Stewart (2012) analytical scaling identities
// ============================================================================
test('1. LS12 gravity-regime analytical scaling identities & limits', () => {
  const { CONSTANTS, PHYSICS } = lab;
  const { G, M_EARTH, R_EARTH, C_STAR_LS12, RHO_1_LS12, MU_BAR_LS12 } = CONSTANTS;

  // 1a. Equal-mass head-on + pure-energy limit (muBar = 2/3)
  const sEq = PHYSICS.computeLS12Scaling(M_EARTH, M_EARTH, R_EARTH, R_EARTH, 0);
  const rC1Ref = Math.cbrt((3 * 2 * M_EARTH) / (4 * Math.PI * RHO_1_LS12));
  const qRef = C_STAR_LS12 * 0.8 * Math.PI * RHO_1_LS12 * G * rC1Ref * rC1Ref;
  const relEq = Math.max(
    Math.abs(sEq.qStarRD_eq - qRef) / qRef,
    Math.abs(sEq.qStarRD_gamma - qRef) / qRef,
    Math.abs(sEq.qStarRD_oblique - qRef) / qRef,
    Math.abs(sEq.rC1 - rC1Ref) / rC1Ref,
    Math.abs(sEq.alpha - 1),
    Math.abs(sEq.massFactor - 1),
    Math.abs(sEq.obliqueFactor - 1)
  );
  const sEnergy = PHYSICS.computeLS12Scaling(M_EARTH, 0.1 * M_EARTH, R_EARTH, 0.5 * R_EARTH, 0.7, { muBar: 2 / 3 });
  const relEnergy = Math.max(
    Math.abs(sEnergy.massFactor - 1),
    Math.abs(sEnergy.obliqueFactor - (sEnergy.mu / sEnergy.muAlpha)) / (sEnergy.mu / sEnergy.muAlpha)
  );
  assert.ok(relEq < 1e-14 && relEnergy < 1e-14);
  record('1a. LS12 equal-mass & energy limit', 'gamma=1, b=0 & muBar=2/3', `relEq=${fmt(relEq)}, relE=${fmt(relEnergy)}`, '< 1e-14', 'PASS', 'Exact identity + muBar=2/3 limit');

  // 1b. A <-> B swap symmetry (including equal-mass unequal-radius)
  const pairs = [
    [1, 0.1, 6371, 3164, 0.7],
    [1, 1, 6000, 9000, 0.45],
    [0.05, 3.2, 2100, 11000, 0.82],
    [0.001, 1.0, 500, 6371, 0.99],
    [10, 0.5, 25000, 4800, 0.0],
    [0.2, 0.2, 3500, 3500, 1.0],
  ];
  let worstSwap = 0;
  for (const [mA, mB, rA, rB, b] of pairs) {
    const ab = PHYSICS.computeLS12Scaling(mA * M_EARTH, mB * M_EARTH, rA * 1e3, rB * 1e3, b);
    const ba = PHYSICS.computeLS12Scaling(mB * M_EARTH, mA * M_EARTH, rB * 1e3, rA * 1e3, b);
    worstSwap = Math.max(
      worstSwap,
      Math.abs(ab.gamma - ba.gamma),
      Math.abs(ab.bCrit - ba.bCrit),
      Math.abs(ab.alpha - ba.alpha),
      Math.abs(ab.qStarRD_gamma - ba.qStarRD_gamma) / ab.qStarRD_gamma,
      Math.abs(ab.vEscPrime - ba.vEscPrime) / ab.vEscPrime,
      Number.isFinite(ab.qStarRD_oblique)
        ? Math.abs(ab.qStarRD_oblique - ba.qStarRD_oblique) / ab.qStarRD_oblique
        : (ab.qStarRD_oblique === ba.qStarRD_oblique ? 0 : 1)
    );
  }
  assert.ok(worstSwap < 1e-15);
  record('1b. LS12 A<->B swap symmetry', '6 pairs incl. mA=mB, rA!=rB', `worst rel=${fmt(worstSwap)}`, '< 1e-15', 'PASS', 'Strict swap invariance');

  // 1c. Unequal-mass factor exactness & monotonicity
  const gammas = [1.0, 0.5, 0.2, 0.1, 0.01, 0.001];
  const mTot = 2 * M_EARTH;
  let prevQ = 0;
  let worstGamRel = 0;
  for (const g of gammas) {
    const mT = mTot / (1 + g);
    const mP = (mTot * g) / (1 + g);
    const s = PHYSICS.computeLS12Scaling(mT, mP, R_EARTH, R_EARTH * Math.cbrt(g), 0);
    const refFac = Math.pow(((g + 1) ** 2) / (4 * g), 2 / (3 * MU_BAR_LS12) - 1);
    worstGamRel = Math.max(worstGamRel, Math.abs(s.massFactor - refFac) / refFac);
    assert.ok(s.qStarRD_gamma > prevQ, `Q*_RD,gamma must increase as gamma drops (${g})`);
    prevQ = s.qStarRD_gamma;
  }
  assert.ok(worstGamRel < 1e-14);
  record('1c. Unequal-mass scaling', 'gamma = 1..1e-3 (fixed M_tot)', `worst rel=${fmt(worstGamRel)}, monotone=true`, '< 1e-14', 'PASS', 'Strictly increases as gamma -> 0');

  // 1d. Spherical-cap alpha(b) & oblique Q*'_RD(b)
  const rT = 6000e3, rP = 2000e3;
  const bFull = (rT - rP) / (rT + rP);
  const bCrit = rT / (rT + rP);
  const s0 = PHYSICS.computeLS12Scaling(M_EARTH, 0.05 * M_EARTH, rT, rP, 0);
  const sFull = PHYSICS.computeLS12Scaling(M_EARTH, 0.05 * M_EARTH, rT, rP, bFull);
  const sCrit = PHYSICS.computeLS12Scaling(M_EARTH, 0.05 * M_EARTH, rT, rP, bCrit);
  const sOne = PHYSICS.computeLS12Scaling(M_EARTH, 0.05 * M_EARTH, rT, rP, 1.0);
  const capErr = Math.max(
    Math.abs(s0.alpha - 1),
    Math.abs(sFull.alpha - 1),
    Math.abs(sCrit.alpha - 0.5),
    Math.abs(sOne.alpha - 0)
  );
  assert.equal(sOne.qStarRD_oblique, Infinity);
  let prevAlpha = 1, prevQobl = 0;
  for (let i = 0; i <= 99; i++) {
    const b = i / 100;
    const sb = PHYSICS.computeLS12Scaling(M_EARTH, 0.05 * M_EARTH, rT, rP, b);
    assert.ok(sb.alpha <= prevAlpha + 1e-15);
    assert.ok(sb.qStarRD_oblique >= prevQobl * (1 - 1e-15));
    prevAlpha = sb.alpha;
    prevQobl = sb.qStarRD_oblique;
  }
  // Confirm computeAnalyticalMetrics gives finite qrRatio = 0 at angleDeg = 90
  const m90 = PHYSICS.computeAnalyticalMetrics(makeConfig(CONSTANTS, { angleDeg: 90 }));
  assert.ok(Number.isFinite(m90.qrRatio) && m90.qrRatio === 0);
  assert.ok(capErr < 1e-15);
  record('1d. Spherical-cap alpha(b) & oblique', 'b in [0, 1], 100 steps', `capErr=${fmt(capErr)}, Q*(1)=Inf, qr(90)=0`, '< 1e-15', 'PASS', 'alpha(b_crit)=0.5; monotone');

  // 1e. Interacting mutual escape velocity v'_esc limits (equal-density bodies)
  const rho = 5000;
  const m1 = M_EARTH, m2 = 0.25 * M_EARTH;
  const r1 = Math.cbrt((3 * m1) / (4 * Math.PI * rho));
  const r2 = Math.cbrt((3 * m2) / (4 * Math.PI * rho));
  const rMerged = Math.cbrt(r1 ** 3 + r2 ** 3);
  const sv0 = PHYSICS.computeLS12Scaling(m1, m2, r1, r2, 0);
  const sv1 = PHYSICS.computeLS12Scaling(m1, m2, r1, r2, 1);
  const vRef0 = Math.sqrt((2 * G * (m1 + m2)) / rMerged);
  const vRef1 = Math.sqrt((2 * G * m1) / r1);
  const relV = Math.max(Math.abs(sv0.vEscPrime - vRef0) / vRef0, Math.abs(sv1.vEscPrime - vRef1) / vRef1);
  assert.ok(relV < 1e-14);
  record('1e. v\'_esc exact limits', 'alpha=1 & alpha=0 (equal rho)', `worst rel=${fmt(relV)}`, '< 1e-14', 'PASS', 'Matches merged & target v_esc');

  // 1f. Universal remnant-mass law continuity, exact points, slope -1.5
  const f0 = PHYSICS.predictLS12RemnantFrac(0);
  const f1 = PHYSICS.predictLS12RemnantFrac(1.0);
  const fLo = PHYSICS.predictLS12RemnantFrac(1.8 - 1e-12);
  const fHi = PHYSICS.predictLS12RemnantFrac(1.8 + 1e-12);
  const f36 = PHYSICS.predictLS12RemnantFrac(3.6);
  const slope = Math.log(PHYSICS.predictLS12RemnantFrac(20) / PHYSICS.predictLS12RemnantFrac(2)) / Math.log(10);
  assert.equal(f0, 1);
  assert.ok(Math.abs(f1 - 0.5) < 1e-15);
  assert.ok(Math.abs(fLo - 0.1) < 1e-11 && Math.abs(fHi - 0.1) < 1e-11);
  assert.ok(Math.abs(f36 - 0.1 * Math.pow(2, -1.5)) < 1e-15);
  assert.ok(Math.abs(slope - (-1.5)) < 1e-14);
  assert.equal(PHYSICS.predictLS12RemnantFrac(NaN), 1);
  assert.equal(PHYSICS.predictLS12RemnantFrac(-5), 1);
  let prevF = 1;
  for (const x of [0, 0.1, 0.5, 1.0, 1.5, 1.799, 1.8, 1.801, 2.5, 5, 10, 50, 100]) {
    const fx = PHYSICS.predictLS12RemnantFrac(x);
    assert.ok(fx <= prevF + 1e-15 && fx >= 0 && fx <= 1);
    prevF = fx;
  }
  record('1f. LS12 remnant-mass law', 'x in [0, 100], break at 1.8', `jump=${fmt(Math.abs(fHi - fLo))}, slope=${slope.toFixed(12)}`, 'jump<1e-11, slope=-1.5', 'PASS', 'Continuous; exact -1.5 tail');

  // 1g. Ad-hoc compMod removed from qStarRD
  const qComps = ['rocky', 'icy', 'gas', 'iron'].map((comp) => {
    const c = makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp, densityGcm3: 4.0, manualRadius: false },
      bodyB: { massEarth: 0.3, comp, densityGcm3: 4.0, manualRadius: false },
      angleDeg: 30,
    });
    return PHYSICS.computeAnalyticalMetrics(c).qStarRD;
  });
  const relComp = Math.max(...qComps.map((q) => Math.abs(q - qComps[0]) / qComps[0]));
  assert.ok(relComp < 1e-15);
  record('1g. No ad-hoc compMod in Q*\'_RD', '4 comps at fixed (M, rho)', `max rel=${fmt(relComp)}`, '< 1e-15', 'PASS', 'Legacy qStarModifier decoupled');
});

// ============================================================================
// TEST 2: Contact obliquity consistency (collisionData)
// ============================================================================
test('2. Contact obliquity consistency in stepVerlet collisionData', () => {
  const { CONSTANTS, PHYSICS } = lab;

  // 2a. Earth-Theia exact match at contact
  const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia'));
  for (let i = 0; i < 4000 && !st.collided; i++) PHYSICS.stepVerlet(st);
  assert.equal(st.collided, true);
  const cd = st.collisionData;
  const lsRef = PHYSICS.computeLS12Scaling(st.bodyA.mass, st.bodyB.mass, st.bodyA.radius, st.bodyB.radius, cd.bActual);
  const relAct = Math.max(
    Math.abs(cd.qStarRDActual - lsRef.qStarRD_oblique) / lsRef.qStarRD_oblique,
    Math.abs(cd.qrRatioActual - cd.qRActual / lsRef.qStarRD_oblique) / cd.qrRatioActual,
    Math.abs(cd.vEscPrimeActual - lsRef.vEscPrime) / lsRef.vEscPrime
  );
  assert.ok(relAct < 1e-14);
  record('2a. Contact LS12 on earth_theia', 'stepVerlet collisionData', `worst rel=${fmt(relAct)}`, '< 1e-14', 'PASS', 'Matches bActual exactly');

  // 2b. Divergent customVelB (config angleDeg=10, actual contact bActual > 0.65)
  const cfg = presetConfig(CONSTANTS, 'earth_theia', { angleDeg: 10, is2D: true });
  const m = PHYSICS.computeAnalyticalMetrics(cfg);
  const sep0 = cfg.separationKm * 1000;
  const v0 = Math.sqrt(m.vInf ** 2 + (2 * CONSTANTS.G * m.mTot) / sep0);
  const targetB = 0.72;
  const vTan = (m.rSum * m.vImp * targetB) / sep0;
  const vRad = -Math.sqrt(v0 * v0 - vTan * vTan);
  const stC = PHYSICS.createInitialState(cfg, { x: vRad, y: vTan, z: 0 });
  for (let i = 0; i < 4000 && !stC.collided; i++) PHYSICS.stepVerlet(stC);
  assert.equal(stC.collided, true);
  const cdC = stC.collisionData;
  const lsC = PHYSICS.computeLS12Scaling(stC.bodyA.mass, stC.bodyB.mass, stC.bodyA.radius, stC.bodyB.radius, cdC.bActual);
  const relCustom = Math.abs(cdC.qStarRDActual - lsC.qStarRD_oblique) / lsC.qStarRD_oblique;
  const ratioToInit = cdC.qStarRDActual / stC.metrics.qStarRD;
  assert.ok(cdC.bActual > 0.7 && relCustom < 1e-14 && ratioToInit > 2.5);
  record('2b. Divergent customVelB obliquity', 'cfg 10° vs actual b=0.72', `bAct=${cdC.bActual.toFixed(3)}, Q*act/Q*cfg=${ratioToInit.toFixed(2)}×, rel=${fmt(relCustom)}`, 'rel<1e-14, ratio>2.5', 'PASS', 'Uses bActual, not angleDeg');
});

// ============================================================================
// TEST 3: manualRadius density consistency & Roche-limit diagnostics
// ============================================================================
test('3. manualRadius density consistency, Roche limits & expectedPeriapsis', () => {
  const { CONSTANTS, UNITS, PHYSICS, CLASSIFIER } = lab;

  // 3a. manualRadius on bodyA and bodyB
  const cMan = makeConfig(CONSTANTS, {
    bodyA: { massEarth: 1.0, manualRadius: true, radiusKm: 20000, densityGcm3: 5.51 },
    bodyB: { massEarth: 0.2, manualRadius: true, radiusKm: 10000, densityGcm3: 4.50 },
  });
  const mMan = PHYSICS.computeAnalyticalMetrics(cMan);
  const sMan = PHYSICS.createInitialState(cMan);
  const rhoATrue = UNITS.deriveDensityKgm3(mMan.mA, 20000e3);
  const rhoBTrue = UNITS.deriveDensityKgm3(mMan.mB, 10000e3);
  const relRho = Math.max(
    Math.abs(mMan.rhoA - rhoATrue) / rhoATrue,
    Math.abs(mMan.rhoB - rhoBTrue) / rhoBTrue,
    Math.abs(sMan.bodyA.rho - rhoATrue) / rhoATrue,
    Math.abs(sMan.bodyB.rho - rhoBTrue) / rhoBTrue
  );
  assert.equal(mMan.nominalRhoA, 5510);
  assert.equal(mMan.densityConsistent, false);
  assert.ok(relRho < 1e-14);
  record('3a. manualRadius effective density', 'bodyA & bodyB overridden', `rel=${fmt(relRho)}, consistent=${mMan.densityConsistent}`, '< 1e-14', 'PASS', 'metrics & state.body.rho match');

  // 3b. Fluid (2.44) vs rigid (1.26) Roche + deepRocheTidal sensitivity
  const ratioFR = mMan.dRoche / mMan.dRocheRigid;
  const relFR = Math.abs(ratioFR - 2.44 / 1.26) / (2.44 / 1.26);
  const cSwap = makeConfig(CONSTANTS, {
    bodyA: { massEarth: 1.0, manualRadius: true, radiusKm: 6000, densityGcm3: 5.5 },
    bodyB: { massEarth: 1.0, manualRadius: true, radiusKm: 9000, densityGcm3: 5.5 },
  });
  const cSwapR = makeConfig(CONSTANTS, { bodyA: cSwap.bodyB, bodyB: cSwap.bodyA });
  const m1 = PHYSICS.computeAnalyticalMetrics(cSwap);
  const m2 = PHYSICS.computeAnalyticalMetrics(cSwapR);
  assert.ok(relFR < 1e-15 && Math.abs(m1.dRoche - m2.dRoche) < 1e-6);

  // Inflating primary radius drops its rho so dRoche shrinks below 1.48 * rSum
  const cCompact = makeConfig(CONSTANTS, {
    bodyA: { massEarth: 1.0, comp: 'rocky', densityGcm3: 5.51, manualRadius: false },
    bodyB: { massEarth: 0.05, comp: 'icy', densityGcm3: 1.0, manualRadius: false },
    vInfKms: 0.5, angleDeg: 45,
  });
  const stCompact = PHYSICS.createInitialState(cCompact);
  stCompact.collided = true;
  stCompact.rocheTriggered = true;
  const clsCompact = CLASSIFIER.classify(stCompact, null);

  const cPuffy = makeConfig(CONSTANTS, {
    bodyA: { massEarth: 1.0, comp: 'rocky', densityGcm3: 5.51, manualRadius: true, radiusKm: 18000 },
    bodyB: { massEarth: 0.05, comp: 'icy', densityGcm3: 1.0, manualRadius: false },
    vInfKms: 0.5, angleDeg: 45,
  });
  const stPuffy = PHYSICS.createInitialState(cPuffy);
  stPuffy.collided = true;
  stPuffy.rocheTriggered = true;
  const clsPuffy = CLASSIFIER.classify(stPuffy, null);
  assert.equal(clsCompact.id, 'tidal_disruption');
  assert.notEqual(clsPuffy.id, 'tidal_disruption');
  record('3b. Roche fluid/rigid & tidal gate', '2.44/1.26 & puffy primary', `relFR=${fmt(relFR)}, compact=${clsCompact.id}, puffy=${clsPuffy.id}`, 'rel<1e-15', 'PASS', 'deepRocheTidal uses effective rho');

  // 3c. expectedPeriapsis vs Keplerian orbital elements on near_miss
  const stNm = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'near_miss'));
  const elNm = PHYSICS.computeOrbitalElements(stNm);
  const relRp = Math.abs(stNm.metrics.expectedPeriapsis - elNm.periapsis) / elNm.periapsis;
  assert.ok(relRp < 1e-13);
  record('3c. expectedPeriapsis diagnostic', 'near_miss (flybyFactor=2.35)', `rel=${fmt(relRp)}`, '< 1e-13', 'PASS', 'Exact Keplerian r_p match');
});

// ============================================================================
// TEST 4: 14-outcome reachability, swap invariance & boundary-margin honesty
// ============================================================================
test('4. 14-outcome reachability, swap invariance & boundary-margin score', () => {
  const { CONSTANTS, PHYSICS, CLASSIFIER } = lab;

  const evalCase = (cfg, { collided = true, roche = false, pred = null } = {}) => {
    const st = PHYSICS.createInitialState(cfg);
    st.collided = collided;
    st.rocheTriggered = roche;
    return CLASSIFIER.classify(st, pred);
  };

  const cases = {
    flyby: () => {
      const cfg = presetConfig(CONSTANTS, 'near_miss');
      const m = PHYSICS.computeAnalyticalMetrics(cfg);
      return evalCase(cfg, { collided: false, pred: { willCollide: false, minSep: 2.6 * m.rSum, rocheTriggered: false } });
    },
    tidal_disruption: () => {
      const cfg = presetConfig(CONSTANTS, 'near_miss');
      const m = PHYSICS.computeAnalyticalMetrics(cfg);
      return evalCase(cfg, { collided: false, pred: { willCollide: false, minSep: 1.4 * m.rSum, rocheTriggered: true } });
    },
    vaporization: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 35, angleDeg: 0,
    })),
    disruption: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 21, angleDeg: 0,
    })),
    cratering: () => evalCase(presetConfig(CONSTANTS, 'asteroid_earth')),
    hit_and_run: () => evalCase(presetConfig(CONSTANTS, 'hit_and_run')),
    gas_capture: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 100, comp: 'gas', densityGcm3: 1.33 },
      bodyB: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 10, angleDeg: 10,
    })),
    moon_forming: () => evalCase(presetConfig(CONSTANTS, 'earth_theia'), { roche: true }),
    graze_merge: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 0.8, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 0.5, angleDeg: 40,
    })),
    icy_plume: () => evalCase(presetConfig(CONSTANTS, 'comet_moon')),
    erosion: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 12, angleDeg: 0,
    })),
    iron_core_merger: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'iron', densityGcm3: 7.87 },
      bodyB: { massEarth: 0.5, comp: 'iron', densityGcm3: 7.87 },
      vInfKms: 2, angleDeg: 0,
    })),
    partial_accretion: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 2, angleDeg: 0,
    })),
    perfect_merger: () => evalCase(makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 0.05, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: 0, angleDeg: 0,
    })),
  };

  const allIds = Object.keys(CLASSIFIER.OUTCOMES);
  assert.equal(allIds.length, 14);
  const seen = new Set();
  for (const [expectedId, fn] of Object.entries(cases)) {
    const res = fn();
    assert.equal(res.id, expectedId, `Expected ${expectedId}, got ${res.id} (qr=${res.qrRatio}, vR'=${res.vRatioPrime}, b=${res.bActual}/${res.bCrit})`);
    assert.equal(res.confidenceModel, 'uncalibrated_boundary_margin');
    assert.equal(res.isCalibratedProbability, false);
    assert.ok(Number.isInteger(res.confidence) && res.confidence >= 50 && res.confidence <= 95);
    assert.ok(Number.isFinite(res.nearestMargin) && res.nearestMargin >= 0);
    assert.ok(typeof res.nearestBoundary === 'string' && res.nearestBoundary.length > 0);
    assert.ok(Number.isFinite(res.ls12RemnantFrac) && res.ls12RemnantFrac >= 0 && res.ls12RemnantFrac <= 1);
    seen.add(res.id);
  }
  assert.equal(seen.size, 14);
  record('4a. 14-outcome reachability', '14 distinct valid inputs', `${seen.size}/14 reachable, conf in [50,95]`, '14/14', 'PASS', 'All 14 OUTCOMES IDs hit');

  // 4b. A <-> B swap invariance (20 deterministic pairs incl. equal-mass ties)
  const comps = ['rocky', 'icy', 'gas', 'iron'];
  let swapMismatches = 0;
  for (let i = 0; i < 20; i++) {
    const tie = i < 4;
    const mA = tie ? 1.0 : 0.01 * Math.pow(10, (i * 7) % 5);
    const mB = tie ? 1.0 : 0.01 * Math.pow(10, (i * 11 + 2) % 5);
    const bodyA = { massEarth: mA, comp: comps[i % 4], densityGcm3: i === 0 ? 5.0 : 1.5 + (i % 6) };
    const bodyB = { massEarth: mB, comp: comps[(i + 2) % 4], densityGcm3: i === 0 ? 5.0 : 1.5 + ((i + 3) % 6) };
    const angleDeg = (i * 17) % 85;
    const vInfKms = (i * 5) % 40;
    const r1 = evalCase(makeConfig(CONSTANTS, { bodyA, bodyB, angleDeg, vInfKms }));
    const r2 = evalCase(makeConfig(CONSTANTS, { bodyA: bodyB, bodyB: bodyA, angleDeg, vInfKms }));
    if (r1.id !== r2.id || r1.confidence !== r2.confidence || Math.abs(r1.qrRatio - r2.qrRatio) > 1e-12) {
      swapMismatches++;
    }
  }
  assert.equal(swapMismatches, 0);
  record('4b. Classifier A<->B invariance', '20 pairs incl. tie cases', `mismatches=${swapMismatches}`, '0', 'PASS', 'Exact id/score/qr symmetry');

  // 4c. Boundary-margin honesty right on thresholds (must be ~50%) + rise deeper inside
  const baseSt = PHYSICS.createInitialState(makeConfig(CONSTANTS, {
    bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
    bodyB: { massEarth: 0.8, comp: 'rocky', densityGcm3: 5.51 },
    vInfKms: 0, angleDeg: 0,
  }));
  baseSt.collided = true;
  const probeCd = (overrides) => {
    const s = { ...baseSt, collisionData: { ...baseSt.collisionData, ...overrides } };
    return CLASSIFIER.classify(s, null);
  };
  const bCrit = baseSt.metrics.bCrit;
  const boundaryConfs = [
    probeCd({ qrRatioActual: 1.0 - 1e-4, bActual: 0, vImpActual: 1000, vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 1.0 + 1e-4, bActual: 0, vImpActual: 1000, vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 1.8 - 1e-4, bActual: 0, vImpActual: 1000, vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 1.8 + 1e-4, bActual: 0, vImpActual: 1000, vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 0.2, bActual: bCrit - 1e-4, vImpActual: 20000, vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 0.2, bActual: bCrit + 1e-4, vImpActual: 20000, vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 0.2, bActual: 0.8, vImpActual: 10000 * (1 - 1e-4), vEscPrimeActual: 10000 }).confidence,
    probeCd({ qrRatioActual: 0.2, bActual: 0.8, vImpActual: 10000 * (1 + 1e-4), vEscPrimeActual: 10000 }).confidence,
  ];
  const maxBConf = Math.max(...boundaryConfs);
  const deepVap = probeCd({ qrRatioActual: 12.0, bActual: 0, vImpActual: 50000, vEscPrimeActual: 10000 }).confidence;
  assert.ok(maxBConf <= 51 && deepVap >= 90 && deepVap <= 95);
  record('4c. Boundary-margin honesty', '8 threshold-edge probes ±1e-4', `max edge=${maxBConf}%, deep=${deepVap}%`, 'edge<=51%, deep>=90%', 'PASS', '50% on edge; capped at 95%');
});

// ============================================================================
// TEST 5: beginFlyby Roche flag & compareWithParticles independence
// ============================================================================
test('5. beginFlyby Roche propagation & compareWithParticles honesty', () => {
  const { CONSTANTS, PHYSICS, COLLISION, CLASSIFIER } = lab;

  // 5a. Non-Roche flyby (near_miss)
  const stFly = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'near_miss'));
  stFly.minSeparation = stFly.metrics.rSum * 2.59;
  stFly.rocheTriggered = false;
  COLLISION.beginFlyby(stFly);
  assert.equal(stFly.ruleOutcome.id, 'flyby');
  assert.equal(stFly.particleResult.isFlyby, true);
  assert.equal(stFly.particleResult.particlesSimulated, false);
  const cmpFly = CLASSIFIER.compareWithParticles(stFly.ruleOutcome, stFly.particleResult);
  assert.equal(cmpFly.independentSimId, 'flyby');
  assert.equal(cmpFly.badgeText, '● Rule vs Particles: Agreement');

  // 5b. Roche-breaching flyby (was missing rocheTriggered before Phase 4)
  const stTidal = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'near_miss'));
  stTidal.minSeparation = stTidal.metrics.rSum * 1.4;
  stTidal.rocheTriggered = true;
  COLLISION.beginFlyby(stTidal);
  assert.equal(stTidal.ruleOutcome.id, 'tidal_disruption');
  const cmpTidal = CLASSIFIER.compareWithParticles(stTidal.ruleOutcome, stTidal.particleResult);
  assert.equal(cmpTidal.independentSimId, 'not_simulated');
  assert.equal(cmpTidal.badgeText, '▲ Rule vs Particles: Not Simulated');
  record('5a. beginFlyby & compareWithParticles', 'near_miss + Roche flyby', `flyby=${cmpFly.independentSimId}, roche=${cmpTidal.independentSimId}`, 'Agreement / Not Simulated', 'PASS', 'Fixed missing rocheTriggered & flyby branch');

  // 5c. independentSimId independence from ruleOutcome.id
  const stats = { largestRemnantPct: 95, secondRemnantPct: 0, diskPct: 1.5, escapedPct: 3.5 };
  const hinted = ['cratering', 'gas_capture', 'iron_core_merger'].map((id) =>
    CLASSIFIER.compareWithParticles({ id }, stats)
  );
  const direct = CLASSIFIER.compareWithParticles({ id: 'perfect_merger' }, stats);
  assert.ok(hinted.every((c) => c.independentSimId === 'perfect_merger' && c.usesRuleCompositionHint === true));
  assert.ok(direct.independentSimId === 'perfect_merger' && direct.usesRuleCompositionHint === false);
  record('5b. independentSimId independence', '4 rule labels on fixed bins', `all independentSimId=${direct.independentSimId}`, 'invariant', 'PASS', 'usesRuleCompositionHint flagged');
});

// ============================================================================
// TEST 6: 6-preset benchmark audit & primary-anchored SPH settlement
// ============================================================================
test('6. 6-preset LS12 audit & primary-anchored hit_and_run SPH settlement', () => {
  const { CONSTANTS, PHYSICS, CLASSIFIER, PARTICLES } = lab;

  const expected = {
    earth_theia: 'moon_forming',
    asteroid_earth: 'cratering',
    mars_mars: 'hit_and_run',
    comet_moon: 'icy_plume',
    hit_and_run: 'hit_and_run',
    near_miss: 'flyby',
  };

  let maxRadMismatchPct = 0;
  for (const [key, expId] of Object.entries(expected)) {
    const p = CONSTANTS.PRESETS[key];
    const cfg = presetConfig(CONSTANTS, key);
    const st = PHYSICS.createInitialState(cfg);
    for (let i = 0; i < 4000 && !st.collided && !st.flybyTriggered; i++) PHYSICS.stepVerlet(st);
    const pred = st.flybyTriggered
      ? { willCollide: false, minSep: st.minSeparation, rocheTriggered: st.rocheTriggered }
      : null;
    const cls = CLASSIFIER.classify(st, pred);
    assert.equal(cls.id, expId, `Preset ${key}: expected ${expId}, got ${cls.id}`);

    const rADerKm = st.metrics.rA / 1e3;
    const rBDerKm = st.metrics.rB / 1e3;
    const misA = (Math.abs(p.bodyA.radiusKm - rADerKm) / rADerKm) * 100;
    const misB = (Math.abs(p.bodyB.radiusKm - rBDerKm) / rBDerKm) * 100;
    maxRadMismatchPct = Math.max(maxRadMismatchPct, misA, misB);

    PRESET_ROWS.push({
      key,
      gamma: fmt(st.metrics.gamma, 3),
      b: cls.bActual.toFixed(3),
      bCrit: cls.bCrit.toFixed(3),
      vRatioPrime: cls.vRatioPrime.toFixed(3),
      qrObl: fmt(cls.qrRatio, 3),
      mlrPct: (cls.ls12RemnantFrac * 100).toFixed(1),
      outcome: cls.id,
      margin: `${cls.confidence}% (${cls.nearestBoundary})`,
      radErr: `${Math.max(misA, misB).toFixed(2)}%`,
    });
  }
  record('6a. 6-preset LS12 classification', 'All 6 presets at contact/flyby', `6/6 match, max preset radiusKm err=${maxRadMismatchPct.toFixed(2)}%`, '6/6 match', 'PASS', 'See preset table below');

  // 6b. Primary-anchored SPH settlement on hit_and_run, mars_mars, comet_moon (N=400 CPU)
  PARTICLES.workerFailed = true;
  const runSph = (key, swap = false) => {
    const base = presetConfig(CONSTANTS, key, { particleCount: 400 });
    const cfg = swap ? { ...base, bodyA: base.bodyB, bodyB: base.bodyA } : base;
    const st = PHYSICS.createInitialState(cfg);
    for (let i = 0; i < 4000 && !st.collided; i++) PHYSICS.stepVerlet(st);
    assert.equal(st.collided, true);
    PARTICLES.spawnFromContact(st, 400);
    const totalSim = PARTICLES.sphPhaseDuration;
    for (let i = 0; i < 60; i++) PARTICLES.step(st, totalSim / 60);
    const s = PARTICLES.classifySettlement(st);
    const sum = s.largestRemnantPct + s.secondRemnantPct + s.diskPct + s.escapedPct;
    assert.ok(Math.abs(sum + s.lostPct - 100) < 1e-12, `${key} bin closure sum+lost=${sum + s.lostPct}`);
    assert.ok(Math.abs(sum - 100) < 1e-4, `${key} mass bins sum=${sum}`);
    return { st, s };
  };

  const hr = runSph('hit_and_run', false);
  const hrCmp = CLASSIFIER.compareWithParticles(CLASSIFIER.classify(hr.st, null), hr.s);
  assert.ok(hr.s.largestRemnantPct > 40 && hr.s.secondRemnantPct > 15, `hit_and_run rem=${hr.s.largestRemnantPct}, sec=${hr.s.secondRemnantPct}`);
  assert.equal(hrCmp.independentSimId, 'hit_and_run');
  record(
    '6b. hit_and_run SPH recoil fix',
    'N=400 CPU, 60 steps (~9.5 t_dyn)',
    `rem=${hr.s.largestRemnantPct.toFixed(1)}%, sec=${hr.s.secondRemnantPct.toFixed(1)}%, disk=${hr.s.diskPct.toFixed(1)}%, esc=${hr.s.escapedPct.toFixed(1)}%`,
    'rem>40%, sec>15%',
    'PASS',
    `cmp=${hrCmp.independentSimId} (was rem=0%)`
  );

  // Also test swapped mass (mB > mA) and NaN particle resilience
  const hrSwap = runSph('hit_and_run', true);
  assert.ok(hrSwap.s.largestRemnantPct > 40 && hrSwap.s.secondRemnantPct > 15);
  PARTICLES.pos[0] = NaN;
  const sNan = PARTICLES.classifySettlement(hrSwap.st);
  assert.ok(sNan.lostPct > 0 && Number.isFinite(sNan.largestRemnantPct) && Number.isFinite(sNan.escapedPct));

  const cm = runSph('comet_moon', false);
  const mm = runSph('mars_mars', false);
  record(
    '6c. Settlement swap, NaN & presets',
    'hr_swap + NaN + comet_moon + mars_mars',
    `hrSwap=${hrSwap.s.largestRemnantPct.toFixed(1)}/${hrSwap.s.secondRemnantPct.toFixed(1)}%, cm=${cm.s.largestRemnantPct.toFixed(1)}%, mm=${mm.s.largestRemnantPct.toFixed(1)}/${mm.s.secondRemnantPct.toFixed(1)}%`,
    'finite, lostPct>0 on NaN',
    'PASS',
    'primaryBit works for mB>mA'
  );
});

// ============================================================================
// TEST 7: 1D parameter-sweep monotonicity & validity
// ============================================================================
test('7. 1D parameter-sweep monotonicity (vInf & angleDeg)', () => {
  const { CONSTANTS, PHYSICS, CLASSIFIER } = lab;
  const validIds = new Set(Object.keys(CLASSIFIER.OUTCOMES));

  // 7a. vInf sweep 0..60 km/s
  let prevQr = -1, prevRem = 1.1;
  let vCount = 0;
  for (let v = 0; v <= 60; v += 1) {
    const cfg = makeConfig(CONSTANTS, {
      bodyA: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      bodyB: { massEarth: 1, comp: 'rocky', densityGcm3: 5.51 },
      vInfKms: v, angleDeg: 0,
    });
    const st = PHYSICS.createInitialState(cfg);
    st.collided = true;
    const m = st.metrics;
    const cls = CLASSIFIER.classify(st, null);
    assert.ok(m.qrRatio > prevQr);
    assert.ok(m.predictedRemnantFrac <= prevRem + 1e-15);
    assert.ok(validIds.has(cls.id) && cls.confidence >= 50 && cls.confidence <= 95);
    prevQr = m.qrRatio;
    prevRem = m.predictedRemnantFrac;
    vCount++;
  }

  // 7b. angleDeg sweep 0..88 deg
  let prevAlpha = 1.1, prevQrA = Infinity, prevRemA = -1;
  let aCount = 0;
  for (let a = 0; a <= 88; a += 2) {
    const cfg = presetConfig(CONSTANTS, 'earth_theia', { vInfKms: 12, angleDeg: a });
    const st = PHYSICS.createInitialState(cfg);
    st.collided = true;
    const m = st.metrics;
    const cls = CLASSIFIER.classify(st, null);
    assert.ok(m.alphaInteract <= prevAlpha + 1e-15);
    assert.ok(m.qrRatio <= prevQrA + 1e-15);
    assert.ok(m.predictedRemnantFrac >= prevRemA - 1e-15);
    assert.ok(validIds.has(cls.id) && cls.confidence >= 50 && cls.confidence <= 95);
    prevAlpha = m.alphaInteract;
    prevQrA = m.qrRatio;
    prevRemA = m.predictedRemnantFrac;
    aCount++;
  }
  record('7a. 1D vInf & angleDeg sweeps', `${vCount} vInf + ${aCount} angle pts`, '100% monotone, all valid', '0 violations', 'PASS', 'Monotone qrRatio & M_lr/M_tot');
});

after(() => {
  console.log('\n=== PHASE 4 PRESET AUDIT TABLE ===');
  console.log('| Preset | gamma | b | b_crit | v_imp/v\'_esc | Q_R/Q*\'_RD | LS12 M_lr% | Outcome | Rule Margin (Nearest Boundary) | Preset radiusKm Err |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of PRESET_ROWS) {
    console.log(`| ${r.key} | ${r.gamma} | ${r.b} | ${r.bCrit} | ${r.vRatioPrime} | ${r.qrObl} | ${r.mlrPct}% | ${r.outcome} | ${r.margin} | ${r.radErr} |`);
  }
  console.log('\n=== PHASE 4 SCALING & CLASSIFIER RESULTS ===');
  console.log('| Test | Scope | Measured | Acceptance Threshold | Status | Notes |');
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const r of RESULTS) {
    console.log(`| ${r.name} | ${r.scope} | ${r.measured} | ${r.threshold} | ${r.status} | ${r.notes} |`);
  }
});
