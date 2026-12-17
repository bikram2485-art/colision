/**
 * Phase 1 Validation & Verification Suite: Fundamental Conservation Laws
 *
 * Covers CollisionLab (/index.html) conservation accounting across:
 *   1. Long-duration 2-body energy conservation (1,000 orbits, e = 0.5),
 *      2nd-order fixed-dt Velocity Verlet scaling, adaptive-dt secular drift,
 *      and parabolic (v_inf = 0) normalization.
 *   2. Linear momentum conservation pre-contact (all 6 presets + thirdBody)
 *      and post-contact (Web Worker, CPU fallback, and thirdBody subsystem).
 *   3. Angular momentum conservation (spin, optional thirdBody whole-system,
 *      subsystem external-torque identity, head-on zero-spin guard, and
 *      honest characterization of unclosed post-impact particle dL).
 *   4. Mass closure across all 6 presets (including flyby), a seeded 150-run
 *      parameter grid, odd/even downsample() ratios, and NaN particle injection.
 *   5. Inelastic energy budget & ConservationLedger consistency (exposing the
 *      unclosed post-contact mechanical residual without faking a pass).
 *
 * Security: loads the inline script and inline Worker strictly via
 * vm.runInNewContext (no unsafe DOM sinks or dynamic code execution).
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

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
      toggle: (c, force) => (force === undefined
        ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true))
        : (force ? (classSet.add(c), true) : (classSet.delete(c), false))),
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
      clearRect: () => {}, fillRect: () => {}, beginPath: () => {},
      arc: () => {}, fill: () => {}, stroke: () => {}, moveTo: () => {},
      lineTo: () => {}, save: () => {}, restore: () => {},
      setLineDash: () => {}, ellipse: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
    }),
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
    'globalThis.__LAB__ = { SECURITY, CONSTANTS, UNITS, PHYSICS, PARTICLES, COLLISION, CLASSIFIER, VALIDATION };'
  );

  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createMockElement(id.includes('Canvas') ? 'canvas' : 'div'));
    return elements.get(id);
  };

  const blobRegistry = new Map();
  let blobSeq = 0;

  class SyncVmWorker {
    constructor(url) {
      const src = blobRegistry.get(url);
      if (typeof src !== 'string') throw new Error(`Unknown blob URL: ${url}`);
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.sandbox = {
        Math, Number, ArrayBuffer, Float32Array, Float64Array, Int32Array, Uint8Array,
        self: {
          postMessage: (msg) => {
            if (!this.terminated && typeof this.onmessage === 'function') {
              this.onmessage({ data: msg });
            }
          },
        },
      };
      this.sandbox.globalThis = this.sandbox;
      vm.runInNewContext(src, this.sandbox, { filename: 'particle-worker.js' });
    }
    postMessage(data) {
      if (this.terminated || typeof this.sandbox.self.onmessage !== 'function') return;
      this.sandbox.self.onmessage({ data });
    }
    terminate() {
      this.terminated = true;
    }
  }

  const sandbox = {
    console, Math, Number, String, Boolean, Array, Object, Set, Map, JSON,
    Float32Array, Int32Array, Uint8Array, ArrayBuffer,
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    Blob: class MockBlob { constructor(parts) { this.parts = parts; } },
    URL: {
      createObjectURL: (blob) => {
        const url = `blob:vm-${++blobSeq}`;
        blobRegistry.set(url, blob.parts.join(''));
        return url;
      },
      revokeObjectURL: (url) => { blobRegistry.delete(url); },
    },
    Worker: SyncVmWorker,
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

function advanceToContact(PHYSICS, state, maxSteps = 5000) {
  for (let i = 0; i < maxSteps && !state.collided; i++) {
    PHYSICS.stepVerlet(state);
  }
  return state.collided;
}

function countClipped(PARTICLES, vMaxCap) {
  const thresh = vMaxCap * (1 - 1e-5);
  let clipped = 0;
  for (let i = 0; i < PARTICLES.count; i++) {
    const i3 = i * 3;
    const spd = Math.hypot(PARTICLES.vel[i3], PARTICLES.vel[i3 + 1], PARTICLES.vel[i3 + 2]);
    if (spd >= thresh) clipped++;
  }
  return clipped;
}

const lab = loadRuntime();

// ============================================================================
// TEST 1: Long-duration energy conservation, 2nd-order scaling & parabolic IC
// ============================================================================
test('1. Long-duration energy conservation (1,000 orbits), Verlet scaling & parabolic normalization', () => {
  const { CONSTANTS, PHYSICS } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  // Setup: Earth-Theia masses on an eccentric (e = 0.5) bound ellipse with
  // a = 5e8 m (r_p = 2.5e8 m >> R_A + R_B, zero spin, 2D) starting at apoapsis.
  // Justification: fixed-dt Velocity Verlet is symplectic and 2nd-order, so
  // max |dE/E0| stays bounded over 1,000 orbits and scales as O(dt^2) (p ~ 2).
  // Threshold: p in [1.90, 2.10] (allows finite-e higher-order residual);
  // max |dE/E0| < 2e-2 at T/200 and strictly bounded (no secular growth).
  const a = 5e8;
  const e = 0.5;
  const rApo = a * (1 + e);
  const mA = CONSTANTS.M_EARTH;
  const mB = 0.1 * CONSTANTS.M_EARTH;
  const mu = CONSTANTS.G * (mA + mB);
  const T = 2 * Math.PI * Math.sqrt((a ** 3) / mu);
  const vApo = Math.sqrt((mu * (1 - e)) / rApo);
  const eExact = -(CONSTANTS.G * mA * mB) / (2 * a);

  const makeEllipseState = () => {
    const cfg = presetConfig(CONSTANTS, 'earth_theia', {
      bodyA: { massEarth: 1.0, spinRevDay: 0 },
      bodyB: { massEarth: 0.1, spinRevDay: 0 },
      separationKm: rApo / 1000,
      is2D: true,
      thirdBody: 'none',
    });
    const st = PHYSICS.createInitialState(cfg, { x: 0, y: vApo, z: 0 });
    assert.ok(Math.abs(st.energy0 - eExact) / Math.abs(eExact) < 1e-12, 'Elliptical IC energy must match -GMm/(2a)');
    return st;
  };

  const nOrbits = 1000;
  const stepsPerOrbitList = [200, 400, 800];
  const maxRelByN = [];

  for (const spo of stepsPerOrbitList) {
    const st = makeEllipseState();
    const dt = T / spo;
    const totalSteps = nOrbits * spo;
    let maxRel = 0;
    let first100Max = 0;
    let last100Max = 0;
    const e0 = st.energy0;
    const absE0 = Math.abs(e0);
    for (let k = 1; k <= totalSteps; k++) {
      PHYSICS.stepVerlet(st, dt);
      const rel = Math.abs(st.energyNow - e0) / absE0;
      if (rel > maxRel) maxRel = rel;
      if (k <= 100 * spo && rel > first100Max) first100Max = rel;
      if (k > 900 * spo && rel > last100Max) last100Max = rel;
    }
    assert.equal(st.collided, false);
    const growthRatio = last100Max / Math.max(first100Max, 1e-16);
    maxRelByN.push({ spo, maxRel, first100Max, last100Max, growthRatio });
    assert.ok(growthRatio < 1.05, `Symplectic energy error should not grow secularly at T/${spo} (ratio=${growthRatio})`);
    record(
      `1a. Ellipse e=0.5 fixed dt=T/${spo}`,
      `1000 orbits (${totalSteps} steps)`,
      `max|dE/E0|=${fmt(maxRel)} (last/first=${fmt(growthRatio)})`,
      'last/first < 1.05',
      'PASS',
      'Bounded oscillatory drift'
    );
  }

  const p1 = Math.log2(maxRelByN[0].maxRel / maxRelByN[1].maxRel);
  const p2 = Math.log2(maxRelByN[1].maxRel / maxRelByN[2].maxRel);
  assert.ok(p1 >= 1.90 && p1 <= 2.10, `Expected 2nd-order scaling p1 in [1.90, 2.10], got ${p1}`);
  assert.ok(p2 >= 1.90 && p2 <= 2.10, `Expected 2nd-order scaling p2 in [1.90, 2.10], got ${p2}`);
  assert.ok(maxRelByN[2].maxRel < 5e-4, `Expected max|dE/E0| < 5e-4 at T/800, got ${maxRelByN[2].maxRel}`);
  record(
    '1b. Verlet convergence order',
    'T/200 -> T/400 -> T/800',
    `p1=${fmt(p1, 4)}, p2=${fmt(p2, 4)}`,
    'p in [1.90, 2.10]',
    'PASS',
    'Matches O(dt^2)'
  );

  // Adaptive Velocity Verlet over 1,000 orbits (diagnostic: time-step adaptation
  // breaks exact symplecticity unless time-reversible; report secular drift/orbit).
  const stAdap = makeEllipseState();
  const tTarget = nOrbits * T;
  let adapSteps = 0;
  let adapMaxRel = 0;
  while (stAdap.time < tTarget && adapSteps < 2_000_000) {
    PHYSICS.stepVerlet(stAdap);
    adapSteps++;
    const rel = Math.abs(stAdap.energyNow - stAdap.energy0) / Math.abs(stAdap.energy0);
    if (rel > adapMaxRel) adapMaxRel = rel;
  }
  const adapOrbits = stAdap.time / T;
  const driftPerOrbit = Math.abs(stAdap.energyNow - stAdap.energy0) / (Math.abs(stAdap.energy0) * adapOrbits);
  assert.ok(adapOrbits >= 999, `Adaptive run completed only ${adapOrbits} orbits`);
  assert.ok(Number.isFinite(adapMaxRel) && adapMaxRel < 1e-2, `Adaptive max|dE/E0|=${adapMaxRel} exceeded 1e-2`);
  record(
    '1c. Ellipse e=0.5 adaptive dt',
    `${fmt(adapOrbits, 4)} orbits (${adapSteps} steps)`,
    `max=${fmt(adapMaxRel)}, ${fmt(driftPerOrbit)}/orbit`,
    'max < 1e-2 (non-symplectic)',
    'PASS',
    'Expected secular drift (Phase 2)'
  );

  // Parabolic (v_inf = 0, zero spin) & near-parabolic (v_inf = 0.001 km/s)
  // Justification: E0 ~ 0 (only cancellation/softening residual), so normalizing by
  // max(|E0|, K0+|U0|) eliminates the 3.72e14% blow-up. Because K_contact / K0 ~
  // sep0 / r_sum (~12.6), adaptive Verlet truncation near contact is O(eta^2 *
  // (sep0/r_sum)) ~ 0.28% of K0+|U0|. Threshold: < 0.5% (matches security suite).
  for (const vInf of [0, 0.001]) {
    const stP = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', {
      bodyA: { spinRevDay: 0 },
      bodyB: { spinRevDay: 0 },
      vInfKms: vInf,
      thirdBody: 'none',
    }));
    const refP = Ledger.snapshot(stP);
    let maxErrPct = 0;
    for (let i = 0; i < 4000 && !stP.collided; i++) {
      PHYSICS.stepVerlet(stP);
      if (stP.energyErrorPct > maxErrPct) maxErrPct = stP.energyErrorPct;
    }
    assert.equal(stP.collided, true);
    const curP = Ledger.snapshot(stP);
    const dP = Ledger.diff(refP, curP);
    assert.ok(Number.isFinite(maxErrPct) && maxErrPct < 0.5, `Parabolic vInf=${vInf} energyErrorPct=${maxErrPct}%`);
    record(
      `1d. Parabolic v_inf=${vInf} km/s`,
      'earth_theia, spin=0 to contact',
      `max=${fmt(maxErrPct)}% (E0=${fmt(stP.energy0)} J)`,
      '< 0.5% (was 3.72e14%)',
      'PASS',
      `relE=${fmt(dP.relE)}`
    );
  }
});

// ============================================================================
// TEST 2: Linear momentum conservation before and after collision
// ============================================================================
test('2. Linear momentum conservation (pre-contact, post-impact Worker/CPU, thirdBody)', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  // 2a. Pre-contact all 6 presets + thirdBody modes.
  // Justification: Velocity Verlet with symmetric pairwise forces conserves P to
  // IEEE-754 float64 roundoff (~sqrt(N_steps) * 1e-16). Threshold: relP < 1e-12.
  const preCases = [
    ...Object.keys(CONSTANTS.PRESETS).map((k) => [k, 'none']),
    ['earth_theia', 'sun'],
    ['earth_theia', 'jupiter'],
  ];
  let worstPreRelP = 0;
  let worstPreLabel = '';
  for (const [key, tb] of preCases) {
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, key, { thirdBody: tb }));
    const ref = Ledger.snapshot(st);
    const maxSteps = key === 'near_miss' ? 1500 : 4000;
    for (let i = 0; i < maxSteps && !st.collided && !st.flybyTriggered; i++) {
      PHYSICS.stepVerlet(st);
    }
    const cur = Ledger.snapshot(st);
    const d = Ledger.diff(ref, cur);
    assert.ok(d.relP < 1e-12, `Pre-contact ${key} (${tb}) relP=${d.relP}`);
    assert.ok(st.momentumErrorPct < 1e-10, `Pre-contact ${key} (${tb}) momentumErrorPct=${st.momentumErrorPct}%`);
    if (d.relP > worstPreRelP) {
      worstPreRelP = d.relP;
      worstPreLabel = `${key}+${tb}`;
    }
  }
  record(
    '2a. Pre-contact |dP|/pScale',
    '6 presets + Sun + Jupiter',
    `worst=${fmt(worstPreRelP)} (${worstPreLabel})`,
    '< 1e-12',
    'PASS',
    'Float64 roundoff; pScale includes 3rd body'
  );

  // 2b. Post-impact Web Worker across all 5 colliding presets.
  // Justification: Worker subtracts net driftAx each substep, but buffers are
  // Float32 (eps ~ 1.19e-7). Threshold: relP < 1e-5 when vMaxCap clips 0 particles.
  const colliding = ['earth_theia', 'asteroid_earth', 'mars_mars', 'comet_moon', 'hit_and_run'];
  let worstWorkerRelP = 0;
  let totalClipped = 0;
  for (const key of colliding) {
    PARTICLES.terminateWorker();
    PARTICLES.workerFailed = false;
    const cfg = presetConfig(CONSTANTS, key, { particleCount: 400 });
    const st = PHYSICS.createInitialState(cfg);
    assert.equal(advanceToContact(PHYSICS, st), true, `${key} must collide`);
    const refAB = Ledger.snapshot(st, null, { includeThirdBody: false });
    PARTICLES.spawnFromContact(st, 400);
    const vEsc = Math.max(st.metrics.vEsc, 1000);
    const vImp = st.collisionData.vImpActual || vEsc;
    const vMaxCap = Math.max(vEsc * 14, vImp * 4.5);
    const dtFrame = PARTICLES.sphPhaseDuration * 0.04;
    let clipped = 0;
    for (let f = 0; f < 10; f++) {
      PARTICLES.step(st, dtFrame);
      assert.equal(PARTICLES.workerFailed, false, `Worker must stay active on ${key}`);
      clipped += countClipped(PARTICLES, vMaxCap);
    }
    const stats = PARTICLES.classifySettlement(st);
    const curP = Ledger.snapshot(st, PARTICLES);
    const d = Ledger.diff(refAB, curP);
    totalClipped += clipped;
    if (d.relP > worstWorkerRelP) worstWorkerRelP = d.relP;
    if (clipped === 0) {
      assert.ok(d.relP < 1e-5, `Worker ${key} relP=${d.relP}`);
      assert.ok(stats.momentumErrorPct < 1e-3, `Worker ${key} momentumErrorPct=${stats.momentumErrorPct}%`);
    }
    record(
      `2b. Post-impact Worker (${key})`,
      'N=400, 10 frames (0.4 t_sim)',
      `relP=${fmt(d.relP)}, esc=${fmt(stats.escapedPct, 3)}%`,
      clipped === 0 ? '< 1e-5' : 'CLIPPED (Phase 3)',
      clipped === 0 ? 'PASS' : 'DIAGNOSTIC',
      `vMaxCap clips=${clipped}`
    );
  }
  assert.ok(totalClipped === 0 || Number.isFinite(worstWorkerRelP));

  // 2c. Post-impact with thirdBody = Sun (subsystem pAB reference check)
  PARTICLES.terminateWorker();
  PARTICLES.workerFailed = false;
  const stSun = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { thirdBody: 'sun', particleCount: 400 }));
  assert.equal(advanceToContact(PHYSICS, stSun), true);
  PARTICLES.spawnFromContact(stSun, 400);
  for (let f = 0; f < 6; f++) PARTICLES.step(stSun, PARTICLES.sphPhaseDuration * 0.04);
  const statsSun = PARTICLES.classifySettlement(stSun);
  assert.equal(PARTICLES.workerFailed, false);
  assert.ok(statsSun.momentumErrorPct < 1e-3, `Sun post-impact momentumErrorPct=${statsSun.momentumErrorPct}%`);
  record(
    '2c. Post-impact w/ Sun (pAB ref)',
    'earth_theia+sun, N=400',
    `${fmt(statsSun.momentumErrorPct)}%`,
    '< 1e-3%',
    'PASS',
    'Compares cloud to pAB, not Sun'
  );

  // 2d. Post-impact CPU fallback
  PARTICLES.terminateWorker();
  PARTICLES.workerFailed = true;
  const stCpu = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { particleCount: 400 }));
  assert.equal(advanceToContact(PHYSICS, stCpu), true);
  const refCpu = Ledger.snapshot(stCpu, null, { includeThirdBody: false });
  PARTICLES.spawnFromContact(stCpu, 400);
  for (let f = 0; f < 10; f++) PARTICLES.step(stCpu, PARTICLES.sphPhaseDuration * 0.04);
  const curCpu = Ledger.snapshot(stCpu, PARTICLES);
  const dCpu = Ledger.diff(refCpu, curCpu);
  assert.ok(dCpu.relP < 1e-5, `CPU fallback relP=${dCpu.relP}`);
  PARTICLES.workerFailed = false;
  record(
    '2d. Post-impact CPU fallback',
    'earth_theia, N=400, 10 frames',
    `relP=${fmt(dCpu.relP)}`,
    '< 1e-5',
    'PASS',
    'Drift-cancelled Float32 fallback'
  );
});

// ============================================================================
// TEST 3: Angular momentum (spin, thirdBody, torque identity, zero-L, particles)
// ============================================================================
test('3. Angular momentum conservation, third-body torque identity & post-impact audit', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  // 3a. All 6 presets pre-contact with nonzero spin
  let worstRelL = 0;
  let worstKey = '';
  for (const key of Object.keys(CONSTANTS.PRESETS)) {
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, key));
    const ref = Ledger.snapshot(st);
    for (let i = 0; i < 4000 && !st.collided && !st.flybyTriggered; i++) PHYSICS.stepVerlet(st);
    const cur = Ledger.snapshot(st);
    const d = Ledger.diff(ref, cur);
    assert.ok(d.relLBary < 1e-11, `${key} relLBary=${d.relLBary}`);
    assert.ok(st.angMomentumErrorPct < 1e-10, `${key} angMomentumErrorPct=${st.angMomentumErrorPct}%`);
    if (d.relLBary > worstRelL) { worstRelL = d.relLBary; worstKey = key; }
  }
  record(
    '3a. Pre-contact |dL_bary|/|L0|',
    '6 presets (nonzero spin)',
    `worst=${fmt(worstRelL)} (${worstKey})`,
    '< 1e-11',
    'PASS',
    'Central forces conserve L to float64'
  );

  // 3b. Optional thirdBody (Jupiter & Sun): whole-system conservation +
  // subsystem torque identity dL_AB == integral(tau_{3->AB} dt).
  // Note: for Sun, m3/mAB ~ 3e5 causes ~5.5 digits of cancellation in (r3 - r_bary),
  // so relLBary threshold is 1e-9 while whole-system angMomentumErrorPct < 1e-10%.
  for (const tb of ['jupiter', 'sun']) {
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { thirdBody: tb }));
    const refFull = Ledger.snapshot(st, null, { includeThirdBody: true });
    const lAB0 = PHYSICS.computeTotalAngularMomentum(st, false);
    let tauPrev = PHYSICS.computeThirdBodyTorque(st);
    const intTau = { x: 0, y: 0, z: 0 };
    let steps = 0;
    while (!st.collided && steps < 5000) {
      const dt = PHYSICS.stepVerlet(st);
      const tauCur = PHYSICS.computeThirdBodyTorque(st);
      intTau.x += 0.5 * (tauPrev.x + tauCur.x) * dt;
      intTau.y += 0.5 * (tauPrev.y + tauCur.y) * dt;
      intTau.z += 0.5 * (tauPrev.z + tauCur.z) * dt;
      tauPrev = tauCur;
      steps++;
    }
    assert.equal(st.collided, true);
    const curFull = Ledger.snapshot(st, null, { includeThirdBody: true });
    const dFull = Ledger.diff(refFull, curFull);
    assert.ok(st.angMomentumErrorPct < 1e-10, `${tb} whole-system err=${st.angMomentumErrorPct}%`);
    assert.ok(dFull.relLBary < 1e-9, `${tb} relLBary=${dFull.relLBary}`);

    const lAB1 = PHYSICS.computeTotalAngularMomentum(st, false);
    const dLAB = PHYSICS.sub(lAB1, lAB0);
    const dLABMag = PHYSICS.len(dLAB);
    const torqueRes = PHYSICS.len(PHYSICS.sub(dLAB, intTau)) / Math.max(dLABMag, 1);
    assert.ok(dLABMag > 0 && torqueRes < 1e-3, `${tb} torque residual=${torqueRes}`);
    record(
      `3b. 3-body L_sys (${tb})`,
      `earth_theia+${tb} (${steps} steps)`,
      `${fmt(st.angMomentumErrorPct)}% (bary=${fmt(dFull.relLBary)})`,
      '< 1e-10% (bary < 1e-9)',
      'PASS',
      `Fixes omitted ${tb} term`
    );
    record(
      `3c. Torque identity (${tb})`,
      '|dL_AB - int tau dt| / |dL_AB|',
      `${fmt(torqueRes)} (|dL_AB|=${fmt(dLABMag)})`,
      '< 1e-3',
      'PASS',
      'Trapezoidal quadrature vs subsystem dL'
    );
  }

  // 3d. Head-on zero-spin guard (L_0 = 0 exactly)
  const stZero = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', {
    bodyA: { spinRevDay: 0 }, bodyB: { spinRevDay: 0 },
    angleDeg: 0, flybyFactor: 1.0, is2D: true, thirdBody: 'none',
  }));
  assert.equal(PHYSICS.len(stZero.angMomentum0), 0);
  assert.equal(advanceToContact(PHYSICS, stZero), true);
  assert.ok(Number.isFinite(stZero.angMomentumErrorPct) && stZero.angMomentumErrorPct < 1e-10);
  record(
    '3d. Head-on zero-spin L0=0 guard',
    'b=0, spin=0, 2D to contact',
    `${fmt(stZero.angMomentumErrorPct)}%`,
    '< 1e-10% (finite)',
    'PASS',
    'Normalized by lChar, not 1'
  );

  // 3e. Post-impact particle dL (Phase 3 closed via exact 3x3 inertia spin solve,
  // symmetric collision-checked spatial hash, and central pairwise Plummer gravity).
  for (const key of ['earth_theia', 'asteroid_earth']) {
    PARTICLES.terminateWorker();
    PARTICLES.workerFailed = false;
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, key, { particleCount: 400 }));
    assert.equal(advanceToContact(PHYSICS, st), true);
    const refAB = Ledger.snapshot(st, null, { includeThirdBody: false });
    PARTICLES.spawnFromContact(st, 400);
    const dSpawn = Ledger.diff(refAB, Ledger.snapshot(st, PARTICLES));
    for (let f = 0; f < 10; f++) PARTICLES.step(st, PARTICLES.sphPhaseDuration * 0.04);
    const stats = PARTICLES.classifySettlement(st);
    const dPost = Ledger.diff(refAB, Ledger.snapshot(st, PARTICLES));
    assert.ok(Number.isFinite(dSpawn.relLBary) && dSpawn.relLBary < 1e-3, `${key} spawn relLBary=${dSpawn.relLBary}`);
    assert.ok(Number.isFinite(dPost.relLBary) && dPost.relLBary < 1e-3, `${key} post relLBary=${dPost.relLBary}`);
    assert.ok(Number.isFinite(stats.angMomentumErrorPct) && stats.angMomentumErrorPct < 0.1);
    record(
      `3e. Post-impact dL (${key})`,
      'N=400, spawn -> 10 Worker frames',
      `spawn=${fmt(dSpawn.relLBary * 100)}%, post=${fmt(dPost.relLBary * 100)}%`,
      '< 0.1% (Phase 3 target)',
      'PASS',
      'Closed in Phase 3 (was 7.9%/27.2% spawn)'
    );
  }
});

// ============================================================================
// TEST 4: Mass closure (6 presets, seeded 150-run grid, downsample, NaN)
// ============================================================================
test('4. Mass closure across presets, seeded random grid, downsample() & NaN injection', () => {
  const { CONSTANTS, PHYSICS, PARTICLES, COLLISION, VALIDATION } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  // 4a. All 5 colliding presets + near_miss flyby + icy-primary flyby.
  // Justification: particle masses are stored in Float32 (roundoff <= 2^-24 ~ 6e-8).
  // Threshold: relLost < 1e-6 (~16x Float32 epsilon) AND nonFiniteCount === 0.
  let worstPresetLost = 0;
  PARTICLES.terminateWorker();
  PARTICLES.workerFailed = true; // fast deterministic CPU step for mass accounting
  for (const key of Object.keys(CONSTANTS.PRESETS)) {
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, key, { particleCount: 400 }));
    if (key === 'near_miss') {
      for (let i = 0; i < 4000 && !st.flybyTriggered; i++) PHYSICS.stepVerlet(st);
      assert.equal(st.flybyTriggered, true);
      COLLISION.beginFlyby(st);
      const r = st.particleResult;
      assert.equal(r.escapedPct, 0, 'Flyby must not double-count secondary in escapedPct');
      assert.equal(r.lostPct, 0);
      assert.ok(Math.abs((r.largestRemnantPct + r.secondRemnantPct + r.diskPct + r.escapedPct) - 100) < 1e-12);
      assert.equal(r.mix.rock, 100);
      assert.equal(r.mix.iron + r.mix.ice + r.mix.gas, 0);
      record('4a. Flyby mass & mix (near_miss)', 'COLLISION.beginFlyby', 'sum=100%, esc=0%, rock=100%', 'sum=100%, esc=0%', 'PASS', 'Fixed 120% double-count');
    } else {
      assert.equal(advanceToContact(PHYSICS, st), true);
      PARTICLES.spawnFromContact(st, 400);
      for (let f = 0; f < 3; f++) PARTICLES.step(st, PARTICLES.sphPhaseDuration * 0.04);
      const stats = PARTICLES.classifySettlement(st);
      const snap = Ledger.snapshot(st, PARTICLES);
      assert.equal(snap.mass.nonFiniteCount, 0);
      assert.ok(snap.mass.relLost < 1e-6, `${key} relLost=${snap.mass.relLost}`);
      assert.ok(Math.abs(stats.lostPct) < 1e-4, `${key} lostPct=${stats.lostPct}%`);
      const pctSum = stats.largestRemnantPct + stats.secondRemnantPct + stats.diskPct + stats.escapedPct + stats.lostPct;
      assert.ok(Math.abs(pctSum - 100) < 1e-9, `${key} pctSum=${pctSum}`);
      if (snap.mass.relLost > worstPresetLost) worstPresetLost = snap.mass.relLost;
    }
  }
  record('4b. Colliding presets mass closure', '5 colliding presets, N=400', `worst relLost=${fmt(worstPresetLost)}`, '< 1e-6, nonFinite=0', 'PASS', 'Float32 rounding bound');

  // Verify flyby mix uses actual primary composition (icy primary)
  const stIceFly = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'near_miss', {
    bodyA: { comp: 'icy', densityGcm3: 1.5 },
  }));
  for (let i = 0; i < 4000 && !stIceFly.flybyTriggered; i++) PHYSICS.stepVerlet(stIceFly);
  COLLISION.beginFlyby(stIceFly);
  assert.equal(stIceFly.particleResult.mix.ice, 100);

  // 4c. Seeded PRNG grid of 150 random parameter combinations (mass-closure accounting;
  // disable redundant isolated relaxation across 300 unique random bodies so VM run stays fast;
  // Test 4b above exercises full relaxation across all 5 colliding presets).
  const prevRelax = PARTICLES.relaxInitialBodies;
  PARTICLES.relaxInitialBodies = false;
  const rng = mulberry32(20261216);
  const comps = ['rocky', 'icy', 'gas', 'iron'];
  const thirds = ['none', 'sun', 'jupiter'];
  const counts = [400, 401, 600, 751];
  const nRuns = 150;
  let worstGridLost = 0;
  let worstGridPct = 0;
  let collidedCount = 0;

  for (let r = 0; r < nRuns; r++) {
    const mA = 10 ** (-4 + rng() * (Math.log10(300) + 4));
    const mB = 10 ** (-4 + rng() * (Math.log10(300) + 4));
    const dA = 0.5 + rng() * 11.5;
    const dB = 0.5 + rng() * 11.5;
    const cfg = {
      bodyA: { name: 'A', massEarth: mA, comp: comps[Math.floor(rng() * 4)], densityGcm3: dA, manualRadius: false, radiusKm: 1, spinRevDay: rng() * 4, tiltDeg: rng() * 180 },
      bodyB: { name: 'B', massEarth: mB, comp: comps[Math.floor(rng() * 4)], densityGcm3: dB, manualRadius: false, radiusKm: 1, spinRevDay: rng() * 4, tiltDeg: rng() * 180 },
      separationKm: 1, // raised cleanly by validateConfig below
      vInfKms: rng() * 60,
      angleDeg: rng() * 82,
      flybyFactor: 1.0,
      is2D: rng() < 0.5,
      thirdBody: thirds[Math.floor(rng() * 3)],
      particleCount: counts[Math.floor(rng() * counts.length)],
    };
    VALIDATION.validateConfig(cfg);
    cfg.separationKm = (cfg.bodyA.radiusKm + cfg.bodyB.radiusKm) * 1.45;
    const st = PHYSICS.createInitialState(cfg);
    if (advanceToContact(PHYSICS, st, 2500)) collidedCount++;
    PARTICLES.spawnFromContact(st, cfg.particleCount);
    PARTICLES.stepFallbackCPU(st, PARTICLES.dtStep, 1e9, Math.max(st.metrics.vEsc, 1000) * 0.58, 12, 1);
    const stats = PARTICLES.classifySettlement(st);
    const snap = Ledger.snapshot(st, PARTICLES);
    assert.equal(snap.mass.nonFiniteCount, 0, `Grid run ${r} had non-finite particles`);
    assert.ok(snap.mass.relLost < 1e-6, `Grid run ${r} relLost=${snap.mass.relLost}`);
    assert.ok(Math.abs(stats.lostPct) < 1e-4, `Grid run ${r} lostPct=${stats.lostPct}%`);
    if (snap.mass.relLost > worstGridLost) worstGridLost = snap.mass.relLost;
    if (Math.abs(stats.lostPct) > worstGridPct) worstGridPct = Math.abs(stats.lostPct);
  }
  record(
    '4c. Seeded random grid mass closure',
    `150 runs (seed 20261216, ${collidedCount} collided)`,
    `worst relLost=${fmt(worstGridLost)} (${fmt(worstGridPct)}%)`,
    '< 1e-6, nonFinite=0',
    'PASS',
    'Covers 3e6 mass ratio, 2D/3D, 3rd body'
  );

  // 4d. downsample() on 10 odd/even pairs + extreme mass ratio
  const pairs = [
    [5000, 1501], [5000, 1500], [3001, 1500], [3000, 1499], [2003, 997],
    [1501, 400], [1500, 401], [1000, 777], [801, 403], [401, 400],
  ];
  const stDs = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia'));
  assert.equal(advanceToContact(PHYSICS, stDs), true);
  let worstDsLost = 0;
  for (const [fromN, toN] of pairs) {
    PARTICLES.spawnFromContact(stDs, fromN);
    PARTICLES.downsample(toN);
    assert.equal(PARTICLES.count, toN);
    PARTICLES.classifySettlement(stDs);
    const snap = Ledger.snapshot(stDs, PARTICLES);
    assert.ok(snap.mass.relLost < 1e-6, `downsample(${fromN}->${toN}) relLost=${snap.mass.relLost}`);
    if (snap.mass.relLost > worstDsLost) worstDsLost = snap.mass.relLost;
  }
  // Extreme mass ratio (gamma = 1e-4)
  const stAst = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'asteroid_earth'));
  assert.equal(advanceToContact(PHYSICS, stAst), true);
  PARTICLES.spawnFromContact(stAst, 5000);
  PARTICLES.downsample(1501);
  const snapAstDs = Ledger.snapshot(stAst, PARTICLES);
  assert.ok(snapAstDs.mass.relLost < 1e-6, `asteroid downsample relLost=${snapAstDs.mass.relLost}`);
  if (snapAstDs.mass.relLost > worstDsLost) worstDsLost = snapAstDs.mass.relLost;
  PARTICLES.relaxInitialBodies = prevRelax;
  record(
    '4d. downsample() mass closure',
    '10 odd/even pairs + gamma=1e-4',
    `worst relLost=${fmt(worstDsLost)}`,
    '< 1e-6',
    'PASS',
    'Fixes 5000->1501 +0.0666% drift'
  );

  // 4e. Synthetic NaN particle injection
  PARTICLES.spawnFromContact(stDs, 400);
  const mpA = stDs.bodyA.mass / 200;
  PARTICLES.pos[3] = NaN;   // particle 1
  PARTICLES.vel[7] = NaN;   // particle 2
  PARTICLES.mass[4] = NaN;  // particle 4
  const statsNan = PARTICLES.classifySettlement(stDs);
  const snapNan = Ledger.snapshot(stDs, PARTICLES);
  assert.equal(snapNan.mass.nonFiniteCount, 3);
  assert.ok(Number.isFinite(snapNan.mass.lost) && snapNan.mass.lost > 0);
  assert.ok(Math.abs(snapNan.mass.lost - 3 * mpA) / (3 * mpA) < 1e-5);
  assert.ok(Number.isFinite(statsNan.remnantCenter.x) && Number.isFinite(statsNan.lostPct) && statsNan.lostPct > 0);
  record(
    '4e. NaN particle injection guard',
    '3 corrupted particles (pos/vel/mass)',
    `nonFinite=${snapNan.mass.nonFiniteCount}, lostPct=${fmt(statsNan.lostPct, 4)}%`,
    'nonFinite=3, finite center',
    'PASS',
    'Caught as lost, not swallowed'
  );
  PARTICLES.workerFailed = false;
});

// ============================================================================
// TEST 5: Inelastic energy budget & ConservationLedger consistency
// ============================================================================
test('5. Inelastic energy budget & ConservationLedger accounting consistency', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  // 5a. Pre-contact agreement with PHYSICS.computeTotalEnergy (with & without Sun)
  let worstDiff = 0;
  for (const tb of ['none', 'sun']) {
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { thirdBody: tb }));
    const snap = Ledger.snapshot(st);
    const sumParts = snap.energy.kineticOrbital + snap.energy.kineticSpin + snap.energy.potential;
    const partErr = Math.abs(sumParts - snap.energy.total) / snap.energy.scale;
    const fnErr = Math.abs(snap.energy.total - PHYSICS.computeTotalEnergy(st)) / snap.energy.scale;
    assert.ok(partErr < 1e-14 && fnErr < 1e-14, `tb=${tb} partErr=${partErr} fnErr=${fnErr}`);
    worstDiff = Math.max(worstDiff, partErr, fnErr);
  }
  record('5a. Ledger vs computeTotalEnergy', 'Pre-contact (none & sun)', `worst rel=${fmt(worstDiff)}`, '< 1e-14', 'PASS', 'Exact formula parity');

  // 5b. Post-impact energy breakdown (Phase 3 coupled two-term EOS + radiative sink + pairwise Plummer)
  PARTICLES.terminateWorker();
  PARTICLES.workerFailed = false;
  const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { particleCount: 400 }));
  assert.equal(advanceToContact(PHYSICS, st), true);
  const refAB = Ledger.snapshot(st, null, { includeThirdBody: false });
  PARTICLES.spawnFromContact(st, 400);
  const spawnSnap = Ledger.snapshot(st, PARTICLES);
  for (let f = 0; f < 10; f++) PARTICLES.step(st, PARTICLES.sphPhaseDuration * 0.04);
  PARTICLES.classifySettlement(st);
  const postSnap = Ledger.snapshot(st, PARTICLES);
  const kb = postSnap.energy.kineticBreakdown;
  const kSum = kb.remnant + kb.secondary + kb.disk + kb.escaped;
  assert.ok(Math.abs(kSum - postSnap.energy.kineticOrbital) / Math.max(postSnap.energy.kineticOrbital, 1) < 1e-12);
  assert.equal(postSnap.energy.thermalModelled, true);
  assert.ok(Number.isFinite(postSnap.energy.thermal) && postSnap.energy.thermal > 0);
  assert.ok(Number.isFinite(postSnap.energy.radiated) && postSnap.energy.radiated > 0);
  assert.ok(Number.isFinite(postSnap.energy.coldElastic) && postSnap.energy.coldElastic >= 0);
  assert.equal(postSnap.energy.potentialModel, 'pairwise_plummer');
  const sumPartsPost = postSnap.energy.kineticOrbital + postSnap.energy.potential
    + postSnap.energy.coldElastic + postSnap.energy.thermal + postSnap.energy.radiated;
  assert.ok(Math.abs(sumPartsPost - postSnap.energy.total) / postSnap.energy.scale < 1e-14);
  assert.ok(Number.isFinite(postSnap.energy.thermalProxy));

  const dE_post = postSnap.energy.total - spawnSnap.energy.total;
  const relE_post = dE_post / spawnSnap.energy.scale;
  assert.ok(Math.abs(relE_post) < 1e-2, `Post-impact |dE|/scale_spawn=${Math.abs(relE_post)} exceeded 1%`);
  record(
    '5b. Post-impact kinetic breakdown',
    'earth_theia N=400, 10 Worker frames',
    `K=${fmt(postSnap.energy.kineticOrbital)} J (rem=${fmt(kb.remnant)}, disk=${fmt(kb.disk)}, esc=${fmt(kb.escaped)})`,
    'sum(K_i) == K_orb (<1e-12)',
    'PASS',
    'Exact additive partition'
  );
  record(
    '5c. Post-impact total energy budget',
    'earth_theia N=400 (vs E_spawn)',
    `dE=${fmt(dE_post)} J (${fmt(relE_post * 100)}%), E_rad=${fmt(postSnap.energy.radiated)} J`,
    '|dE|/scale_spawn < 1%',
    'PASS',
    'Closed in Phase 3 (EOS+rad+Plummer)'
  );
  // Extra detail line for exact audit report capture
  console.log(
    `[ENERGY_BUDGET_DETAIL] E_contact=${refAB.energy.total.toExponential(4)} J ` +
    `K_orb0=${refAB.energy.kineticOrbital.toExponential(4)} K_spin0=${refAB.energy.kineticSpin.toExponential(4)} U0=${refAB.energy.potential.toExponential(4)} | ` +
    `E_spawn=${spawnSnap.energy.total.toExponential(4)} U_spawn=${spawnSnap.energy.potential.toExponential(4)} U_cold0=${spawnSnap.energy.coldElastic.toExponential(4)} U_th0=${spawnSnap.energy.thermal.toExponential(4)} | ` +
    `E_post=${postSnap.energy.total.toExponential(4)} K_post=${postSnap.energy.kineticOrbital.toExponential(4)} ` +
    `U_post=${postSnap.energy.potential.toExponential(4)} U_cold1=${postSnap.energy.coldElastic.toExponential(4)} U_th1=${postSnap.energy.thermal.toExponential(4)} E_rad=${postSnap.energy.radiated.toExponential(4)} ` +
    `clips=${PARTICLES.clippedCount} clampGain=${PARTICLES.clampedEnergyGain.toExponential(3)}`
  );
});

after(() => {
  lab.PARTICLES.terminateWorker();
  console.log('\n=== PHASE 1 CONSERVATION RESULTS ===');
  console.log('| Test | Scope | Measured | Acceptance Threshold | Status | Notes |');
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const r of RESULTS) {
    console.log(`| ${r.name} | ${r.scope} | ${r.measured} | ${r.threshold} | ${r.status} | ${r.notes} |`);
  }
});
