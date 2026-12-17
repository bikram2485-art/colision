/**
 * Phase 2 Verification & Validation Suite: Orbital Mechanics & N-Body Integrator
 *
 * Covers CollisionLab (/index.html) orbital dynamics and numerical integration:
 *   1. Kepler's 1st/2nd/3rd laws, vis-viva, Kepler's equation position vs time,
 *      Laplace-Runge-Lenz eccentricity vector & eccentricity sweep (e = 0..0.95),
 *      plus 2nd-order position convergence order.
 *   2. Parabolic radial free-fall time-of-flight, hyperbolic Rutherford/gravitational
 *      scattering deflection & periapsis accuracy, and gravitational focusing boundary.
 *   3. Exact contact-time bisection (zero overlap), grazing angles, wide parabolic
 *      1-10 AU normalization, forced large-step anti-tunneling, and shallow Roche CCD.
 *   4. Symmetric adaptive Velocity Verlet (Hut, Makino & McMillan 1995) vs asymmetric
 *      adaptive Verlet (1,000 orbits at e=0.5, 100 orbits at e=0.9) and time-reversibility.
 *   5. Third-body timestep stability, Lagrange point L4 stability (Sun-Jupiter),
 *      hierarchical Earth-Moon-Sun check, built-in thirdBody IC audit, 2D/3D planar
 *      equivalence, predictTrajectory truncation flag, and snapshot persistence.
 *   6. Analytical metrics & Roche-limit formula verification (including manualRadius
 *      density mismatch audit and flybyFactor geometry).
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
    'globalThis.__LAB__ = { SECURITY, CONSTANTS, UNITS, PHYSICS, VALIDATION, CLASSIFIER };'
  );
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createMockElement(id.includes('Canvas') ? 'canvas' : 'div'));
    return elements.get(id);
  };
  const sandbox = {
    console, Math, Number, String, Boolean, Array, Object, Set, Map, JSON,
    Float32Array, Int32Array, Uint8Array, ArrayBuffer,
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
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
      innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2, scrollY: 0,
      addEventListener: () => {}, matchMedia: () => ({ matches: false }),
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(scriptBody, sandbox, { filename: 'index.html' });
  return sandbox.__LAB__;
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

function solveKeplerElliptic(M, e) {
  let E = M;
  for (let i = 0; i < 40; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const dE = f / fp;
    E -= dE;
    if (Math.abs(dE) < 1e-15) break;
  }
  return E;
}

function makeEllipseFromApoapsis(CONSTANTS, PHYSICS, a, e) {
  const mA = CONSTANTS.M_EARTH;
  const mB = 0.1 * CONSTANTS.M_EARTH;
  const mu = CONSTANTS.G * (mA + mB);
  const rApo = a * (1 + e);
  const vApo = Math.sqrt((mu * (1 - e)) / rApo);
  const T = 2 * Math.PI * Math.sqrt((a ** 3) / mu);
  const cfg = presetConfig(CONSTANTS, 'earth_theia', {
    bodyA: { massEarth: 1.0, spinRevDay: 0 },
    bodyB: { massEarth: 0.1, spinRevDay: 0 },
    separationKm: rApo / 1000,
    is2D: true,
    thirdBody: 'none',
  });
  const state = PHYSICS.createInitialState(cfg, { x: 0, y: vApo, z: 0 });
  return { state, mu, T, rApo, vApo, p: a * (1 - e * e) };
}

const lab = loadRuntime();

// ============================================================================
// TEST 1: Kepler's laws, vis-viva, Kepler's equation, LRL & position order
// ============================================================================
test('1. Kepler laws (1st/2nd/3rd), vis-viva, Kepler equation, LRL & e=0..0.95 sweep', () => {
  const { CONSTANTS, PHYSICS } = lab;
  const a = 5e8;

  // 1a. Eccentricity sweep (10 orbits each, symmetric adaptive Verlet)
  // For e = 0.95, r_p = 2.5e7 m >> R_A + R_B (~9.55e6 m), so no contact.
  const eccs = [0, 0.3, 0.6, 0.85, 0.95];
  for (const e of eccs) {
    const { state, mu, T, p } = makeEllipseFromApoapsis(CONSTANTS, PHYSICS, a, e);
    const el0 = PHYSICS.computeOrbitalElements(state);
    assert.equal(el0.regime, 'elliptical');
    assert.ok(Math.abs(el0.eccentricity - e) < 1e-13);
    assert.ok(Math.abs(el0.semiMajorAxis - a) / a < 1e-13);
    // Vis-viva identity at t=0
    const vvErr0 = Math.abs(el0.v * el0.v - mu * (2 / el0.r - 1 / a)) / (mu / a);
    assert.ok(vvErr0 < 1e-14);

    let maxConicErr = 0;
    let maxHErr = 0;
    let maxEccErr = 0;
    let maxApsidalDeg = 0;
    const h0 = el0.h;
    const e0Vec = el0.eccentricityVec; // points toward -x (since apoapsis is at +x)
    const tEnd = 10 * T;
    let steps = 0;
    while (state.time < tEnd && steps < 100000) {
      PHYSICS.stepVerletSymmetric(state);
      steps++;
      const el = PHYSICS.computeOrbitalElements(state);
      const rPred = p / (1 + e * Math.cos(el.trueAnomalyRad));
      const cErr = Math.abs(el.r - rPred) / a;
      if (cErr > maxConicErr) maxConicErr = cErr;
      const hErr = Math.abs(el.h - h0) / h0;
      if (hErr > maxHErr) maxHErr = hErr;
      const eErr = Math.abs(el.eccentricity - e);
      if (eErr > maxEccErr) maxEccErr = eErr;
      if (e > 0) {
        const dot = (el.eccentricityVec.x * e0Vec.x + el.eccentricityVec.y * e0Vec.y) / (el.eccentricity * el0.eccentricity);
        const deg = Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI);
        if (deg > maxApsidalDeg) maxApsidalDeg = deg;
      }
    }
    assert.equal(state.collided, false);
    const conicTol = e >= 0.9 ? 2e-2 : 5e-3;
    assert.ok(maxConicErr < conicTol, `e=${e} conicErr=${maxConicErr}`);
    assert.ok(maxHErr < 1e-12, `e=${e} hErr=${maxHErr}`);
    record(
      `1a. Kepler sweep e=${e} (10 orb)`,
      `sym adaptive (${steps} steps)`,
      `conic=${fmt(maxConicErr)}, dH=${fmt(maxHErr)}, de=${fmt(maxEccErr)}, dArg=${fmt(maxApsidalDeg)}°`,
      `conic<${conicTol}, dH<1e-12`,
      'PASS',
      'Kepler 1st/2nd + LRL'
    );
  }

  // 1b. Kepler's 3rd law across 4 semi-major axes (T^2 / a^3 = 4*pi^2 / mu)
  const axes = [2e8, 5e8, 2e9, 1e10];
  let worstK3 = 0;
  for (const ax of axes) {
    const { state, mu, T } = makeEllipseFromApoapsis(CONSTANTS, PHYSICS, ax, 0.4);
    const kExact = (4 * Math.PI * Math.PI) / mu;
    let prevDot = 0;
    let prevT = 0;
    let tMeas = NaN;
    for (let i = 0; i < 50000 && !Number.isFinite(tMeas); i++) {
      PHYSICS.stepVerletSymmetric(state);
      const rVec = PHYSICS.sub(state.bodyB.pos, state.bodyA.pos);
      const vVec = PHYSICS.sub(state.bodyB.vel, state.bodyA.vel);
      const curDot = PHYSICS.dot(rVec, vVec);
      if (state.time > 0.5 * T && prevDot > 0 && curDot <= 0) {
        const frac = prevDot / (prevDot - curDot);
        tMeas = prevT + frac * (state.time - prevT);
      }
      prevDot = curDot;
      prevT = state.time;
    }
    assert.ok(Number.isFinite(tMeas));
    const kMeas = (tMeas * tMeas) / (ax ** 3);
    const relErr = Math.abs(kMeas - kExact) / kExact;
    if (relErr > worstK3) worstK3 = relErr;
    assert.ok(relErr < 1e-3, `a=${ax} K3 relErr=${relErr}`);
  }
  record('1b. Kepler 3rd law (T^2/a^3)', 'a = 2e8..1e10 m, e=0.4', `worst rel=${fmt(worstK3)}`, '< 1e-3', 'PASS', 'Apoapsis return crossing');

  // 1c. Kepler's equation position accuracy & 2nd-order spatial convergence (e=0.5)
  const eK = 0.5;
  const spos = [200, 400, 800];
  const errsAtT = [];
  for (const spo of spos) {
    const { state, T } = makeEllipseFromApoapsis(CONSTANTS, PHYSICS, a, eK);
    const dt = T / spo;
    let maxPosErr = 0;
    for (let k = 1; k <= spo; k++) {
      PHYSICS.stepVerlet(state, dt);
      if (k === spo / 4 || k === spo / 2 || k === (3 * spo) / 4 || k === spo) {
        // Started at apoapsis: mean anomaly M = pi + 2*pi*t/T, periapsis along -x
        const M = Math.PI + (2 * Math.PI * state.time) / T;
        const E = solveKeplerElliptic(M, eK);
        // Since periapsis is at (-a(1-e), 0) and motion is CCW: x = -a(cos E - e), y = -a*sqrt(1-e^2)*sin E
        const xEx = -a * (Math.cos(E) - eK);
        const yEx = -a * Math.sqrt(1 - eK * eK) * Math.sin(E);
        const rVec = PHYSICS.sub(state.bodyB.pos, state.bodyA.pos);
        const err = Math.hypot(rVec.x - xEx, rVec.y - yEx) / a;
        if (err > maxPosErr) maxPosErr = err;
      }
    }
    errsAtT.push(maxPosErr);
  }
  const px1 = Math.log2(errsAtT[0] / errsAtT[1]);
  const px2 = Math.log2(errsAtT[1] / errsAtT[2]);
  assert.ok(px1 >= 1.90 && px1 <= 2.10, `px1=${px1}`);
  assert.ok(px2 >= 1.90 && px2 <= 2.10, `px2=${px2}`);
  record(
    '1c. Kepler eq. position & order',
    'e=0.5, T/200..T/800 at 0.25..1T',
    `err=${fmt(errsAtT[2])} (p1=${fmt(px1, 4)}, p2=${fmt(px2, 4)})`,
    'p in [1.90, 2.10]',
    'PASS',
    'Global 2nd-order position error'
  );
});

// ============================================================================
// TEST 2: Parabolic free-fall, hyperbolic scattering & gravitational focusing
// ============================================================================
test('2. Parabolic free-fall time, hyperbolic scattering & gravitational focusing', () => {
  const { CONSTANTS, PHYSICS } = lab;

  // 2a. Exact parabolic radial free-fall time from r0 to rSum
  const cFF = presetConfig(CONSTANTS, 'earth_theia', {
    bodyA: { spinRevDay: 0 }, bodyB: { spinRevDay: 0 },
    vInfKms: 0, angleDeg: 0, is2D: true, thirdBody: 'none',
  });
  const stFF = PHYSICS.createInitialState(cFF);
  const elFF = PHYSICS.computeOrbitalElements(stFF);
  assert.equal(elFF.regime, 'parabolic');
  const mu = CONSTANTS.G * stFF.metrics.mTot;
  const tExact = (Math.SQRT2 / (3 * Math.sqrt(mu))) * (stFF.sep0 ** 1.5 - stFF.metrics.rSum ** 1.5);
  for (let i = 0; i < 4000 && !stFF.collided; i++) PHYSICS.stepVerlet(stFF);
  assert.equal(stFF.collided, true);
  const tErr = Math.abs(stFF.collisionData.timeOfImpact - tExact) / tExact;
  assert.ok(tErr < 1e-3, `Free-fall time relErr=${tErr}`);
  record(
    '2a. Parabolic free-fall TOF',
    'earth_theia, v_inf=0, b=0',
    `t=${fmt(stFF.collisionData.timeOfImpact, 5)} s vs ${fmt(tExact, 5)} s (rel=${fmt(tErr)})`,
    '< 1e-3',
    'PASS',
    'sqrt(2)/(3 sqrt(mu))(r0^1.5 - rs^1.5)'
  );

  // 2b. Hyperbolic scattering deflection & interpolated periapsis r_p
  const flyCases = [
    ['near_miss', presetConfig(CONSTANTS, 'near_miss', { is2D: true })],
    ['strong_defl', presetConfig(CONSTANTS, 'earth_theia', { vInfKms: 5, angleDeg: 90, flybyFactor: 1.8, separationKm: 1.5e6, is2D: true })],
  ];
  for (const [label, cfg] of flyCases) {
    const st = PHYSICS.createInitialState(cfg);
    const el0 = PHYSICS.computeOrbitalElements(st);
    assert.equal(el0.regime, 'hyperbolic');
    const vIn = PHYSICS.sub(st.bodyB.vel, st.bodyA.vel);
    const nu0 = el0.trueAnomalyRad; // incoming true anomaly (in (pi, 2pi))
    for (let i = 0; i < 8000 && !st.flybyTriggered; i++) PHYSICS.stepVerlet(st);
    assert.equal(st.flybyTriggered, true);
    const rpErr = Math.abs(st.minSeparation - el0.periapsis) / el0.periapsis;
    // Compare finite-distance velocity-angle turn against exact Keplerian turn between nu0 and nu1
    const el1 = PHYSICS.computeOrbitalElements(st);
    const chiInfDeg = el0.deflectionRad * (180 / Math.PI);
    const chiOutErrDeg = Math.abs(el1.deflectionRad - el0.deflectionRad) * (180 / Math.PI);
    const vOut = PHYSICS.sub(st.bodyB.vel, st.bodyA.vel);
    const turnMeas = Math.acos(Math.max(-1, Math.min(1, PHYSICS.dot(vIn, vOut) / (PHYSICS.len(vIn) * PHYSICS.len(vOut)))));
    // Exact velocity direction gamma(nu) relative to eccentricity vector: tan(nu) shifted by atan2(cos nu + e, -sin nu)
    const dir = (nu, e) => {
      const vx = -Math.sin(nu), vy = e + Math.cos(nu);
      const n = Math.hypot(vx, vy);
      return [vx / n, vy / n];
    };
    const d0 = dir(nu0, el0.eccentricity);
    const d1 = dir(el1.trueAnomalyRad, el0.eccentricity);
    const turnExact = Math.acos(Math.max(-1, Math.min(1, d0[0] * d1[0] + d0[1] * d1[1])));
    const turnErrDeg = Math.abs(turnMeas - turnExact) * (180 / Math.PI);
    assert.ok(rpErr < 1e-4, `${label} rpErr=${rpErr}`);
    assert.ok(turnErrDeg < 0.05, `${label} turnErrDeg=${turnErrDeg}`);
    assert.ok(chiOutErrDeg < 0.02, `${label} chiOutErrDeg=${chiOutErrDeg}`);
    record(
      `2b. Hyperbolic flyby (${label})`,
      `e=${fmt(el0.eccentricity, 4)}, chi_inf=${fmt(chiInfDeg, 4)}°`,
      `rpErr=${fmt(rpErr)}, dTurn=${fmt(turnErrDeg)}°, dChi=${fmt(chiOutErrDeg)}°`,
      'rp<1e-4, dTurn<0.05°',
      'PASS',
      'Hermite periapsis CCD'
    );
  }

  // 2c. Gravitational focusing identity & critical boundary b_crit,inf
  let worstFocus = 0;
  for (const vInfKms of [1, 4, 10, 25, 60]) {
    const c = presetConfig(CONSTANTS, 'earth_theia', { vInfKms, angleDeg: 90, flybyFactor: 1.5, separationKm: 300000, is2D: true });
    const st = PHYSICS.createInitialState(c);
    const el = PHYSICS.computeOrbitalElements(st);
    const lhs = el.impactParamInf ** 2;
    const rhs = (el.periapsis ** 2) * (1 + (2 * el.mu) / (el.periapsis * el.vInf * el.vInf));
    const err = Math.abs(lhs - rhs) / rhs;
    if (err > worstFocus) worstFocus = err;
    assert.ok(err < 1e-12, `vInf=${vInfKms} focusErr=${err}`);
  }
  // Boundary test: 0.99 * b_crit collides, 1.01 * b_crit misses (flyby)
  const cBase = presetConfig(CONSTANTS, 'earth_theia', { vInfKms: 4, separationKm: 500000, is2D: true });
  const mBase = PHYSICS.computeAnalyticalMetrics(cBase);
  const sep0 = 5e8;
  const v0 = Math.sqrt(mBase.vInf ** 2 + (2 * CONSTANTS.G * mBase.mTot) / sep0);
  const bCritInf = mBase.rSum * Math.sqrt(1 + (mBase.vEsc / mBase.vInf) ** 2);
  const runB = (factor) => {
    const h = factor * bCritInf * mBase.vInf;
    const vTan = h / sep0;
    const vRad = -Math.sqrt(v0 * v0 - vTan * vTan);
    const st = PHYSICS.createInitialState(cBase, { x: vRad, y: vTan, z: 0 });
    for (let i = 0; i < 4000 && !st.collided && !st.flybyTriggered; i++) PHYSICS.stepVerlet(st);
    return st.collided;
  };
  assert.equal(runB(0.99), true, '0.99 * b_crit must collide');
  assert.equal(runB(1.01), false, '1.01 * b_crit must fly by');
  record(
    '2c. Gravitational focusing',
    'v_inf=1..60 km/s + 0.99/1.01 b_crit',
    `worst idErr=${fmt(worstFocus)}, 0.99=HIT, 1.01=MISS`,
    'err < 1e-12, exact split',
    'PASS',
    `b_crit=${fmt(bCritInf / 1e3, 4)} km`
  );
});

// ============================================================================
// TEST 3: Exact contact detection, zero-overlap bisection, 1-10 AU & CCD
// ============================================================================
test('3. Contact-time bisection, grazing accuracy, 1-10 AU parabolic & anti-tunneling', () => {
  const { CONSTANTS, PHYSICS } = lab;

  const cases = [
    ['earth_theia', 'earth_theia', {}],
    ['asteroid_earth', 'asteroid_earth', {}],
    ['mars_mars', 'mars_mars', {}],
    ['comet_moon', 'comet_moon', {}],
    ['hit_and_run', 'hit_and_run', {}],
    ['grazing_85', 'earth_theia', { angleDeg: 85 }],
    ['grazing_89', 'earth_theia', { angleDeg: 89 }],
    ['grazing_89.8', 'earth_theia', { angleDeg: 89.8 }],
    ['fast_small', 'earth_theia', { bodyA: { massEarth: 0.0001 }, bodyB: { massEarth: 0.0001 }, separationKm: 50000, vInfKms: 80, angleDeg: 0 }],
    ['fast_small_89.899', 'earth_theia', { bodyA: { massEarth: 0.0001 }, bodyB: { massEarth: 0.0001 }, separationKm: 50000, vInfKms: 80, angleDeg: 89.899 }],
    ['parabolic_1AU', 'earth_theia', { bodyA: { spinRevDay: 0 }, bodyB: { spinRevDay: 0 }, separationKm: CONSTANTS.AU / 1000, vInfKms: 0, angleDeg: 45 }],
    ['parabolic_10AU', 'earth_theia', { bodyA: { spinRevDay: 0 }, bodyB: { spinRevDay: 0 }, separationKm: CONSTANTS.AU / 100, vInfKms: 0, angleDeg: 45 }],
    ['far_10AU', 'earth_theia', { separationKm: CONSTANTS.AU / 100, vInfKms: 4, angleDeg: 45 }],
  ];

  let worstOv = 0;
  let worstDv = 0;
  let worstDb = 0;
  let worstDThMod = 0;
  let worstDThModName = '';
  let worstDThGraze = 0;
  let worstDThGrazeName = '';
  let maxPar10AU = 0;
  let maxPar1AU = 0;

  for (const [name, base, ov] of cases) {
    const c = presetConfig(CONSTANTS, base, ov);
    const st = PHYSICS.createInitialState(c);
    let maxE = 0;
    for (let i = 0; i < 10000 && !st.collided && !st.flybyTriggered; i++) {
      PHYSICS.stepVerlet(st);
      if (st.energyErrorPct > maxE) maxE = st.energyErrorPct;
    }
    assert.equal(st.collided, true, `${name} must collide without tunneling`);
    const rSum = st.metrics.rSum;
    const rEnd = PHYSICS.len(PHYSICS.sub(st.bodyB.pos, st.bodyA.pos));
    const ovRel = Math.abs(rSum - rEnd) / rSum;
    const dvRel = Math.abs(st.collisionData.vImpActual - st.metrics.vImp) / st.metrics.vImp;
    const db = Math.abs(st.collisionData.bActual - Math.sin((c.angleDeg * Math.PI) / 180));
    const dTh = Math.abs(st.collisionData.thetaActualDeg - c.angleDeg);
    assert.ok(rEnd <= rSum, `${name} rEnd=${rEnd} must be <= rSum=${rSum}`);
    assert.ok(ovRel < 1e-9, `${name} overlap rel=${ovRel}`);
    assert.ok(dvRel < 5e-4, `${name} dvRel=${dvRel}`);
    // Near 90 deg, |d(theta)| = tan(theta) * |dv/v| (tan 89.8 = 286.5), so assert b = sin(theta) uniformly
    assert.ok(db < 5e-4, `${name} db=${db}`);
    if (c.angleDeg <= 70) {
      assert.ok(dTh < 0.02, `${name} dTheta=${dTh}`);
      if (dTh > worstDThMod) { worstDThMod = dTh; worstDThModName = name; }
    } else {
      assert.ok(dTh < 0.25, `${name} grazing dTheta=${dTh}`);
      if (dTh > worstDThGraze) { worstDThGraze = dTh; worstDThGrazeName = name; }
    }
    if (ovRel > worstOv) worstOv = ovRel;
    if (dvRel > worstDv) worstDv = dvRel;
    if (db > worstDb) worstDb = db;
    if (name === 'parabolic_1AU') maxPar1AU = maxE;
    if (name === 'parabolic_10AU') maxPar10AU = maxE;
  }
  assert.ok(maxPar1AU < 0.05, `parabolic_1AU energyErrorPct=${maxPar1AU}%`);
  assert.ok(maxPar10AU < 0.05, `parabolic_10AU energyErrorPct=${maxPar10AU}%`);

  record('3a. Contact overlap (13 cases)', '5 presets + grazing + 1-10 AU', `worst |r-rSum|/rSum=${fmt(worstOv)}`, '< 1e-9', 'PASS', 'Was 4.10e-3 (0.41%)');
  record('3b. Contact vImp, b & angle', '13 cases (<=70° / grazing)', `dv=${fmt(worstDv)}, db=${fmt(worstDb)}, dTh=${fmt(worstDThMod)}° (${worstDThModName}) / ${fmt(worstDThGraze)}° (${worstDThGrazeName})`, 'dv,db<5e-4; dTh<0.02°/0.25°', 'PASS', 'Was 0.185° on hit_and_run');
  record('3c. Wide parabolic 1 AU / 10 AU', 'earth_theia, spin=0, v_inf=0', `1AU=${fmt(maxPar1AU)}%, 10AU=${fmt(maxPar10AU)}%`, '< 0.05%', 'PASS', 'Was 78.8% / 787.4%');

  // 3d. Forced huge-step anti-tunneling (previously MISSED with dt=50s!)
  const stT = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', {
    bodyA: { massEarth: 0.0001 }, bodyB: { massEarth: 0.0001 },
    separationKm: 5000, vInfKms: 80, angleDeg: 0, is2D: true,
  }));
  for (let i = 0; i < 5 && !stT.collided; i++) PHYSICS.stepVerlet(stT, 50);
  assert.equal(stT.collided, true, 'Forced dt=50s must be caught by Hermite CCD');
  const rEndT = PHYSICS.len(PHYSICS.sub(stT.bodyB.pos, stT.bodyA.pos));
  const ovT = Math.abs(stT.metrics.rSum - rEndT) / stT.metrics.rSum;
  assert.ok(ovT < 1e-9, `Tunneling bisection ovT=${ovT}`);
  record('3d. Anti-tunneling (dt=50 s)', '4,000 km jump vs rSum=612 km', `HIT, ov=${fmt(ovT)}`, 'HIT, ov < 1e-9', 'PASS', 'Previously missed (col=false)');

  // 3e. Shallow Roche breach between discrete step endpoints (coarse dt)
  // Place icy secondary skimming at r_p = 0.99 * dRoche, starting and ending > dRoche
  const cR = presetConfig(CONSTANTS, 'near_miss', { is2D: true });
  const stR0 = PHYSICS.createInitialState(cR);
  const dRoche = stR0.metrics.dRoche;
  const rStart = dRoche * 1.15;
  const muR = CONSTANTS.G * stR0.metrics.mTot;
  const rpTarget = dRoche * 0.985;
  const vInfR = 25000;
  const v0R = Math.sqrt(vInfR * vInfR + (2 * muR) / rStart);
  const vpR = Math.sqrt(vInfR * vInfR + (2 * muR) / rpTarget);
  const vTanR = (rpTarget * vpR) / rStart;
  const vRadR = -Math.sqrt(v0R * v0R - vTanR * vTanR);
  const stR = PHYSICS.createInitialState({ ...cR, separationKm: rStart / 1000 }, { x: vRadR, y: vTanR, z: 0 });
  // Single coarse step crossing straight past periapsis
  const dtCoarse = (2 * Math.sqrt(rStart * rStart - rpTarget * rpTarget)) / v0R;
  PHYSICS.stepVerlet(stR, dtCoarse);
  const rEndR = PHYSICS.len(PHYSICS.sub(stR.bodyB.pos, stR.bodyA.pos));
  assert.ok(rEndR > dRoche, 'Endpoint must stay outside dRoche to test interior CCD');
  assert.equal(stR.rocheTriggered, true, 'Interior Hermite CCD must detect shallow Roche breach');
  record('3e. Interior Roche breach CCD', `rp=${fmt(rpTarget / dRoche, 4)} dRoche, coarse step`, `triggered=${stR.rocheTriggered}, rEnd=${fmt(rEndR / dRoche, 4)} dRoche`, 'triggered=true', 'PASS', 'Caught between endpoints');
});

// ============================================================================
// TEST 4: Symmetric adaptive Verlet & exact time-reversibility
// ============================================================================
test('4. Symmetric adaptive Verlet (1,000 orbits) & time-reversibility', () => {
  const { CONSTANTS, PHYSICS } = lab;
  const a = 5e8;

  const runAdaptive = (e, nOrbits, symmetric) => {
    const { state, T } = makeEllipseFromApoapsis(CONSTANTS, PHYSICS, a, e);
    const e0 = state.energy0;
    const absE0 = Math.abs(e0);
    const tEnd = nOrbits * T;
    let steps = 0, maxRel = 0, first10 = 0, last10 = 0;
    while (state.time < tEnd && steps < 1_500_000) {
      if (symmetric) PHYSICS.stepVerletSymmetric(state);
      else PHYSICS.stepVerlet(state);
      steps++;
      const rel = Math.abs(state.energyNow - e0) / absE0;
      if (rel > maxRel) maxRel = rel;
      if (state.time <= 0.1 * tEnd && rel > first10) first10 = rel;
      if (state.time >= 0.9 * tEnd && rel > last10) last10 = rel;
    }
    const endDriftPerOrb = Math.abs(state.energyNow - e0) / (absE0 * nOrbits);
    return { steps, maxRel, ratio: last10 / Math.max(first10, 1e-16), endDriftPerOrb };
  };

  const sym05 = runAdaptive(0.5, 1000, true);
  assert.ok(sym05.maxRel < 2e-4, `sym05 maxRel=${sym05.maxRel}`);
  assert.ok(sym05.ratio < 1.05, `sym05 ratio=${sym05.ratio}`);
  assert.ok(sym05.endDriftPerOrb < 1e-8, `sym05 drift=${sym05.endDriftPerOrb}`);
  record(
    '4a. Symmetric adaptive e=0.5',
    `1,000 orbits (${sym05.steps} steps)`,
    `max=${fmt(sym05.maxRel)}, ratio=${fmt(sym05.ratio, 4)}, ${fmt(sym05.endDriftPerOrb)}/orb`,
    'max<2e-4, ratio<1.05',
    'PASS',
    'Vs asym 9.40e-4, 8.59e-7/orb'
  );

  const sym09 = runAdaptive(0.9, 100, true);
  const asym09 = runAdaptive(0.9, 100, false);
  assert.ok(sym09.ratio < 1.05 && sym09.endDriftPerOrb < asym09.endDriftPerOrb);
  record(
    '4b. High-eccentricity e=0.9',
    '100 orbits: sym vs asym',
    `sym=${fmt(sym09.maxRel)} (ratio=${fmt(sym09.ratio, 4)}), asym=${fmt(asym09.maxRel)} (${fmt(asym09.endDriftPerOrb)}/orb)`,
    'sym ratio < 1.05',
    'PASS',
    `Sym ${fmt(asym09.endDriftPerOrb / Math.max(sym09.endDriftPerOrb, 1e-16), 3)}x less drift`
  );

  // Time-reversibility helper (negate velocities and re-integrate N steps)
  const testVelReversal = (mode, nSteps) => {
    const { state, T } = makeEllipseFromApoapsis(CONSTANTS, PHYSICS, a, 0.6);
    const r0 = PHYSICS.sub(state.bodyB.pos, state.bodyA.pos);
    const v0 = PHYSICS.sub(state.bodyB.vel, state.bodyA.vel);
    const dtFixed = T / 400;
    for (let i = 0; i < nSteps; i++) {
      if (mode === 'fixed') PHYSICS.stepVerlet(state, dtFixed);
      else if (mode === 'sym') PHYSICS.stepVerletSymmetric(state, 10);
      else PHYSICS.stepVerlet(state);
    }
    state.bodyA.vel.x *= -1; state.bodyA.vel.y *= -1;
    state.bodyB.vel.x *= -1; state.bodyB.vel.y *= -1;
    for (let i = 0; i < nSteps; i++) {
      if (mode === 'fixed') PHYSICS.stepVerlet(state, dtFixed);
      else if (mode === 'sym') PHYSICS.stepVerletSymmetric(state, 10);
      else PHYSICS.stepVerlet(state);
    }
    const r1 = PHYSICS.sub(state.bodyB.pos, state.bodyA.pos);
    const v1 = PHYSICS.sub(state.bodyB.vel, state.bodyA.vel);
    return {
      dr: PHYSICS.len(PHYSICS.sub(r1, r0)) / a,
      dv: Math.hypot(v1.x + v0.x, v1.y + v0.y) / PHYSICS.len(v0),
    };
  };

  const revFixed = testVelReversal('fixed', 500);
  const revSym = testVelReversal('sym', 200);
  const revAsym = testVelReversal('asym', 200);
  assert.ok(revFixed.dr < 1e-11 && revFixed.dv < 1e-11);
  assert.ok(revSym.dr < 1e-10 && revSym.dv < 1e-10, `revSym dr=${revSym.dr} dv=${revSym.dv}`);
  assert.ok(revAsym.dr > 1e-4, 'Asymmetric adaptive step is expected to break time-reversibility');

  // Also test negative dtOverride on fixed-step Verlet
  const { state: stNeg, T: tNeg } = makeEllipseFromApoapsis(CONSTANTS, PHYSICS, a, 0.6);
  const r0N = PHYSICS.sub(stNeg.bodyB.pos, stNeg.bodyA.pos);
  for (let i = 0; i < 300; i++) PHYSICS.stepVerlet(stNeg, tNeg / 400);
  for (let i = 0; i < 300; i++) PHYSICS.stepVerlet(stNeg, -tNeg / 400);
  const drNeg = PHYSICS.len(PHYSICS.sub(PHYSICS.sub(stNeg.bodyB.pos, stNeg.bodyA.pos), r0N)) / a;
  assert.ok(drNeg < 1e-11 && Math.abs(stNeg.time) < 1e-6);

  record('4c. Time-reversibility (fixed)', 'e=0.6, 500 fwd + 500 rev', `dr/a=${fmt(revFixed.dr)}, -dt dr/a=${fmt(drNeg)}`, '< 1e-11', 'PASS', 'Float64 reversible');
  record('4d. Time-reversibility (sym)', 'e=0.6, 200 fwd + 200 rev', `dr/a=${fmt(revSym.dr)}, dv/v0=${fmt(revSym.dv)}`, '< 1e-10', 'PASS', 'Adaptive & reversible');
  record('4e. Time-reversibility (asym)', 'e=0.6, 200 fwd + 200 rev', `dr/a=${fmt(revAsym.dr)}, dv/v0=${fmt(revAsym.dv)}`, 'diagnostic (non-zero)', 'DIAGNOSTIC', 'Explains secular drift');
});

// ============================================================================
// TEST 5: Third-body dynamics, L4 stability, 2D/3D parity & predictTrajectory
// ============================================================================
test('5. Third-body dt fix, L4 stability, hierarchical 3-body, 2D/3D & predictTrajectory', () => {
  const { CONSTANTS, PHYSICS } = lab;

  // 5a. tiny+sun timestep fix (previously dt0=1.39e7 s > tDyn3=2.63e6 s, teleported to 8.49 AU!)
  const cTS = presetConfig(CONSTANTS, 'earth_theia', {
    bodyA: { massEarth: 0.0001 }, bodyB: { massEarth: 0.0001 },
    separationKm: 1e7, vInfKms: 0.01, angleDeg: 90, flybyFactor: 3, thirdBody: 'sun',
  });
  const stTS = PHYSICS.createInitialState(cTS);
  const d0 = stTS.thirdBody.pos.y;
  const dSoft = Math.hypot(d0, stTS.bodyA.pos.x, stTS.thirdBody.softening);
  const tDyn3 = Math.sqrt((dSoft ** 3) / (CONSTANTS.G * (stTS.thirdBody.mass + stTS.bodyA.mass)));
  const dt0 = PHYSICS.computeAdaptiveDt(stTS);
  assert.ok(dt0 <= CONSTANTS.ETA_ADAPTIVE * tDyn3 * 1.0001, `dt0=${dt0} exceeded eta*tDyn3=${CONSTANTS.ETA_ADAPTIVE * tDyn3}`);
  let minD3 = d0;
  for (let i = 0; i < 100; i++) {
    PHYSICS.stepVerlet(stTS);
    const d3 = PHYSICS.len(PHYSICS.sub(stTS.thirdBody.pos, stTS.bodyA.pos));
    if (d3 < minD3) minD3 = d3;
  }
  assert.ok(minD3 < d0 * 0.99, `Asteroids should smoothly fall toward Sun, minD3=${minD3 / CONSTANTS.AU} AU`);
  record(
    '5a. Third-body dt cap (tiny+sun)',
    'sep=1e7 km, 0.0001 M_E, Sun',
    `dt0=${fmt(dt0, 4)} s, minD3=${fmt(minD3 / CONSTANTS.AU, 4)} AU`,
    `dt0 <= ${fmt(CONSTANTS.ETA_ADAPTIVE * tDyn3, 4)} s`,
    'PASS',
    'Was 1.39e7 s / 8.49 AU jump'
  );

  // 5b. Built-in thirdBody IC audit (preserved for origin-centered renderer)
  const stSunIC = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { thirdBody: 'sun' }));
  const dist3 = stSunIC.thirdBody.pos.y;
  const vOrb3 = Math.sqrt((CONSTANTS.G * (stSunIC.metrics.mTot + stSunIC.thirdBody.mass)) / dist3);
  const e3 = 1 - (Math.abs(stSunIC.thirdBody.vel.x) / vOrb3) ** 2;
  const p0Mag = PHYSICS.len(stSunIC.p0);
  assert.ok(Math.abs(e3 - 0.96) < 1e-12 && p0Mag > 1e33);
  record('5b. Built-in thirdBody IC audit', 'earth_theia + Sun', `e3=${fmt(e3, 3)}, |P0|=${fmt(p0Mag)} kg m/s`, 'documented (Phase 4/5)', 'DIAGNOSTIC', 'Plunging orbit; kept for camera');

  // 5c. Sun-Jupiter Lagrange point L4 stability (10 full Jupiter orbits)
  // Mass ratio ~9.54e-4 < Routh critical ~0.03852 => linearly stable equilateral triangle.
  const aSJ = CONSTANTS.AU;
  const mS = CONSTANTS.M_SUN, mJ = CONSTANTS.M_JUPITER, mTotSJ = mS + mJ;
  const omega = Math.sqrt((CONSTANTS.G * mTotSJ) / (aSJ ** 3));
  const tSJ = (2 * Math.PI) / omega;
  const cSJ = presetConfig(CONSTANTS, 'earth_theia', { separationKm: aSJ / 1000, is2D: true, thirdBody: 'none' });
  const stL4 = PHYSICS.createInitialState(cSJ, { x: 0, y: omega * aSJ, z: 0 });
  stL4.bodyA.mass = mS; stL4.bodyA.radius = CONSTANTS.R_SUN;
  stL4.bodyB.mass = mJ; stL4.bodyB.radius = CONSTANTS.R_JUPITER;
  stL4.bodyA.pos = { x: -(mJ / mTotSJ) * aSJ, y: 0, z: 0 };
  stL4.bodyB.pos = { x: (mS / mTotSJ) * aSJ, y: 0, z: 0 };
  stL4.bodyA.vel = { x: 0, y: -(mJ / mTotSJ) * omega * aSJ, z: 0 };
  stL4.bodyB.vel = { x: 0, y: (mS / mTotSJ) * omega * aSJ, z: 0 };
  const l4x = stL4.bodyA.pos.x + 0.5 * aSJ;
  const l4y = 0.5 * Math.sqrt(3) * aSJ;
  stL4.thirdBody = {
    name: 'Trojan', mass: 1e10, radius: 1e3, softening: 0,
    pos: { x: l4x, y: l4y, z: 0 },
    vel: { x: -omega * l4y, y: omega * l4x, z: 0 },
    acc: { x: 0, y: 0, z: 0 },
  };
  PHYSICS.computeAccelerations(stL4);
  stL4.energy0 = PHYSICS.computeTotalEnergy(stL4);
  stL4.energyScale0 = PHYSICS.computeEnergyScale(stL4);
  stL4.energyScaleMax = stL4.energyScale0;
  let maxL4Err = 0;
  let firstOrbL4 = 0;
  let lastOrbL4 = 0;
  const dtL4 = tSJ / 400;
  for (let i = 1; i <= 4000; i++) {
    PHYSICS.stepVerlet(stL4, dtL4);
    const dS = PHYSICS.len(PHYSICS.sub(stL4.thirdBody.pos, stL4.bodyA.pos));
    const dJ = PHYSICS.len(PHYSICS.sub(stL4.thirdBody.pos, stL4.bodyB.pos));
    const err = Math.max(Math.abs(dS - aSJ), Math.abs(dJ - aSJ)) / aSJ;
    if (err > maxL4Err) maxL4Err = err;
    if (i <= 400 && err > firstOrbL4) firstOrbL4 = err;
    if (i > 3600 && err > lastOrbL4) lastOrbL4 = err;
  }
  // At dt = T/400, Verlet circular-orbit shadow amplitude is 0.5 * (omega * dt)^2 = 1.234e-4
  const l4Ratio = lastOrbL4 / Math.max(firstOrbL4, 1e-16);
  assert.ok(maxL4Err < 5e-4 && l4Ratio < 1.05, `L4 drift=${maxL4Err}, ratio=${l4Ratio}`);
  record('5c. Lagrange L4 stability', 'Sun-Jupiter-Trojan, 10 orbits (T/400)', `max |d-a|/a=${fmt(maxL4Err)} (ratio=${fmt(l4Ratio, 4)})`, '< 5e-4, ratio < 1.05', 'PASS', 'Matches 0.5*(omega*dt)^2');

  // 5d. Hierarchical Earth-Moon-Sun stability (10 lunar orbits, circular 1 AU)
  const aEM = 3.844e8, mE = CONSTANTS.M_EARTH, mM = 7.342e22, mEM = mE + mM;
  const vEM = Math.sqrt((CONSTANTS.G * mEM) / aEM);
  const tEM = (2 * Math.PI * aEM) / vEM;
  const vEarthSun = Math.sqrt((CONSTANTS.G * (mS + mEM)) / CONSTANTS.AU);
  const stEMS = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { separationKm: aEM / 1000, is2D: true }), { x: 0, y: vEM, z: 0 });
  stEMS.bodyA.mass = mE; stEMS.bodyB.mass = mM; stEMS.bodyB.radius = 1.737e6;
  stEMS.bodyA.pos = { x: -(mM / mEM) * aEM, y: 0, z: 0 };
  stEMS.bodyB.pos = { x: (mE / mEM) * aEM, y: 0, z: 0 };
  stEMS.bodyA.vel = { x: 0, y: -(mM / mEM) * vEM, z: 0 };
  stEMS.bodyB.vel = { x: 0, y: (mE / mEM) * vEM, z: 0 };
  stEMS.thirdBody = {
    name: 'Sun', mass: mS, radius: CONSTANTS.R_SUN, softening: 0,
    pos: { x: CONSTANTS.AU, y: 0, z: 0 },
    vel: { x: 0, y: -vEarthSun, z: 0 },
    acc: { x: 0, y: 0, z: 0 },
  };
  PHYSICS.computeAccelerations(stEMS);
  const rHill = CONSTANTS.AU * Math.cbrt(mEM / (3 * mS));
  let maxSepEM = 0, minSepEM = Infinity;
  const dtEM = tEM / 200;
  for (let i = 0; i < 2000; i++) {
    PHYSICS.stepVerlet(stEMS, dtEM);
    const sep = PHYSICS.len(PHYSICS.sub(stEMS.bodyB.pos, stEMS.bodyA.pos));
    if (sep > maxSepEM) maxSepEM = sep;
    if (sep < minSepEM) minSepEM = sep;
  }
  assert.ok(maxSepEM < rHill && minSepEM > aEM * 0.9 && maxSepEM < aEM * 1.1);
  record('5d. Hierarchical Earth-Moon-Sun', '10 lunar orbits at 1 AU', `r=[${fmt(minSepEM / aEM, 4)}, ${fmt(maxSepEM / aEM, 4)}] a_EM`, '[0.9, 1.1] a_EM', 'PASS', `a_EM/r_Hill=${fmt(aEM / rHill, 3)}`);

  // 5e. 2D vs 3D planar equivalence
  const vPlanar = { x: -4500, y: 2200, z: 0 };
  const st2 = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { is2D: true }), vPlanar);
  const st3 = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { is2D: false }), vPlanar);
  for (let i = 0; i < 100 && !st2.collided; i++) {
    const dt = PHYSICS.stepVerlet(st2);
    PHYSICS.stepVerlet(st3, dt);
  }
  const diff23 = PHYSICS.len(PHYSICS.sub(st2.bodyB.pos, st3.bodyB.pos)) / st2.sep0;
  assert.ok(diff23 < 1e-14 && st2.bodyB.pos.z === 0 && st3.bodyB.pos.z === 0);
  record('5e. 2D vs 3D planar parity', '100 steps, vz=0', `relDiff=${fmt(diff23)}, z=0`, '< 1e-14', 'PASS', 'Bit-level planar match');

  // 5f. predictTrajectory consistency, truncated flag & snapshot energyScaleMax
  for (const key of Object.keys(CONSTANTS.PRESETS)) {
    const c = presetConfig(CONSTANTS, key);
    const pred = PHYSICS.predictTrajectory(c);
    assert.equal(pred.truncated, false, `Preset ${key} prediction should not truncate`);
    assert.equal(pred.willCollide, key !== 'near_miss');
  }
  const pTrunc = PHYSICS.predictTrajectory(presetConfig(CONSTANTS, 'earth_theia', { separationKm: 500000, is2D: true }), { x: 0, y: 1000, z: 0 }, 50);
  assert.equal(pTrunc.truncated, true);
  assert.equal(pTrunc.stepsUsed, 50);

  const stSnap = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { vInfKms: 0, bodyA: { spinRevDay: 0 }, bodyB: { spinRevDay: 0 } }));
  for (let i = 0; i < 50; i++) PHYSICS.stepVerlet(stSnap);
  const savedScale = stSnap.energyScaleMax;
  const snap = PHYSICS.cloneStateForSnapshot(stSnap);
  assert.equal(snap.energyScaleMax, savedScale);
  stSnap.energyScaleMax = 1;
  PHYSICS.applySnapshot(stSnap, snap);
  assert.equal(stSnap.energyScaleMax, savedScale);
  record('5f. predictTrajectory & snapshot', '6 presets + maxSteps=50', `all 6 untruncated, pTrunc.truncated=true`, 'exact flags + scale restore', 'PASS', 'Explicit truncation reporting');
});

// ============================================================================
// TEST 6: Analytical metrics & Roche-limit formula audit
// ============================================================================
test('6. Analytical metrics, Roche limit & flybyFactor geometry audit', () => {
  const { CONSTANTS, PHYSICS } = lab;

  let worstFormula = 0;
  for (const key of ['earth_theia', 'near_miss', 'asteroid_earth']) {
    const c = presetConfig(CONSTANTS, key);
    const m = PHYSICS.computeAnalyticalMetrics(c);
    const vEsc = Math.sqrt((2 * CONSTANTS.G * m.mTot) / m.rSum);
    const vImp = Math.sqrt(m.vInf ** 2 + vEsc ** 2);
    const uA = (3 * CONSTANTS.G * m.mA ** 2) / (5 * m.rA);
    const rPri = m.mA >= m.mB ? m.rA : m.rB;
    const rhoPri = m.mA >= m.mB ? m.rhoA : m.rhoB;
    const rhoSec = m.mA >= m.mB ? m.rhoB : m.rhoA;
    const dRoche = 2.44 * rPri * Math.cbrt(rhoPri / rhoSec);
    worstFormula = Math.max(
      worstFormula,
      Math.abs(m.vEsc - vEsc) / vEsc,
      Math.abs(m.vImp - vImp) / vImp,
      Math.abs(m.uA - uA) / uA,
      Math.abs(m.dRoche - dRoche) / dRoche
    );
  }
  assert.ok(worstFormula < 1e-15);
  record('6a. Analytical metrics formulas', 'vEsc, vImp, uA, dRoche (3 presets)', `worst rel=${fmt(worstFormula)}`, '< 1e-15', 'PASS', 'Exact formula match');

  // Verify manualRadius density consistency (fixed in Phase 4)
  const cMan = presetConfig(CONSTANTS, 'near_miss', {
    bodyA: { manualRadius: true, radiusKm: 20000, densityGcm3: 5.51 },
  });
  const mMan = PHYSICS.computeAnalyticalMetrics(cMan);
  const rhoTrue = mMan.mA / ((4 / 3) * Math.PI * (mMan.rA ** 3));
  const dRocheTrue = 2.44 * mMan.rA * Math.cbrt(rhoTrue / mMan.rhoB);
  const relRho = Math.abs(mMan.rhoA - rhoTrue) / rhoTrue;
  const relRoche = Math.abs(mMan.dRoche - dRocheTrue) / dRocheTrue;
  assert.ok(relRho < 1e-12 && relRoche < 1e-12 && Math.abs(rhoTrue - 178.2) < 1);
  record(
    '6b. manualRadius rho/dRoche audit',
    '1 M_E, manual R=20,000 km',
    `rhoA=${fmt(mMan.rhoA, 4)} (rel=${fmt(relRho)}), dRoche rel=${fmt(relRoche)}`,
    '< 1e-12',
    'PASS',
    'Effective rho derived from M,R (Phase 4)'
  );

  // Audit near_miss flybyFactor scaling (scales L, not r_p)
  const cNm = presetConfig(CONSTANTS, 'near_miss');
  const stNm = PHYSICS.createInitialState(cNm);
  const elNm = PHYSICS.computeOrbitalElements(stNm);
  const ratio = elNm.periapsis / (cNm.flybyFactor * stNm.metrics.rSum);
  assert.ok(ratio > 1.09 && ratio < 1.12);
  record(
    '6c. flybyFactor vs exact r_p',
    'near_miss (flybyFactor=2.35)',
    `r_p=${fmt(elNm.periapsis / 1e3, 5)} km (${fmt((ratio - 1) * 100, 3)}% > 2.35*rSum)`,
    'documented (Phase 4/5)',
    'DIAGNOSTIC',
    'flybyFactor scales L, not r_p'
  );
});

after(() => {
  console.log('\n=== PHASE 2 ORBITAL & INTEGRATOR RESULTS ===');
  console.log('| Test | Scope | Measured | Acceptance Threshold | Status | Notes |');
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const r of RESULTS) {
    console.log(`| ${r.name} | ${r.scope} | ${r.measured} | ${r.threshold} | ${r.status} | ${r.notes} |`);
  }
});
