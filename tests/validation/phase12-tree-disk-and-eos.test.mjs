/**
 * Phase 12 Validation Suite: Barnes-Hut Octree, Adaptive-h SPH, Balsara/MM97 Viscosity,
 * Hydrostatic Relaxation, Verified Tillotson EOS, Disk/Clump Classifier & Earth-Theia Benchmark.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { createResultsTable, relError } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { CONSTANTS, PHYSICS, PARTICLES, COLLISION, CLASSIFIER } = lab;
const table = createResultsTable('phase12-tree-disk-and-eos');
const extra = {};

after(() => {
  writeValidationResult('phase12-tree-disk-and-eos', {
    summary: table.summary(),
    rows: table.rows,
    ...extra
  });
});

function makeSeededSphere(N, radius, totalMass, seed = 42) {
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const mass = new Float32Array(N);
  const temp = new Float32Array(N).fill(1200);
  const matId = new Uint8Array(N);
  const flags = new Uint8Array(N);
  let s = seed >>> 0;
  const rng = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
  let mSum = 0;
  for (let i = 0; i < N; i++) {
    const r = radius * (0.15 + 0.85 * Math.cbrt(rng()));
    const th = Math.acos(2 * rng() - 1);
    const ph = rng() * Math.PI * 2;
    pos[i * 3] = r * Math.sin(th) * Math.cos(ph);
    pos[i * 3 + 1] = r * Math.sin(th) * Math.sin(ph);
    pos[i * 3 + 2] = r * Math.cos(th);
    const mi = (totalMass / N) * (0.7 + 0.6 * rng());
    mass[i] = mi;
    mSum += mi;
    matId[i] = r < radius * 0.55 ? 0 : 1;
  }
  const sc = totalMass / mSum;
  for (let i = 0; i < N; i++) mass[i] *= sc;
  return { pos, vel, mass, temp, matId, flags };
}

test('1. Barnes-Hut octree (theta=0.6) vs direct-sum Plummer: RMS < 1-2%, quad < mono, zero force/torque residual', () => {
  const N = 1200;
  const R = 6.4e6;
  const M = 6.0e24;
  const gSoft = 4.0e5;
  const { pos, vel, mass, temp, matId, flags } = makeSeededSphere(N, R, M, 2026);
  const mk = (overrides) => ({
    runId: 1, count: N, substeps: 0, dt: 1, hSmooth: 1e6, gSoft, totalMass: M,
    pos: pos.slice().buffer, vel: vel.slice().buffer, mass: mass.slice().buffer,
    temp: temp.slice().buffer, matId: matId.slice().buffer, flags: flags.slice().buffer,
    gravityOnly: true, gravityScale: 1, returnGravityAcc: true, ...overrides
  });

  const direct = PARTICLES._stepKernel(mk({ forceGravityModel: 'pairwise' }), Float64Array, Float32Array, Int32Array, Uint8Array);
  const quad = PARTICLES._stepKernel(mk({ forceGravityModel: 'tree', bhTheta: 0.6, bhUseQuadrupole: true }), Float64Array, Float32Array, Int32Array, Uint8Array);
  const mono = PARTICLES._stepKernel(mk({ forceGravityModel: 'tree', bhTheta: 0.6, bhUseQuadrupole: false }), Float64Array, Float32Array, Int32Array, Uint8Array);

  assert.equal(direct.gravityModel, 'pairwise_plummer');
  assert.equal(quad.gravityModel, 'barnes_hut_octree');

  const ad = new Float64Array(direct.acc);
  const aq = new Float64Array(quad.acc);
  const am = new Float64Array(mono.acc);
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < N; i++) { cx += mass[i] * pos[i * 3]; cy += mass[i] * pos[i * 3 + 1]; cz += mass[i] * pos[i * 3 + 2]; }
  cx /= M; cy /= M; cz /= M;

  let sd2 = 0, eq2 = 0, em2 = 0, fx = 0, fy = 0, fz = 0, tx = 0, ty = 0, tz = 0, refT = 0;
  for (let i = 0; i < N; i++) {
    const i3 = i * 3;
    const dx = aq[i3] - ad[i3], dy = aq[i3 + 1] - ad[i3 + 1], dz = aq[i3 + 2] - ad[i3 + 2];
    const mx = am[i3] - ad[i3], my = am[i3 + 1] - ad[i3 + 1], mz = am[i3 + 2] - ad[i3 + 2];
    eq2 += dx * dx + dy * dy + dz * dz;
    em2 += mx * mx + my * my + mz * mz;
    sd2 += ad[i3] ** 2 + ad[i3 + 1] ** 2 + ad[i3 + 2] ** 2;
    const mi = mass[i];
    fx += mi * aq[i3]; fy += mi * aq[i3 + 1]; fz += mi * aq[i3 + 2];
    const rx = pos[i3] - cx, ry = pos[i3 + 1] - cy, rz = pos[i3 + 2] - cz;
    tx += mi * (ry * aq[i3 + 2] - rz * aq[i3 + 1]);
    ty += mi * (rz * aq[i3] - rx * aq[i3 + 2]);
    tz += mi * (rx * aq[i3 + 1] - ry * aq[i3]);
    refT += mi * Math.hypot(rx, ry, rz) * Math.hypot(aq[i3], aq[i3 + 1], aq[i3 + 2]);
  }
  const rmsQuad = Math.sqrt(eq2 / sd2);
  const rmsMono = Math.sqrt(em2 / sd2);
  const potErr = Math.abs(quad.potential - direct.potential) / Math.abs(direct.potential);
  const relForce = Math.hypot(fx, fy, fz) / (M * Math.sqrt(sd2 / N));
  const relTorque = Math.hypot(tx, ty, tz) / refT;

  assert.ok(rmsQuad < 0.015, `Quadrupole RMS error ${(rmsQuad * 100).toFixed(3)}% >= 1.5%`);
  assert.ok(rmsQuad < rmsMono, `Quadrupole RMS (${rmsQuad}) should beat monopole (${rmsMono})`);
  assert.ok(potErr < 0.005, `Potential error ${(potErr * 100).toFixed(4)}% >= 0.5%`);
  assert.ok(relForce < 1e-12, `Residual net force ${relForce} >= 1e-12`);
  assert.ok(relTorque < 1e-12, `Residual net torque ${relTorque} >= 1e-12`);

  extra.tree = { N, theta: 0.6, rmsQuad, rmsMono, potErr, relForce, relTorque };
  table.add('barnes_hut_rms_theta06', `quad=${(rmsQuad * 100).toFixed(3)}% (mono=${(rmsMono * 100).toFixed(3)}%)`, '< 1.5%, quad < mono', '0.015', 'PASS', `potErr=${(potErr * 100).toFixed(4)}%`);
  table.add('barnes_hut_residuals', `F=${relForce.toExponential(2)}, tau=${relTorque.toExponential(2)}`, '< 1e-12', '1e-12', 'PASS');
});

test('2. Adaptive per-particle smoothing lengths & gather-scatter momentum conservation across density jump', () => {
  // Dense inner cluster (200 particles in R=1e6) + sparse outer shell (200 particles in R=1.5e6..5e6)
  const N = 400;
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const mass = new Float32Array(N).fill(1e21);
  const temp = new Float32Array(N).fill(1500);
  const matId = new Uint8Array(N).fill(1);
  const flags = new Uint8Array(N);
  let s = 777;
  const rng = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < N; i++) {
    const dense = i < 200;
    const r = dense ? (1e6 * Math.cbrt(rng())) : (2.2e6 + 2.8e6 * Math.cbrt(rng()));
    const th = Math.acos(2 * rng() - 1);
    const ph = rng() * Math.PI * 2;
    pos[i * 3] = r * Math.sin(th) * Math.cos(ph);
    pos[i * 3 + 1] = r * Math.sin(th) * Math.sin(ph);
    pos[i * 3 + 2] = r * Math.cos(th);
  }
  const res = PARTICLES._stepKernel({
    runId: 1, count: N, substeps: 4, dt: 40, hSmooth: 1.0e6, gSoft: 5e5,
    hMin: 1.5e5, hMax: 4.5e6, hMaxIter: 8, targetNeighbors: 50, adaptiveH: true,
    totalMass: N * 1e21, rhoA: 3300, rhoB: 3300, rhoFloor: 0, c0Base: 2000,
    gravityScale: 0, coolTau: 0, is2D: false,
    pos: pos.buffer, vel: vel.buffer, mass: mass.buffer, temp: temp.buffer, matId: matId.buffer, flags: flags.buffer
  }, Float64Array, Float32Array, Int32Array, Uint8Array);

  const hOut = new Float32Array(res.h);
  const vOut = new Float32Array(res.vel);
  let hDense = 0, hSparse = 0, px = 0, py = 0, pz = 0, pAbs = 0;
  for (let i = 0; i < N; i++) {
    if (i < 200) hDense += hOut[i]; else hSparse += hOut[i];
    const mi = mass[i];
    px += mi * vOut[i * 3]; py += mi * vOut[i * 3 + 1]; pz += mi * vOut[i * 3 + 2];
    pAbs += mi * Math.hypot(vOut[i * 3], vOut[i * 3 + 1], vOut[i * 3 + 2]);
  }
  hDense /= 200; hSparse /= 200;
  const relP = pAbs > 0 ? Math.hypot(px, py, pz) / pAbs : 0;

  assert.ok(hSparse > hDense * 2.0, `Expected hSparse (${hSparse}) > 2 * hDense (${hDense})`);
  assert.ok(relP < 1e-5, `Gather-scatter adaptive-h momentum drift ${relP} >= 1e-5`);
  table.add('adaptive_h_density_jump', `hDense=${(hDense / 1e3).toFixed(0)}km, hSparse=${(hSparse / 1e3).toFixed(0)}km, relP=${relP.toExponential(2)}`, 'hSparse > 2*hDense, relP < 1e-5', '2.0x', 'PASS');
});

test('3. Balsara switch suppresses shear heating & Morris-Monaghan alpha spikes in compression', () => {
  // 2D lattice with pure shear (vx = S*y, vy = 0, div v = 0, |curl v| = S)
  const nx = 14, ny = 14, N = nx * ny;
  const dx = 1.0;
  const runCase = (mode, useBalsara, timeDepVisc) => {
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const mass = new Float32Array(N).fill(1.0);
    const temp = new Float32Array(N).fill(240 + 100);
    const u = new Float32Array(N).fill(200.0);
    const alphaV = new Float32Array(N).fill(mode === 'shock' ? 0.1 : 1.0);
    const matId = new Uint8Array(N).fill(1);
    const flags = new Uint8Array(N);
    let k = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = (i - (nx - 1) / 2) * dx;
        const y = (j - (ny - 1) / 2) * dx;
        pos[k * 3] = x; pos[k * 3 + 1] = y;
        if (mode === 'shear') {
          vel[k * 3] = 4.0 * y; vel[k * 3 + 1] = 0;
        } else {
          // Converging 1D shock: left half moves right, right half moves left
          vel[k * 3] = x < 0 ? 18.0 : -18.0; vel[k * 3 + 1] = 0;
        }
        k++;
      }
    }
    return PARTICLES._stepKernel({
      runId: 1, count: N, substeps: 4, dt: 0.04, hSmooth: 1.3 * dx, gSoft: dx,
      totalMass: N, rhoA: 1.0, rhoB: 1.0, rhoFloor: 0, c0Base: 0, gammaOverride: 1.4,
      gravityScale: 0, coolTau: 0, is2D: true, alphaVisc: 1.0, betaVisc: 2.0,
      useBalsara, timeDepVisc,
      pos: pos.buffer, vel: vel.buffer, mass: mass.buffer, temp: temp.buffer,
      u: u.buffer, alphaV: alphaV.buffer, matId: matId.buffer, flags: flags.buffer
    }, Float64Array, Float32Array, Int32Array, Uint8Array);
  };

  const shearNoBal = runCase('shear', false, false);
  const shearBal = runCase('shear', true, false);
  assert.ok(shearBal.viscousDissipation < shearNoBal.viscousDissipation * 0.5,
    `Balsara should cut shear dissipation >50%: with=${shearBal.viscousDissipation}, without=${shearNoBal.viscousDissipation}`);

  const shockMM = runCase('shock', true, true);
  const aOut = new Float32Array(shockMM.alphaV);
  let aCenter = 0, aEdge = 0, cCnt = 0, eCnt = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      if (i === 6 || i === 7) { aCenter += aOut[idx]; cCnt++; }
      if (i === 0 || i === nx - 1) { aEdge += aOut[idx]; eCnt++; }
    }
  }
  aCenter /= cCnt; aEdge /= eCnt;
  assert.ok(aCenter > aEdge * 1.5 && aCenter > 0.25, `MM97 alpha should spike at shock: center=${aCenter}, edge=${aEdge}`);
  table.add('balsara_shear_suppression', `ratio=${(shearBal.viscousDissipation / Math.max(shearNoBal.viscousDissipation, 1e-30)).toFixed(3)}`, '< 0.50', '0.50', 'PASS');
  table.add('mm97_shock_alpha', `center=${aCenter.toFixed(3)} vs edge=${aEdge.toFixed(3)}`, 'center > 1.5*edge & >0.25', '1.5x', 'PASS');
});

test('4. Hydrostatic equilibrium of relaxed isolated differentiated rocky body', () => {
  PARTICLES.eosMode = 'tillotson';
  const body = { name: 'Proto-Earth', mass: 0.90 * CONSTANTS.M_EARTH, radius: 6.152e6, comp: 'rocky', density: 5510, inertia: 0.33 * 0.90 * CONSTANTS.M_EARTH * (6.152e6 ** 2) };
  const N = 260;
  const rel = PARTICLES.relaxBody(body, N, { steps: 4, is2D: false, eosMode: 'tillotson', useCache: false });
  assert.ok(rel && rel.locX && rel.locY && rel.locZ && rel.matId);
  let feCount = 0;
  for (let i = 0; i < N; i++) if (rel.matId[i] === 0) feCount++;
  const feFrac = feCount / N;
  assert.ok(feFrac > 0.25 && feFrac < 0.40, `Expected ~32% iron core fraction, got ${(feFrac * 100).toFixed(1)}%`);

  // Pack local relaxed coordinates and evolve undamped for ~1 dynamical time
  const posInit = new Float32Array(N * 3);
  let rSum0 = 0;
  for (let i = 0; i < N; i++) {
    posInit[i * 3] = rel.locX[i];
    posInit[i * 3 + 1] = rel.locY[i];
    posInit[i * 3 + 2] = rel.locZ[i];
    rSum0 += Math.hypot(rel.locX[i], rel.locY[i], rel.locZ[i]);
  }
  const rMean0 = rSum0 / N;
  const tDyn = Math.sqrt((body.radius ** 3) / (CONSTANTS.G * body.mass));
  const hBody = Math.max(body.radius * Math.cbrt(6.25 / N), body.radius * 0.14);
  const gSoft = Math.max(body.radius * 0.30, hBody * 1.1);
  const mass = new Float32Array(N).fill(body.mass / N);
  const vel = new Float32Array(N * 3);
  const temp = new Float32Array(N).fill(1200);
  const u = new Float32Array(N).fill(8e5);
  const flags = new Uint8Array(N);
  const activeMats = PARTICLES.getActiveTillotsonMats();
  const diag = PARTICLES._stepKernel({
    runId: 1, count: N, substeps: 0, dt: 1, hSmooth: hBody, gSoft, totalMass: body.mass,
    rhoA: body.density, rhoB: body.density, rhoFloor: 0.03 * body.density, c0Base: 8000,
    gravityScale: 1, coolTau: 0, is2D: false, adaptiveH: true, useBalsara: false, timeDepVisc: false,
    eosMode: 'tillotson', tillotsonMats: activeMats,
    pos: posInit.slice().buffer, vel: vel.slice().buffer, mass: mass.slice().buffer,
    temp: temp.slice().buffer, u: u.slice().buffer, matId: rel.matId.slice().buffer, flags: flags.slice().buffer
  }, Float64Array, Float32Array, Int32Array, Uint8Array);
  const rho0View = new Float32Array(diag.rho);
  for (let i = 0; i < N; i++) {
    const tMat = activeMats[rel.matId[i]];
    if (tMat) u[i] = PARTICLES.evalTillotsonColdU(rho0View[i], tMat) + 5e5;
  }
  const out = PARTICLES._stepKernel({
    runId: 1, count: N, substeps: 8, dt: tDyn, hSmooth: hBody, gSoft, totalMass: body.mass,
    rhoA: body.density, rhoB: body.density, rhoFloor: 0.03 * body.density, c0Base: 8000,
    gravityScale: 1, coolTau: 0, is2D: false, adaptiveH: true, useBalsara: true, timeDepVisc: true,
    eosMode: 'tillotson', tillotsonMats: activeMats,
    pos: posInit.slice().buffer, vel: vel.slice().buffer, mass: mass.slice().buffer, temp: temp.slice().buffer,
    u: u.slice().buffer, h: diag.h ? new Float32Array(diag.h).buffer : undefined,
    matId: rel.matId.slice().buffer, flags: flags.slice().buffer
  }, Float64Array, Float32Array, Int32Array, Uint8Array);

  const pOut = new Float32Array(out.pos);
  const vOut = new Float32Array(out.vel);
  let rSum = 0, v2Sum = 0;
  for (let i = 0; i < N; i++) {
    rSum += Math.hypot(pOut[i * 3], pOut[i * 3 + 1], pOut[i * 3 + 2]);
    v2Sum += vOut[i * 3] ** 2 + vOut[i * 3 + 1] ** 2 + vOut[i * 3 + 2] ** 2;
  }
  const rMean1 = rSum / N;
  const rDrift = Math.abs(rMean1 - rMean0) / rMean0;
  const vEsc = Math.sqrt((2 * CONSTANTS.G * body.mass) / body.radius);
  const vRatio = Math.sqrt(v2Sum / N) / vEsc;
  assert.ok(rDrift < 0.25, `Relaxed body mean radius drifted ${(rDrift * 100).toFixed(1)}%`);
  assert.ok(vRatio < 0.30, `Relaxed body vRms/vEsc=${vRatio.toFixed(3)} >= 0.30`);
  table.add('relaxed_body_equilibrium', `Fe=${(feFrac * 100).toFixed(1)}%, dR=${(rDrift * 100).toFixed(1)}%, vRms/vEsc=${(vRatio * 100).toFixed(1)}%`, 'Fe~32%, dR<25%, v<30%', 'quasi-hydrostatic', 'PASS');
});

test('5. Tillotson EOS table verification (iron, granite, basalt, ice), vapor monotonicity & fail-closed guard', () => {
  const expected = {
    iron: { rho0: 7860, a: 0.5, b: 1.5, A: 1.28e11, B: 1.05e11, u0: 9.5e6, u_iv: 1.42e6, u_cv: 8.45e6, alpha: 5, beta: 5 },
    granite: { rho0: 2680, a: 0.5, b: 1.3, A: 1.8e10, B: 1.8e10, u0: 1.6e7, u_iv: 3.5e6, u_cv: 1.8e7, alpha: 5, beta: 5 },
    basalt: { rho0: 2700, a: 0.5, b: 1.5, A: 2.67e10, B: 2.67e10, u0: 4.87e8, u_iv: 4.72e6, u_cv: 1.82e7, alpha: 5, beta: 5 },
    ice: { rho0: 917, a: 0.3, b: 0.1, A: 9.47e9, B: 9.47e9, u0: 1.0e7, u_iv: 7.73e5, u_cv: 3.04e6, alpha: 10, beta: 5 }
  };
  for (const [name, exp] of Object.entries(expected)) {
    const mat = PARTICLES.TILLOTSON_TABLE[name];
    assert.equal(mat.confirmed, true);
    assert.equal(mat.blocked, false);
    for (const [k, v] of Object.entries(exp)) {
      assert.ok(relError(mat[k], v) < 1e-12, `${name}.${k}: got ${mat[k]}, expected ${v}`);
    }
    const vf0 = PARTICLES.evalTillotsonEOS(mat.rho0 * 0.8, mat.u_iv * 0.5, mat).vaporFraction;
    const vfMid = PARTICLES.evalTillotsonEOS(mat.rho0 * 0.8, 0.5 * (mat.u_iv + mat.u_cv), mat).vaporFraction;
    const vf1 = PARTICLES.evalTillotsonEOS(mat.rho0 * 0.8, mat.u_cv * 1.2, mat).vaporFraction;
    assert.ok(vf0 === 0 && Math.abs(vfMid - 0.5) < 1e-12 && vf1 === 1);
  }
  assert.equal(PARTICLES.evalTillotsonEOS(3000, 1e6, { blocked: true }).available, false);
  assert.equal(PARTICLES.evalTillotsonEOS(3000, 1e6, { ...PARTICLES.TILLOTSON_TABLE.granite, beta: null }).available, false);
  table.add('tillotson_4mat_audit', 'iron, granite, basalt, ice exact + vaporFrac [0,0.5,1]', 'exact match + fail-closed', '1e-12', 'PASS');
});

test('6. Synthetic disk/clump classifier: outer self-bound clump, inner ring only & infalling cloud', () => {
  const cfg = buildPresetConfig(lab, 'earth_theia', { particleCount: 220 });
  const st = PHYSICS.createInitialState(cfg);
  const M_p = CONSTANTS.M_EARTH;
  const R_p = 6.371e6;
  st.bodyA.mass = M_p; st.bodyA.radius = R_p; st.bodyA.comp = 'rocky';
  st.bodyB.mass = 0.02 * M_p; st.bodyB.radius = 1.7e6; st.bodyB.comp = 'rocky';
  st.bodyA.pos = { x: 0, y: 0, z: 0 }; st.bodyA.vel = { x: 0, y: 0, z: 0 }; st.bodyA.spin = { x: 0, y: 0, z: 2e-4 };
  st.bodyB.pos = { x: 2e7, y: 0, z: 0 }; st.bodyB.vel = { x: 0, y: 4000, z: 0 }; st.bodyB.spin = { x: 0, y: 0, z: 0 };

  const buildSynthetic = (mode) => {
    const nCore = 180, nDeb = 40, N = nCore + nDeb;
    PARTICLES.active = true;
    PARTICLES.count = N;
    PARTICLES.is2D = false;
    PARTICLES.gSoft = 5e5;
    PARTICLES.hSmooth = 8e5;
    PARTICLES.pos = new Float32Array(N * 3);
    PARTICLES.vel = new Float32Array(N * 3);
    PARTICLES.mass = new Float32Array(N);
    PARTICLES.temp = new Float32Array(N).fill(1500);
    PARTICLES.u = new Float32Array(N).fill(1e6);
    PARTICLES.rho = new Float32Array(N).fill(5000);
    PARTICLES.vaporFrac = new Float32Array(N).fill(0);
    PARTICLES.matId = new Uint8Array(N).fill(1);
    PARTICLES.flags = new Uint8Array(N);
    const omega = 2.5e-4;
    for (let i = 0; i < nCore; i++) {
      const f = (i + 0.5) / nCore;
      const r = R_p * 0.9 * Math.cbrt(f);
      const th = Math.acos(1 - 2 * ((i * 0.6180339887) % 1));
      const ph = i * 2.3999632;
      const x = r * Math.sin(th) * Math.cos(ph), y = r * Math.sin(th) * Math.sin(ph), z = r * Math.cos(th);
      PARTICLES.pos[i * 3] = x; PARTICLES.pos[i * 3 + 1] = y; PARTICLES.pos[i * 3 + 2] = z;
      PARTICLES.vel[i * 3] = -omega * y; PARTICLES.vel[i * 3 + 1] = omega * x;
      PARTICLES.mass[i] = M_p / nCore;
      PARTICLES.matId[i] = i < 58 ? 0 : 1;
      PARTICLES.flags[i] = 0;
    }
    const mDeb = 0.02 * M_p;
    const mu = CONSTANTS.G * M_p;
    for (let j = 0; j < nDeb; j++) {
      const i = nCore + j;
      PARTICLES.mass[i] = mDeb / nDeb;
      PARTICLES.matId[i] = 1;
      PARTICLES.flags[i] = 1;
      if (mode === 'outer_clump') {
        if (j < 20) {
          // Tight self-bound satellite clump at 4.5 R_E (well outside a_R ~ 2.9 R_E)
          const r0 = 4.5 * R_p;
          const vc = Math.sqrt(mu / r0);
          const off = 2.0e5;
          const th = (j / 20) * Math.PI * 2;
          PARTICLES.pos[i * 3] = r0 + off * Math.cos(th);
          PARTICLES.pos[i * 3 + 1] = off * Math.sin(th);
          PARTICLES.pos[i * 3 + 2] = ((j % 3) - 1) * 5e4;
          PARTICLES.vel[i * 3] = 0; PARTICLES.vel[i * 3 + 1] = vc; PARTICLES.vel[i * 3 + 2] = 0;
        } else {
          const r0 = 3.6 * R_p;
          const vc = Math.sqrt(mu / r0);
          const ph = ((j - 20) / 20) * Math.PI * 2;
          PARTICLES.pos[i * 3] = r0 * Math.cos(ph); PARTICLES.pos[i * 3 + 1] = r0 * Math.sin(ph);
          PARTICLES.vel[i * 3] = -vc * Math.sin(ph); PARTICLES.vel[i * 3 + 1] = vc * Math.cos(ph);
        }
      } else if (mode === 'inner_ring') {
        // Circular ring strictly inside fluid Roche limit (1.8 R_E < 2.9 R_E)
        const r0 = 1.8 * R_p;
        const vc = Math.sqrt(mu / r0);
        const ph = (j / nDeb) * Math.PI * 2;
        PARTICLES.pos[i * 3] = r0 * Math.cos(ph); PARTICLES.pos[i * 3 + 1] = r0 * Math.sin(ph);
        PARTICLES.vel[i * 3] = -vc * Math.sin(ph); PARTICLES.vel[i * 3 + 1] = vc * Math.cos(ph);
      } else {
        // Eccentric infalling cloud at 3.5 R_E with small tangential speed (rPeri << R_p)
        const r0 = 3.5 * R_p;
        const ph = (j / nDeb) * Math.PI * 2;
        PARTICLES.pos[i * 3] = r0 * Math.cos(ph); PARTICLES.pos[i * 3 + 1] = r0 * Math.sin(ph);
        PARTICLES.vel[i * 3] = -1200 * Math.cos(ph) - 300 * Math.sin(ph);
        PARTICLES.vel[i * 3 + 1] = -1200 * Math.sin(ph) + 300 * Math.cos(ph);
      }
    }
    PARTICLES.spawnEnergy = 0; PARTICLES.spawnEnergyScale = 1e32;
    return PARTICLES.classifySettlement(st);
  };

  const sClump = buildSynthetic('outer_clump');
  assert.equal(sClump.moonFormed, true);
  assert.equal(sClump.moonStatus, 'clump_outside_roche');
  assert.ok(sClump.clumpCount >= 1);
  assert.ok(sClump.outerDiskPct > 1.0);
  const cmpClump = CLASSIFIER.compareWithParticles({ id: 'moon_forming', name: 'Moon-forming disk', reason: '' }, sClump);
  assert.equal(cmpClump.independentSimId, 'moon_forming');

  const sInner = buildSynthetic('inner_ring');
  assert.equal(sInner.moonFormed, false);
  assert.equal(sInner.moonStatus, 'inner_ring_only');
  assert.equal(sInner.outerDiskPct, 0);
  assert.ok(sInner.innerDiskPct > 1.0);

  const sInfall = buildSynthetic('infalling');
  assert.equal(sInfall.moonFormed, false);
  assert.equal(sInfall.diskPct, 0);
  assert.ok(sInfall.infallingPct > 1.0);

  table.add('disk_classifier_clump', `status=${sClump.moonStatus}, clumps=${sClump.clumpCount}, out=${sClump.outerDiskPct.toFixed(2)}%`, 'moonFormed=true', 'exact', 'PASS');
  table.add('disk_classifier_inner_ring', `status=${sInner.moonStatus}, in=${sInner.innerDiskPct.toFixed(2)}%, out=0%`, 'moonFormed=false', 'exact', 'PASS');
  table.add('disk_classifier_infalling', `disk=${sInfall.diskPct}%, infall=${sInfall.infallingPct.toFixed(2)}%`, 'disk=0%, moonFormed=false', 'exact', 'PASS');
});

test('7. Earth-Theia full run (N=1500, Barnes-Hut + rigid-core fast-forward) vs Canup (2004) & conservation', () => {
  PARTICLES.eosMode = 'tillotson';
  const cfg = buildPresetConfig(lab, 'earth_theia', { particleCount: 1500 });
  const st = PHYSICS.createInitialState(cfg);
  for (let i = 0; i < 2000 && !st.collided; i++) PHYSICS.stepVerlet(st);
  assert.equal(st.collided, true);
  COLLISION.beginContact(st, cfg);
  PARTICLES.workerFailed = true;
  for (let i = 0; i < 60 && st.phase !== 'AFTERMATH'; i++) {
    COLLISION.stepPostImpact(st, 0.15, 1);
  }
  const pr = st.particleResult || PARTICLES.classifySettlement(st);
  const cmp = CLASSIFIER.compareWithParticles(st.ruleOutcome, pr);
  const simHours = pr.simElapsedSec / 3600;
  const rocheFluidRE = pr.rocheFluidM / 6.371e6;

  assert.ok(simHours >= 24, `Expected >= 24 simulated hours, got ${simHours.toFixed(1)} h`);
  assert.equal(pr.gravityModel, 'barnes_hut_octree');
  assert.equal(pr.integratorPhase, 'nbody_fast');
  assert.ok(pr.momentumErrorPct < 0.1, `dP=${pr.momentumErrorPct}% >= 0.1%`);
  assert.ok(pr.angMomentumErrorPct < 1.0, `dL=${pr.angMomentumErrorPct}% >= 1.0%`);
  assert.ok(Math.abs(pr.energyErrorPct) < 2.0, `|dE|=${pr.energyErrorPct}% >= 2.0%`);
  assert.ok(rocheFluidRE > 2.0 && rocheFluidRE < 3.6, `Roche limit ${rocheFluidRE.toFixed(2)} R_E out of range`);
  assert.ok(pr.moonMassEstKg <= pr.diskMassKg + 1, 'Predicted moon mass must not exceed disk mass');
  assert.match(cmp.badgeText, /Agreement|Borderline/);

  extra.earthTheia = {
    N: 1500,
    simHours,
    ruleOutcome: st.ruleOutcome.id,
    comparisonBadge: cmp.badgeText,
    moonStatus: pr.moonStatus,
    moonFormed: pr.moonFormed,
    largestRemnantPct: pr.largestRemnantPct,
    secondRemnantPct: pr.secondRemnantPct,
    diskPct: pr.diskPct,
    innerDiskPct: pr.innerDiskPct,
    outerDiskPct: pr.outerDiskPct,
    infallingPct: pr.infallingPct,
    escapedPct: pr.escapedPct,
    diskMassLunar: pr.diskMassLunar,
    moonMassEstLunar: pr.moonMassEstLunar,
    diskIronPct: pr.diskIronPct,
    diskVaporPct: pr.diskVaporPct,
    rocheFluidRE,
    remnantRadiusRE: pr.remnantRadiusM / 6.371e6,
    remnantDensityKgM3: pr.remnantDensityKgM3,
    remnantSpinHours: pr.remnantSpinHours,
    clumpCount: pr.clumpCount,
    momentumErrorPct: pr.momentumErrorPct,
    angMomentumErrorPct: pr.angMomentumErrorPct,
    energyErrorPct: pr.energyErrorPct
  };
  table.add('earth_theia_1500_conservation', `dP=${pr.momentumErrorPct.toFixed(5)}%, dL=${pr.angMomentumErrorPct.toFixed(5)}%, dE=${pr.energyErrorPct.toFixed(3)}%`, 'dP<0.1%, dL<1%, |dE|<2%', 'conservation', 'PASS');
  table.add('earth_theia_1500_disk', `t=${simHours.toFixed(1)}h, M_D=${pr.diskMassLunar.toFixed(2)} M_L, M_M=${pr.moonMassEstLunar.toFixed(2)} M_L, Fe=${pr.diskIronPct.toFixed(1)}%, a_R=${rocheFluidRE.toFixed(2)} R_E, ${pr.moonStatus}`, 'Agreement, t>=24h', 'Canup 2004', 'PASS');
});
