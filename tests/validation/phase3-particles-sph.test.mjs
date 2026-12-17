/**
 * Phase 3 Validation & Verification Suite: Post-Impact Particle SPH Physics
 *
 * Covers CollisionLab (/index.html) PARTICLES module and ConservationLedger:
 *   1. Cubic-spline SPH kernel W(r, h) normalization, C^1 continuity, and gradient accuracy.
 *   2. Spawn momentum, spin angular momentum (3x3 inertia inverse), and inertia-factor accuracy.
 *   3. Web Worker vs CPU fallback bit-identical parity.
 *   4. Isolated self-gravitating planet conservation & hydrostatic boundness.
 *   5. Pure-hydrodynamic (zero-gravity) two-blob inelastic shock & inviscid adiabatic expansion.
 *   6. All 5 colliding presets: P, L, E conservation, 2nd-law shock heating, radiative cooling
 *      closure, temperature bounds, and 2nd-order timestep convergence.
 *   7. Large-N exact-gradient COM monopole regime (N = 1500 > DIRECT_GRAV_MAX_N).
 *   8. downsample() mass + momentum preservation, regime switch, ensureWorker full-array
 *      NaN/Inf rejection, and vMaxCap clipping loss accounting.
 *
 * Security: executes the inline script and Blob Worker strictly via vm.runInNewContext.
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
    Float32Array, Float64Array, Int32Array, Uint8Array, ArrayBuffer,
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

function resetParticleFlags(PARTICLES) {
  PARTICLES.terminateWorker();
  PARTICLES.workerFailed = false;
  PARTICLES.coolingEnabled = true;
  PARTICLES.gravityScale = 1;
}

function computeMomentumAndL(pos, vel, mass) {
  const N = mass.length;
  let mTot = 0, rx = 0, ry = 0, rz = 0, px = 0, py = 0, pz = 0, pScale = 0;
  for (let i = 0; i < N; i++) {
    const i3 = i * 3, mi = mass[i];
    mTot += mi;
    rx += mi * pos[i3]; ry += mi * pos[i3 + 1]; rz += mi * pos[i3 + 2];
    px += mi * vel[i3]; py += mi * vel[i3 + 1]; pz += mi * vel[i3 + 2];
    pScale += mi * Math.hypot(vel[i3], vel[i3 + 1], vel[i3 + 2]);
  }
  const bx = rx / mTot, by = ry / mTot, bz = rz / mTot;
  const bvx = px / mTot, bvy = py / mTot, bvz = pz / mTot;
  let lx = 0, ly = 0, lz = 0;
  for (let i = 0; i < N; i++) {
    const i3 = i * 3, mi = mass[i];
    const dx = pos[i3] - bx, dy = pos[i3 + 1] - by, dz = pos[i3 + 2] - bz;
    const dvx = vel[i3] - bvx, dvy = vel[i3 + 1] - bvy, dvz = vel[i3 + 2] - bvz;
    lx += mi * (dy * dvz - dz * dvy);
    ly += mi * (dz * dvx - dx * dvz);
    lz += mi * (dx * dvy - dy * dvx);
  }
  return { mTot, px, py, pz, pScale, lx, ly, lz, lMag: Math.hypot(lx, ly, lz), bx, by, bz };
}

const lab = loadRuntime();

// ============================================================================
// TEST 1: Cubic-spline SPH kernel normalization, C^1 continuity & gradient
// ============================================================================
test('1. Cubic-spline SPH kernel normalization, continuity & gradient accuracy', () => {
  const { PARTICLES } = lab;
  const h = 1.75e6;

  // Radial quadrature: 4*pi*int_0^2h W(r)*r^2 dr (3D) and 2*pi*int_0^2h W(r)*r dr (2D)
  const nBins = 20000;
  const dr = (2 * h) / nBins;
  let int3D = 0, int2D = 0;
  for (let k = 0; k < nBins; k++) {
    const r = (k + 0.5) * dr;
    int3D += 4 * Math.PI * r * r * PARTICLES.evalCubicSpline(r, h, false).W * dr;
    int2D += 2 * Math.PI * r * PARTICLES.evalCubicSpline(r, h, true).W * dr;
  }
  assert.ok(Math.abs(int3D - 1) < 1e-8, `3D kernel integral=${int3D}`);
  assert.ok(Math.abs(int2D - 1) < 1e-8, `2D kernel integral=${int2D}`);

  // 3D Cartesian lattice partition of unity (51^3 grid over [-2.1h, 2.1h]^3)
  const nGrid = 51;
  const half = 2.1 * h;
  const dx = (2 * half) / nGrid;
  const dV = dx * dx * dx;
  let sumLat = 0;
  for (let ix = 0; ix < nGrid; ix++) {
    const x = -half + (ix + 0.5) * dx;
    for (let iy = 0; iy < nGrid; iy++) {
      const y = -half + (iy + 0.5) * dx;
      for (let iz = 0; iz < nGrid; iz++) {
        const z = -half + (iz + 0.5) * dx;
        sumLat += PARTICLES.evalCubicSpline(Math.hypot(x, y, z), h, false).W * dV;
      }
    }
  }
  assert.ok(Math.abs(sumLat - 1) < 1e-3, `3D lattice partition of unity=${sumLat}`);

  // C^1 continuity at q = 1 and compact support at q = 2
  const eps = 1e-9;
  const left = PARTICLES.evalCubicSpline(h * (1 - eps), h, false);
  const right = PARTICLES.evalCubicSpline(h * (1 + eps), h, false);
  assert.ok(Math.abs(left.W - right.W) / left.W < 1e-7);
  assert.ok(Math.abs(left.dwOverR - right.dwOverR) / Math.abs(left.dwOverR) < 1e-7);
  assert.equal(PARTICLES.evalCubicSpline(2 * h, h, false).W, 0);
  assert.equal(PARTICLES.evalCubicSpline(2 * h + 1, h, false).dwOverR, 0);

  // Finite-difference derivative check dW/dr == r * dwOverR
  let worstGradRel = 0;
  const delta = 1e-6 * h;
  for (const q of [0.05, 0.35, 0.75, 1.0, 1.35, 1.85]) {
    const r = q * h;
    const fd = (PARTICLES.evalCubicSpline(r + delta, h, false).W - PARTICLES.evalCubicSpline(r - delta, h, false).W) / (2 * delta);
    const an = r * PARTICLES.evalCubicSpline(r, h, false).dwOverR;
    const rel = Math.abs(fd - an) / Math.abs(an);
    if (rel > worstGradRel) worstGradRel = rel;
  }
  assert.ok(worstGradRel < 1e-7, `worst gradW rel err=${worstGradRel}`);
  record(
    '1. Cubic-spline kernel W(r,h)',
    '3D/2D radial + 51^3 lattice + FD grad',
    `int3D-1=${fmt(int3D - 1)}, lat-1=${fmt(sumLat - 1)}, grad=${fmt(worstGradRel)}`,
    '|int-1|<1e-8, grad<1e-7',
    'PASS',
    'Monaghan (1992/2005), C^1 at q=1'
  );
});

// ============================================================================
// TEST 2: Spawn momentum, spin angular momentum & inertia-factor accuracy
// ============================================================================
test('2. Spawn momentum, spin angular momentum & inertia-factor accuracy', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  let worstRelP = 0, worstRelL = 0, worstRelK = 0;
  for (const comp of ['rocky', 'icy', 'gas', 'iron']) {
    for (const is2D of [false, true]) {
      resetParticleFlags(PARTICLES);
      const cfg = presetConfig(CONSTANTS, 'earth_theia', {
        bodyA: { comp, spinRevDay: 2.3, tiltDeg: is2D ? 0 : 37 },
        bodyB: { comp, spinRevDay: 1.7, tiltDeg: is2D ? 0 : 124 },
        is2D,
        thirdBody: 'none',
        particleCount: 400,
      });
      const st = PHYSICS.createInitialState(cfg);
      assert.equal(advanceToContact(PHYSICS, st), true);
      const ref = Ledger.snapshot(st, null, { includeThirdBody: false });
      PARTICLES.spawnFromContact(st, 400);
      const sp = Ledger.snapshot(st, PARTICLES);
      const d = Ledger.diff(ref, sp);
      const kTarget = CONSTANTS.COMPOSITIONS[comp].inertiaFactor;
      const relK = Math.abs(PARTICLES.spawnInertiaFactorA - kTarget) / kTarget;
      assert.ok(d.relP < 1e-5, `${comp} 2D=${is2D} relP=${d.relP}`);
      assert.ok(d.relLBary < 1e-4, `${comp} 2D=${is2D} relLBary=${d.relLBary}`);
      assert.ok(relK < 0.08, `${comp} 2D=${is2D} kDisc=${PARTICLES.spawnInertiaFactorA} vs ${kTarget}`);
      worstRelP = Math.max(worstRelP, d.relP);
      worstRelL = Math.max(worstRelL, d.relLBary);
      worstRelK = Math.max(worstRelK, relK);
    }
  }
  record(
    '2a. Spawn P/L/inertia (4 comps)',
    'rocky/icy/gas/iron, 3D & 2D, N=400',
    `relP=${fmt(worstRelP)}, relL=${fmt(worstRelL)}, relK=${fmt(worstRelK)}`,
    'relP<1e-5, relL<1e-4, relK<0.08',
    'PASS',
    '3x3 I_disc^-1 spin solve + power-law r'
  );

  // Explicit comparison on earth_theia & asteroid_earth (Phase 1 baseline: 7.94% & 27.2%)
  for (const key of ['earth_theia', 'asteroid_earth']) {
    resetParticleFlags(PARTICLES);
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, key, { particleCount: 400 }));
    assert.equal(advanceToContact(PHYSICS, st), true);
    const ref = Ledger.snapshot(st, null, { includeThirdBody: false });
    PARTICLES.spawnFromContact(st, 400);
    const d = Ledger.diff(ref, Ledger.snapshot(st, PARTICLES));
    assert.ok(d.relLBary < 1e-4, `${key} spawn relLBary=${d.relLBary}`);
    record(
      `2b. Spawn dL (${key})`,
      'N=400 vs 2-body contact lAB',
      `${fmt(d.relLBary * 100)}%`,
      '< 0.01% (Float32)',
      'PASS',
      key === 'earth_theia' ? 'Was 7.94%' : 'Was 27.2%'
    );
  }
});

// ============================================================================
// TEST 3: Web Worker vs CPU fallback bit-identical parity
// ============================================================================
test('3. Web Worker vs CPU fallback bit-identical parity', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const runMode = (useCpu) => {
    resetParticleFlags(PARTICLES);
    PARTICLES.workerFailed = useCpu;
    const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { particleCount: 400 }));
    assert.equal(advanceToContact(PHYSICS, st), true);
    PARTICLES.spawnFromContact(st, 400);
    const dtFrame = PARTICLES.sphPhaseDuration * 0.04;
    for (let f = 0; f < 5; f++) PARTICLES.step(st, dtFrame);
    if (!useCpu) assert.equal(PARTICLES.workerFailed, false);
    return {
      pos: PARTICLES.pos.slice(),
      vel: PARTICLES.vel.slice(),
      temp: PARTICLES.temp.slice(),
      u: PARTICLES.u.slice(),
      rho: PARTICLES.rho.slice(),
      radiated: PARTICLES.radiatedEnergy,
      clips: PARTICLES.clippedCount,
    };
  };
  const w = runMode(false);
  const c = runMode(true);
  let maxPos = 0, maxVel = 0, maxU = 0, maxRho = 0, maxT = 0;
  for (let i = 0; i < w.pos.length; i++) {
    maxPos = Math.max(maxPos, Math.abs(w.pos[i] - c.pos[i]));
    maxVel = Math.max(maxVel, Math.abs(w.vel[i] - c.vel[i]));
  }
  for (let i = 0; i < w.u.length; i++) {
    maxU = Math.max(maxU, Math.abs(w.u[i] - c.u[i]));
    maxRho = Math.max(maxRho, Math.abs(w.rho[i] - c.rho[i]));
    maxT = Math.max(maxT, Math.abs(w.temp[i] - c.temp[i]));
  }
  const dRad = Math.abs(w.radiated - c.radiated);
  assert.equal(maxPos, 0);
  assert.equal(maxVel, 0);
  assert.equal(maxU, 0);
  assert.equal(maxRho, 0);
  assert.equal(maxT, 0);
  assert.equal(dRad, 0);
  assert.equal(w.clips, c.clips);
  record(
    '3. Worker vs CPU parity',
    'earth_theia N=400, 5 frames',
    `dPos=${maxPos}, dVel=${maxVel}, dU=${maxU}, dRad=${dRad}`,
    '0 (bit-identical)',
    'PASS',
    'Shared closure-free _stepKernel'
  );
});

// ============================================================================
// TEST 4: Isolated self-gravitating planet conservation & hydrostatic boundness
// ============================================================================
test('4. Isolated planet conservation & hydrostatic boundness (zero cooling)', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  for (const comp of ['rocky', 'icy']) {
    resetParticleFlags(PARTICLES);
    PARTICLES.coolingEnabled = false;
    const M = CONSTANTS.M_EARTH;
    const R = CONSTANTS.R_EARTH;
    const rho0 = M / ((4 / 3) * Math.PI * R ** 3);
    const vEsc = Math.sqrt((2 * CONSTANTS.G * M) / R);
    const N = 400;
    const h = R * Math.cbrt(4 / N);
    const gSoft = Math.max(R * 0.38, h * 1.1);
    const kTarget = CONSTANTS.COMPOSITIONS[comp].inertiaFactor;
    const alpha = 0.5 * (2 / (3 * kTarget) - 1);
    const golden = Math.PI * (3 - Math.sqrt(5));
    const plastic = 0.7548776662466927;
    const mId = comp === 'rocky' ? 1 : 2;
    const cp = PARTICLES.EOS_CP[mId];

    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const mass = new Float32Array(N).fill(M / N);
    const temp = new Float32Array(N).fill(500);
    const u = new Float32Array(N).fill((500 - 240) * cp);
    const matId = new Uint8Array(N).fill(mId);
    const flags = new Uint8Array(N);
    const omega = (2 * Math.PI) / 86400;
    for (let k = 0; k < N; k++) {
      const s = ((k * plastic) % 1 + 0.5 / N) % 1;
      const r = Math.pow(Math.max(s, 1e-4), alpha) * R;
      const uLat = (k + 0.5) / N;
      const yUnit = 1 - 2 * uLat;
      const radXY = Math.sqrt(Math.max(0, 1 - yUnit * yUnit));
      const th = k * golden;
      const x = radXY * Math.cos(th) * r;
      const y = radXY * Math.sin(th) * r;
      const z = yUnit * r;
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      vel[k * 3] = -omega * y * 0.8 + omega * z * 0.6;
      vel[k * 3 + 1] = omega * x * 0.8;
      vel[k * 3 + 2] = -omega * x * 0.6;
    }

    const base = {
      count: N, hSmooth: h, gSoft, totalMass: M, rhoA: rho0, rhoB: rho0,
      rhoFloor: 0.03 * rho0, c0Base: vEsc * 0.85, gravityScale: 1,
      vMaxCap: vEsc * 20, coolTau: 0, is2D: false,
      mass: mass.buffer, matId: matId.buffer, flags: flags.buffer,
    };
    const r0 = PARTICLES._stepKernel(
      { ...base, substeps: 0, dt: 1, pos: pos.slice().buffer, vel: vel.slice().buffer, temp: temp.slice().buffer, u: u.slice().buffer },
      Float64Array, Float32Array, Int32Array, Uint8Array
    );
    const e0 = r0.kinetic + r0.potential + r0.coldElastic + r0.thermal;
    const scale0 = r0.kinetic + Math.abs(r0.potential) + r0.coldElastic + r0.thermal;
    const pl0 = computeMomentumAndL(pos, vel, mass);

    let curPos = pos.slice(), curVel = vel.slice(), curTemp = temp.slice(), curU = u.slice();
    const tDyn = Math.sqrt((R ** 3) / (CONSTANTS.G * M));
    let totalClips = 0, lastRes = r0;
    for (let f = 0; f < 15; f++) {
      lastRes = PARTICLES._stepKernel(
        { ...base, substeps: 6, dt: 0.25 * tDyn, pos: curPos.buffer, vel: curVel.buffer, temp: curTemp.buffer, u: curU.buffer },
        Float64Array, Float32Array, Int32Array, Uint8Array
      );
      curPos = new Float32Array(lastRes.pos);
      curVel = new Float32Array(lastRes.vel);
      curTemp = new Float32Array(lastRes.temp);
      curU = new Float32Array(lastRes.u);
      totalClips += lastRes.clippedCount;
    }
    const e1 = lastRes.kinetic + lastRes.potential + lastRes.coldElastic + lastRes.thermal;
    const relE = Math.abs(e1 - e0) / scale0;
    const pl1 = computeMomentumAndL(curPos, curVel, mass);
    const relP = Math.hypot(pl1.px - pl0.px, pl1.py - pl0.py, pl1.pz - pl0.pz) / Math.max(pl0.pScale, 1);
    const relL = Math.hypot(pl1.lx - pl0.lx, pl1.ly - pl0.ly, pl1.lz - pl0.lz) / Math.max(pl0.lMag, 1);

    let boundCount = 0;
    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const dist = Math.hypot(curPos[i3] - pl1.bx, curPos[i3 + 1] - pl1.by, curPos[i3 + 2] - pl1.bz);
      if (dist < 2.5 * R) boundCount++;
    }
    const boundPct = (boundCount / N) * 100;
    assert.equal(totalClips, 0);
    assert.ok(relP < 1e-4, `${comp} relP=${relP}`);
    assert.ok(relL < 1e-3, `${comp} relL=${relL}`);
    assert.ok(relE < 1e-2, `${comp} relE=${relE}`);
    assert.ok(boundPct >= 95, `${comp} boundPct=${boundPct}%`);
    record(
      `4. Isolated ${comp} planet`,
      'N=400, 3.75 t_dyn, cool=off',
      `relE=${fmt(relE)}, relL=${fmt(relL)}, bound=${fmt(boundPct, 4)}%`,
      'relE<1e-2, relL<1e-3, bound>=95%',
      'PASS',
      `clips=${totalClips}, relP=${fmt(relP)}`
    );
  }
});

// ============================================================================
// TEST 5: Pure-hydro (zero-gravity) shock heating & inviscid adiabatic expansion
// ============================================================================
test('5. Pure-hydro two-blob inelastic shock & inviscid adiabatic expansion', () => {
  const { PARTICLES } = lab;

  // Helper to seed a 3D cubic lattice sphere of ideal gas (no gravity, no cold pressure)
  const makeGasBlobs = (twoBlobs, vColl, uInit) => {
    const pts = [];
    const nSide = twoBlobs ? 6 : 7;
    const sp = 2.0e5;
    const rMax = (nSide * 0.5) * sp;
    for (let ix = 0; ix < nSide; ix++) {
      for (let iy = 0; iy < nSide; iy++) {
        for (let iz = 0; iz < nSide; iz++) {
          const x = (ix - (nSide - 1) / 2) * sp;
          const y = (iy - (nSide - 1) / 2) * sp;
          const z = (iz - (nSide - 1) / 2) * sp;
          if (Math.hypot(x, y, z) <= rMax) {
            if (twoBlobs) {
              pts.push([x - rMax * 0.95, y, z, +vColl, 0, 0]);
              pts.push([x + rMax * 0.95, y, z, -vColl, 0, 0]);
            } else {
              pts.push([x, y, z, 0, 0, 0]);
            }
          }
        }
      }
    }
    const N = pts.length;
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = pts[i][0]; pos[i * 3 + 1] = pts[i][1]; pos[i * 3 + 2] = pts[i][2];
      vel[i * 3] = pts[i][3]; vel[i * 3 + 1] = pts[i][4]; vel[i * 3 + 2] = pts[i][5];
    }
    const mp = 1e18;
    const mass = new Float32Array(N).fill(mp);
    const matId = new Uint8Array(N).fill(3); // gas: gamma = 1.4, cp = 13000
    const flags = new Uint8Array(N);
    const u = new Float32Array(N).fill(uInit);
    const temp = new Float32Array(N).fill(240 + uInit / 13000);
    return { N, pos, vel, mass, matId, flags, u, temp, h: sp * 1.35, totalMass: N * mp };
  };

  // 5a. Head-on two-blob viscous shock: K -> U_th
  const sh = makeGasBlobs(true, 1500, 5e5);
  const shBase = {
    count: sh.N, hSmooth: sh.h, gSoft: sh.h, totalMass: sh.totalMass,
    rhoA: 1000, rhoB: 1000, rhoFloor: 0, c0Base: 0, gravityScale: 0,
    alphaVisc: 1.0, betaVisc: 2.0, vMaxCap: 1e6, coolTau: 0, is2D: false,
    mass: sh.mass.buffer, matId: sh.matId.buffer, flags: sh.flags.buffer,
  };
  const sh0 = PARTICLES._stepKernel(
    { ...shBase, substeps: 0, dt: 1, pos: sh.pos.slice().buffer, vel: sh.vel.slice().buffer, temp: sh.temp.slice().buffer, u: sh.u.slice().buffer },
    Float64Array, Float32Array, Int32Array, Uint8Array
  );
  const sh1 = PARTICLES._stepKernel(
    { ...shBase, substeps: 12, dt: 300, pos: sh.pos.slice().buffer, vel: sh.vel.slice().buffer, temp: sh.temp.slice().buffer, u: sh.u.slice().buffer },
    Float64Array, Float32Array, Int32Array, Uint8Array
  );
  const dKsh = sh1.kinetic - sh0.kinetic;
  const dUsh = sh1.thermal - sh0.thermal;
  const e0sh = sh0.kinetic + sh0.thermal;
  const relEsh = Math.abs(dKsh + dUsh) / e0sh;
  assert.ok(dKsh < 0 && dUsh > 0, `Expected shock heating: dK=${dKsh}, dU=${dUsh}`);
  assert.ok(relEsh < 5e-3, `Shock energy err=${relEsh}`);
  record(
    '5a. Pure-hydro 2-blob shock',
    `N=${sh.N}, g=0, c0=0, alpha=1, beta=2`,
    `dK=${fmt(dKsh)}, dU=${fmt(dUsh)}, |dE|/E0=${fmt(relEsh)}`,
    'dK<0, dU>0, |dE|/E0<5e-3',
    'PASS',
    '1st+2nd law viscous conversion'
  );

  // 5b. Inviscid adiabatic expansion of pressurized gas blob: U_th -> K
  const ad = makeGasBlobs(false, 0, 5e6);
  const adBase = {
    count: ad.N, hSmooth: ad.h, gSoft: ad.h, totalMass: ad.totalMass,
    rhoA: 1000, rhoB: 1000, rhoFloor: 0, c0Base: 0, gravityScale: 0,
    alphaVisc: 0, betaVisc: 0, vMaxCap: 1e6, coolTau: 0, is2D: false,
    mass: ad.mass.buffer, matId: ad.matId.buffer, flags: ad.flags.buffer,
  };
  const ad0 = PARTICLES._stepKernel(
    { ...adBase, substeps: 0, dt: 1, pos: ad.pos.slice().buffer, vel: ad.vel.slice().buffer, temp: ad.temp.slice().buffer, u: ad.u.slice().buffer },
    Float64Array, Float32Array, Int32Array, Uint8Array
  );
  const ad1 = PARTICLES._stepKernel(
    { ...adBase, substeps: 12, dt: 180, pos: ad.pos.slice().buffer, vel: ad.vel.slice().buffer, temp: ad.temp.slice().buffer, u: ad.u.slice().buffer },
    Float64Array, Float32Array, Int32Array, Uint8Array
  );
  const dKad = ad1.kinetic - ad0.kinetic;
  const dUad = ad1.thermal - ad0.thermal;
  const relEad = Math.abs(dKad + dUad) / ad0.thermal;
  assert.ok(dKad > 0 && dUad < 0, `Expected adiabatic expansion: dK=${dKad}, dU=${dUad}`);
  assert.ok(relEad < 5e-3, `Adiabatic energy err=${relEad}`);
  assert.equal(ad1.clampedEnergyGain, 0);
  record(
    '5b. Pure-hydro adiabatic expansion',
    `N=${ad.N}, g=0, c0=0, inviscid`,
    `dK=${fmt(dKad)}, dU=${fmt(dUad)}, |dE|/E0=${fmt(relEad)}`,
    'dK>0, dU<0, |dE|/E0<5e-3',
    'PASS',
    `clampGain=${ad1.clampedEnergyGain}`
  );
});

// ============================================================================
// TEST 6: All 5 colliding presets (cooling off/on) + timestep convergence
// ============================================================================
test('6. All 5 colliding presets conservation, thermodynamics & dt convergence', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;
  const presets = ['earth_theia', 'asteroid_earth', 'mars_mars', 'comet_moon', 'hit_and_run'];

  for (const key of presets) {
    for (const coolOn of [false, true]) {
      resetParticleFlags(PARTICLES);
      PARTICLES.coolingEnabled = coolOn;
      const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, key, { particleCount: 400 }));
      assert.equal(advanceToContact(PHYSICS, st), true, `${key} must collide`);
      const refAB = Ledger.snapshot(st, null, { includeThirdBody: false });
      PARTICLES.spawnFromContact(st, 400);
      const spSnap = Ledger.snapshot(st, PARTICLES);
      const dtFrame = PARTICLES.sphPhaseDuration * 0.04;
      for (let f = 0; f < 10; f++) {
        PARTICLES.step(st, dtFrame);
        assert.equal(PARTICLES.workerFailed, false);
      }
      PARTICLES.classifySettlement(st);
      const postSnap = Ledger.snapshot(st, PARTICLES);
      const dPL = Ledger.diff(refAB, postSnap);
      const relE = (postSnap.energy.total - spSnap.energy.total) / spSnap.energy.scale;
      const dUth = postSnap.energy.thermal - spSnap.energy.thermal;
      let maxT = 0;
      for (let i = 0; i < PARTICLES.count; i++) if (PARTICLES.temp[i] > maxT) maxT = PARTICLES.temp[i];

      assert.ok(dPL.relP < 1e-5, `${key} cool=${coolOn} relP=${dPL.relP}`);
      assert.ok(dPL.relLBary < 1e-3, `${key} cool=${coolOn} relL=${dPL.relLBary}`);
      assert.ok(Math.abs(relE) < 2e-2, `${key} cool=${coolOn} relE=${relE} clips=${PARTICLES.clippedCount}`);
      if (!coolOn) {
        assert.ok(dUth > 0, `${key} adiabatic impact should heat (2nd law): dUth=${dUth}`);
        assert.equal(postSnap.energy.radiated, 0);
      } else {
        assert.ok(postSnap.energy.radiated > 0, `${key} radiative cooling should emit energy`);
      }
      assert.equal(PARTICLES.clippedCount, 0, `${key} cool=${coolOn} unexpected clips=${PARTICLES.clippedCount}`);
      assert.ok(Number.isFinite(maxT) && maxT > 240);
      record(
        `6a. ${key} (cool=${coolOn ? 'on' : 'off'})`,
        'N=400, 10 Worker frames',
        `dE=${fmt(relE * 100)}%, dL=${fmt(dPL.relLBary * 100)}%, Tmax=${fmt(maxT, 4)} K`,
        '|dE|<2%, dL<0.1%, clips=0',
        'PASS',
        coolOn
          ? `E_rad=${fmt(postSnap.energy.radiated)} J, clamp=${fmt(PARTICLES.clampedEnergyGain)}`
          : `dU_th=${fmt(dUth)} J, clamp=${fmt(PARTICLES.clampedEnergyGain)}`
      );
    }
  }

  // 6b. 2nd-order timestep convergence inside single Float64 kernel call (no Float32 round-trip noise)
  resetParticleFlags(PARTICLES);
  PARTICLES.coolingEnabled = false;
  const stC = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { particleCount: 400 }));
  assert.equal(advanceToContact(PHYSICS, stC), true);
  PARTICLES.spawnFromContact(stC, 400);
  // Step 1 frame into active shock compression first, then run dt-halving inside single Float64 call
  PARTICLES.step(stC, PARTICLES.dtStep * 4);
  const pSnap = PARTICLES.pos.slice();
  const vSnap = PARTICLES.vel.slice();
  const tSnap = PARTICLES.temp.slice();
  const uSnap = PARTICLES.u.slice();
  const baseC = {
    count: PARTICLES.count,
    hSmooth: PARTICLES.hSmooth,
    gSoft: PARTICLES.gSoft,
    totalMass: stC.bodyA.mass + stC.bodyB.mass,
    rhoA: PARTICLES.rhoA,
    rhoB: PARTICLES.rhoB,
    rhoFloor: PARTICLES.rhoFloor,
    c0Base: PARTICLES.c0Base,
    gravityScale: 1,
    vMaxCap: 1e7,
    coolTau: 0,
    is2D: false,
    disableCfl: true,
    mass: PARTICLES.mass.slice().buffer,
    matId: PARTICLES.matId.slice().buffer,
    flags: PARTICLES.flags.slice().buffer,
  };
  const rInit = PARTICLES._stepKernel(
    { ...baseC, substeps: 0, dt: 1, pos: pSnap.slice().buffer, vel: vSnap.slice().buffer, temp: tSnap.slice().buffer, u: uSnap.slice().buffer },
    Float64Array, Float32Array, Int32Array, Uint8Array
  );
  const eInit = rInit.kinetic + rInit.potential + rInit.coldElastic + rInit.thermal;
  const sInit = rInit.kinetic + Math.abs(rInit.potential) + rInit.coldElastic + rInit.thermal;
  const TWin = 40; // 40 s window at active shock
  const errs = [];
  for (const nSub of [2, 4, 8]) {
    const r = PARTICLES._stepKernel(
      { ...baseC, substeps: nSub, dt: TWin, pos: pSnap.slice().buffer, vel: vSnap.slice().buffer, temp: tSnap.slice().buffer, u: uSnap.slice().buffer },
      Float64Array, Float32Array, Int32Array, Uint8Array
    );
    const eEnd = r.kinetic + r.potential + r.coldElastic + r.thermal;
    errs.push({ nSub, err: Math.abs(eEnd - eInit) / sInit });
  }
  const p1 = Math.log2(errs[0].err / errs[1].err);
  const p2 = Math.log2(errs[1].err / errs[2].err);
  assert.ok(errs[2].err < errs[1].err && errs[1].err < errs[0].err, `Energy error must shrink with dt: ${JSON.stringify(errs)}`);
  assert.ok(p2 >= 1.5 && p2 <= 2.5, `Expected ~2nd-order SPH convergence p2 in [1.5, 2.5], got ${p2}`);
  record(
    '6b. SPH energy dt convergence',
    'earth_theia N=400, 40s, nSub=2,4,8',
    `e=${errs.map((x) => fmt(x.err)).join(', ')} (p1=${fmt(p1, 3)}, p2=${fmt(p2, 3)})`,
    'monotone, p2 in [1.5, 2.5]',
    'PASS',
    'Float64 internal, disableCfl=true'
  );
});

// ============================================================================
// TEST 7: Large-N Barnes-Hut octree regime (N = 1500)
// ============================================================================
test('7. Large-N Barnes-Hut octree regime (N = 1500)', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;
  resetParticleFlags(PARTICLES);
  const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { particleCount: 1500 }));
  assert.equal(advanceToContact(PHYSICS, st), true);
  const refAB = Ledger.snapshot(st, null, { includeThirdBody: false });
  PARTICLES.spawnFromContact(st, 1500);
  assert.equal(PARTICLES.gravityModel, 'barnes_hut_octree');
  const spSnap = Ledger.snapshot(st, PARTICLES);
  const t0 = Date.now();
  // Step 8 representative SPH frames (250 s each = 2000 s post-contact) in the tree regime
  const dtFrame = Math.min(PARTICLES.sphPhaseDuration * 0.04, 250);
  for (let f = 0; f < 8; f++) {
    PARTICLES.step(st, dtFrame);
    assert.equal(PARTICLES.workerFailed, false);
  }
  const elapsedMs = Date.now() - t0;
  const postSnap = Ledger.snapshot(st, PARTICLES);
  const dPL = Ledger.diff(refAB, postSnap);
  const relE = (postSnap.energy.total - spSnap.energy.total) / spSnap.energy.scale;
  assert.equal(postSnap.energy.potentialModel, 'barnes_hut_octree');
  assert.ok(dPL.relP < 1e-5, `N=1500 relP=${dPL.relP}`);
  assert.ok(dPL.relLBary < 1e-3, `N=1500 relL=${dPL.relLBary}`);
  assert.ok(Math.abs(relE) < 2e-2, `N=1500 relE=${relE}`);
  assert.equal(PARTICLES.clippedCount, 0);
  record(
    '7. Large-N Barnes-Hut regime',
    'earth_theia N=1500, 8 frames',
    `dE=${fmt(relE * 100)}%, dL=${fmt(dPL.relLBary * 100)}%, ${elapsedMs} ms`,
    '|dE|<2%, dL<0.1%, O(N log N) tree',
    'PASS',
    `relP=${fmt(dPL.relP)}, clips=0`
  );
});

// ============================================================================
// TEST 8: downsample(), full-array NaN rejection & vMaxCap loss accounting
// ============================================================================
test('8. downsample() conservation, ensureWorker full NaN scan & vMaxCap tracking', () => {
  const { CONSTANTS, PHYSICS, PARTICLES } = lab;
  const Ledger = PHYSICS.ConservationLedger;

  // 8a. downsample(1501 -> 400) across DIRECT_GRAV_MAX_N boundary after stepping
  resetParticleFlags(PARTICLES);
  PARTICLES.workerFailed = true;
  const st = PHYSICS.createInitialState(presetConfig(CONSTANTS, 'earth_theia', { particleCount: 1501 }));
  assert.equal(advanceToContact(PHYSICS, st), true);
  PARTICLES.spawnFromContact(st, 1501);
  assert.equal(PARTICLES.gravityModel, 'barnes_hut_octree');
  for (let f = 0; f < 3; f++) PARTICLES.step(st, PARTICLES.dtStep * 2);
  const before = Ledger.snapshot(st, PARTICLES);
  PARTICLES.downsample(400);
  const after = Ledger.snapshot(st, PARTICLES);
  assert.equal(PARTICLES.count, 400);
  assert.equal(PARTICLES.gravityModel, 'pairwise_plummer');
  assert.equal(PARTICLES.downsampled, true);
  assert.equal(PARTICLES.u.length, 400);
  assert.equal(PARTICLES.rho.length, 400);
  const d = Ledger.diff(before, after);
  assert.ok(after.mass.relLost < 1e-6, `downsample relLost=${after.mass.relLost}`);
  assert.ok(d.relP < 1e-5, `downsample relP=${d.relP}`);
  // Subsequent energy drift measured relative to post-downsample spawnEnergy reference
  const stats = PARTICLES.classifySettlement(st);
  assert.ok(Math.abs(stats.energyErrorPct) < 1e-4);
  record(
    '8a. downsample(1501 -> 400)',
    'Stepped earth_theia, regime switch',
    `relM=${fmt(after.mass.relLost)}, relP=${fmt(d.relP)}, diag dL=${fmt(d.relLBary * 100)}%`,
    'relM<1e-6, relP<1e-5, switch ok',
    'PASS',
    'L/E not invariant under subsampling'
  );

  // 8b. ensureWorker full-array NaN/Inf rejection at index i = 250 (not index 0)
  resetParticleFlags(PARTICLES);
  PARTICLES.spawnFromContact(st, 400);
  const origPos0 = PARTICLES.pos[0];
  const origPos750 = PARTICLES.pos[750];
  const baseMsg = () => ({
    runId: PARTICLES.runId,
    pos: PARTICLES.pos.slice().buffer,
    vel: PARTICLES.vel.slice().buffer,
    temp: PARTICLES.temp.slice().buffer,
    u: PARTICLES.u.slice().buffer,
    rho: PARTICLES.rho.slice().buffer,
    h: PARTICLES.h.slice().buffer,
    alphaV: PARTICLES.alphaV.slice().buffer,
    vaporFrac: PARTICLES.vaporFrac.slice().buffer,
    radiatedEnergy: 100,
  });
  const corruptions = [
    (m) => { const a = new Float32Array(m.pos); a[0] = 9.99e9; a[250 * 3 + 1] = NaN; },
    (m) => { const a = new Float32Array(m.vel); a[250 * 3 + 2] = Infinity; },
    (m) => { const a = new Float32Array(m.temp); a[250] = NaN; },
    (m) => { const a = new Float32Array(m.u); a[250] = -1; },
    (m) => { const a = new Float32Array(m.rho); a[250] = NaN; },
    (m) => { const a = new Float32Array(m.h); a[250] = 0; },
    (m) => { const a = new Float32Array(m.alphaV); a[250] = -0.1; },
    (m) => { const a = new Float32Array(m.vaporFrac); a[250] = NaN; },
    (m) => { m.radiatedEnergy = NaN; },
  ];
  for (let k = 0; k < corruptions.length; k++) {
    const m = baseMsg();
    corruptions[k](m);
    PARTICLES.worker.onmessage({ data: m });
    assert.equal(PARTICLES.rejectedFrames, k + 1, `Corruption ${k} must be rejected`);
    assert.equal(PARTICLES.pos[0], origPos0, `Corruption ${k} must not overwrite pos[0]`);
    assert.equal(PARTICLES.pos[750], origPos750, `Corruption ${k} must not overwrite pos[750]`);
  }
  record(
    '8b. Full-array NaN/Inf rejection',
    '9 bad frames at i=250 (pos/vel/T/u/rho/h/alphaV/vapor/rad)',
    `rejected=${PARTICLES.rejectedFrames}/9`,
    '9/9 rejected, state untouched',
    'PASS',
    'Fixes old index-0-only check'
  );

  // 8c. vMaxCap velocity clipping & energy loss accounting
  const pos2 = new Float32Array([-1e7, 0, 0, 1e7, 0, 0]);
  const vel2 = new Float32Array([1e4, 0, 0, -1e4, 0, 0]);
  const mass2 = new Float32Array([1e20, 1e20]);
  const temp2 = new Float32Array([300, 300]);
  const u2 = new Float32Array([6e4, 6e4]);
  const mat2 = new Uint8Array([1, 1]);
  const fl2 = new Uint8Array([0, 1]);
  const resClip = PARTICLES._stepKernel({
    count: 2, substeps: 1, dt: 1, hSmooth: 1e5, gSoft: 1e5, totalMass: 2e20,
    rhoA: 3000, rhoB: 3000, rhoFloor: 0, c0Base: 0, gravityScale: 0,
    vMaxCap: 5e3, coolTau: 0, is2D: false,
    pos: pos2.buffer, vel: vel2.buffer, mass: mass2.buffer,
    temp: temp2.buffer, u: u2.buffer, matId: mat2.buffer, flags: fl2.buffer,
  }, Float64Array, Float32Array, Int32Array, Uint8Array);
  const expectedLoss = 2 * 0.5 * 1e20 * (1e4 ** 2 - 5e3 ** 2);
  const lossRel = Math.abs(resClip.clippedEnergyLoss - expectedLoss) / expectedLoss;
  assert.equal(resClip.clippedCount, 2);
  assert.ok(lossRel < 1e-6, `clippedEnergyLoss rel=${lossRel}`);
  record(
    '8c. vMaxCap loss accounting',
    '2 free particles, 10 -> 5 km/s cap',
    `clips=${resClip.clippedCount}, lossRel=${fmt(lossRel)}`,
    'clips=2, lossRel<1e-6',
    'PASS',
    'Exact 0.5*m*(v^2 - vCap^2)'
  );
  resetParticleFlags(PARTICLES);
});

after(() => {
  lab.PARTICLES.terminateWorker();
  console.log('\n=== PHASE 3 PARTICLE SPH RESULTS ===');
  console.log('| Test | Scope | Measured | Acceptance Threshold | Status | Notes |');
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const r of RESULTS) {
    console.log(`| ${r.name} | ${r.scope} | ${r.measured} | ${r.threshold} | ${r.status} | ${r.notes} |`);
  }
});
