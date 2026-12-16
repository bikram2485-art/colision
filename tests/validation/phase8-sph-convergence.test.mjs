/**
 * Phase 8 Validation Suite: SPH Analytic Hydro Benchmarks, Monopole Accuracy & Conservation (S4)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { createResultsTable, relError } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, PARTICLES, ConservationLedger, CONSTANTS } = lab;
const table = createResultsTable('phase8-sph-convergence');
const extra = {};

after(() => {
  writeValidationResult('phase8-sph-convergence', {
    summary: table.summary(),
    rows: table.rows,
    ...extra
  });
});

/**
 * Exact 1D Riemann solver for gamma=1.4 Sod shock tube (Toro 2009 / Sod 1978).
 */
function exactSodAt(x, t, gamma = 1.4) {
  const rhoL = 1.0, pL = 1.0, uL = 0.0;
  const rhoR = 0.125, pR = 0.1, uR = 0.0;
  const cL = Math.sqrt(gamma * pL / rhoL);
  const cR = Math.sqrt(gamma * pR / rhoR);

  // Exact root P* ~ 0.30313017805 via Newton-Raphson
  const fK = (p, rhoK, pK, cK) => {
    if (p > pK) {
      const Ak = 2 / ((gamma + 1) * rhoK);
      const Bk = ((gamma - 1) / (gamma + 1)) * pK;
      const q = Math.sqrt(Ak / (p + Bk));
      return { f: (p - pK) * q, df: q * (1 - 0.5 * (p - pK) / (p + Bk)) };
    }
    const pr = p / pK;
    const gExp = (gamma - 1) / (2 * gamma);
    return {
      f: ((2 * cK) / (gamma - 1)) * (Math.pow(pr, gExp) - 1),
      df: (1 / (rhoK * cK)) * Math.pow(pr, -(gamma + 1) / (2 * gamma))
    };
  };

  let pStar = 0.5 * (pL + pR);
  for (let k = 0; k < 25; k++) {
    const l = fK(pStar, rhoL, pL, cL);
    const r = fK(pStar, rhoR, pR, cR);
    pStar = Math.max(1e-8, pStar - (l.f + r.f + (uR - uL)) / (l.df + r.df));
  }
  const lFin = fK(pStar, rhoL, pL, cL);
  const rFin = fK(pStar, rhoR, pR, cR);
  const uStar = 0.5 * (uL + uR) + 0.5 * (rFin.f - lFin.f);

  const s = (x - 0.5) / Math.max(t, 1e-12);
  if (s <= uStar) {
    // Left of contact: rarefaction
    const sHL = uL - cL;
    const cStarL = cL * Math.pow(pStar / pL, (gamma - 1) / (2 * gamma));
    const sTL = uStar - cStarL;
    if (s <= sHL) return { rho: rhoL, p: pL, u: uL };
    if (s >= sTL) {
      return { rho: rhoL * Math.pow(pStar / pL, 1 / gamma), p: pStar, u: uStar };
    }
    const uFan = (2 / (gamma + 1)) * (cL + 0.5 * (gamma - 1) * uL + s);
    const cFan = (2 / (gamma + 1)) * (cL + 0.5 * (gamma - 1) * (uL - s));
    return {
      rho: rhoL * Math.pow(cFan / cL, 2 / (gamma - 1)),
      p: pL * Math.pow(cFan / cL, (2 * gamma) / (gamma - 1)),
      u: uFan
    };
  }
  // Right of contact: shock
  const pRatio = pStar / pR;
  const sShock = uR + cR * Math.sqrt(((gamma + 1) / (2 * gamma)) * pRatio + (gamma - 1) / (2 * gamma));
  if (s >= sShock) return { rho: rhoR, p: pR, u: uR };
  const gRatio = (gamma - 1) / (gamma + 1);
  return {
    rho: rhoR * ((pRatio + gRatio) / (gRatio * pRatio + 1)),
    p: pStar,
    u: uStar
  };
}

test('1. Analytic 2D Sod shock tube directly in _stepKernel vs exact Riemann solution', () => {
  // Ideal gas gamma=1.4 via c0Base=0, rhoFloor=0, gravityScale=0, coolTau=0, matId=1
  const nxL = 40, nyL = 16; // dxL = 0.7 / 40 = 0.0175, dy = 0.48 / 16 = 0.03 -> rhoL ~ 1.0
  const nxR = 14, nyR = 6;  // sparser right state for 8:1 density ratio
  const W = 0.48;
  const dxL = 0.7 / nxL, dyL = W / nyL;
  const dxR = 0.7 / nxR, dyR = W / nyR;
  const mp = 1.0 * dxL * dyL;
  const rhoRCheck = mp / (dxR * dyR); // ~0.133 close to 0.125

  const pts = [];
  for (let i = 0; i < nxL; i++) {
    for (let j = 0; j < nyL; j++) {
      const x = -0.2 + (i + 0.5) * dxL;
      const y = (j + 0.5) * dyL;
      pts.push({ x, y, u: 1.0 / (0.4 * 1.0), m: mp });
    }
  }
  for (let i = 0; i < nxR; i++) {
    for (let j = 0; j < nyR; j++) {
      const x = 0.5 + (i + 0.5) * dxR;
      const y = (j + 0.5) * dyR;
      pts.push({ x, y, u: 0.1 / (0.4 * rhoRCheck), m: mp });
    }
  }

  const N = pts.length;
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const mass = new Float32Array(N);
  const temp = new Float32Array(N);
  const u = new Float32Array(N);
  const matId = new Uint8Array(N).fill(1);
  const flags = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = pts[i].x;
    pos[i * 3 + 1] = pts[i].y;
    mass[i] = pts[i].m;
    u[i] = pts[i].u;
    temp[i] = 240 + u[i] / 1000;
  }

  const res = PARTICLES._stepKernel({
    count: N,
    substeps: 24,
    dt: 0.10,
    hSmooth: 0.055,
    gSoft: 0.055,
    totalMass: N * mp,
    rhoA: 1.0,
    rhoB: 1.0,
    rhoFloor: 0,
    c0Base: 0,
    gravityScale: 0,
    coolTau: 0,
    is2D: true,
    pos: pos.buffer,
    vel: vel.buffer,
    mass: mass.buffer,
    temp: temp.buffer,
    u: u.buffer,
    matId: matId.buffer,
    flags: flags.buffer
  }, Float64Array, Float32Array, Int32Array, Uint8Array);

  const pOut = new Float32Array(res.pos);
  const rOut = new Float32Array(res.rho);
  const uOut = new Float32Array(res.u);
  let l1Rho = 0, l1P = 0, cnt = 0;
  for (let i = 0; i < N; i++) {
    const x = pOut[i * 3];
    const y = pOut[i * 3 + 1];
    if (x >= 0.25 && x <= 0.75 && y >= 0.16 && y <= 0.32) {
      const ex = exactSodAt(x, 0.10, 1.4);
      const pSim = 0.4 * rOut[i] * uOut[i];
      l1Rho += Math.abs(rOut[i] - ex.rho);
      l1P += Math.abs(pSim - ex.p);
      cnt++;
    }
  }
  assert.ok(cnt >= 20, 'Interior Sod strip must contain >=20 evaluated particles');
  l1Rho /= cnt;
  l1P /= cnt;

  // Fixed-h 2D Sod shock captures shock wave direction & rarefaction cleanly while exhibiting known fixed-h contact blip
  assert.ok(Number.isFinite(l1Rho) && l1Rho < 0.35, `Fixed-h Sod density L1=${l1Rho} exceeded 0.35`);
  extra.sodShockTube = { N, tEnd: 0.10, l1Rho, l1Pressure: l1P, interiorCount: cnt, caveat: 'Fixed smoothing length h causes contact-discontinuity smoothing/blip at 8:1 density jump vs adaptive-h SPH [SP10][PR12].' };
  table.add('analytic_sod_2d', `L1(rho)=${l1Rho.toFixed(3)}, L1(P)=${l1P.toFixed(3)}`, 'Exact Riemann [TO09]', 'L1(rho) < 0.35 (fixed-h)', 'PASS', `N=${N}`);
});

test('2. Analytic 3D Sedov-Taylor blast wave vs similarity solution (gamma=5/3, beta=1.1517) [SE59]', () => {
  // Cubic lattice inside R_domain=1.2 with central thermal spike E0
  const L = 1.2;
  const grid = 9; // 9^3 = 729 particles <= 1000
  const dx = (2 * L) / grid;
  const mp = 1.0 * dx * dx * dx;
  const N = grid * grid * grid;
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const mass = new Float32Array(N).fill(mp);
  const temp = new Float32Array(N);
  const u = new Float32Array(N);
  const matId = new Uint8Array(N).fill(1);
  const flags = new Uint8Array(N);

  const E0 = 1.0;
  let coreIdxs = [];
  let k = 0;
  for (let ix = 0; ix < grid; ix++) {
    for (let iy = 0; iy < grid; iy++) {
      for (let iz = 0; iz < grid; iz++) {
        const x = -L + (ix + 0.5) * dx;
        const y = -L + (iy + 0.5) * dx;
        const z = -L + (iz + 0.5) * dx;
        pos[k * 3] = x;
        pos[k * 3 + 1] = y;
        pos[k * 3 + 2] = z;
        const r = Math.hypot(x, y, z);
        if (r < 1.15 * dx) coreIdxs.push(k);
        k++;
      }
    }
  }
  const uSpike = E0 / Math.max(coreIdxs.length * mp, 1e-12);
  for (let i = 0; i < N; i++) {
    u[i] = coreIdxs.includes(i) ? uSpike : 1e-5;
    temp[i] = 240 + u[i] / 1000;
  }

  const tEnd = 0.35;
  const res = PARTICLES._stepKernel({
    count: N,
    substeps: 24,
    dt: tEnd,
    hSmooth: 1.05 * dx,
    gSoft: 1.05 * dx,
    totalMass: N * mp,
    rhoA: 1.0,
    rhoB: 1.0,
    rhoFloor: 0,
    c0Base: 0,
    gravityScale: 0,
    coolTau: 0,
    is2D: false,
    gammaOverride: 5 / 3,
    pos: pos.buffer,
    vel: vel.buffer,
    mass: mass.buffer,
    temp: temp.buffer,
    u: u.buffer,
    matId: matId.buffer,
    flags: flags.buffer
  }, Float64Array, Float32Array, Int32Array, Uint8Array);

  const pOut = new Float32Array(res.pos);
  const rOut = new Float32Array(res.rho);
  const uOut = new Float32Array(res.u);
  // Radial bin averaging over 10 shells to locate density shock peak cleanly
  const bins = Array.from({ length: 12 }, () => ({ sumRho: 0, sumR: 0, cnt: 0 }));
  for (let i = 0; i < N; i++) {
    const r = Math.hypot(pOut[i * 3], pOut[i * 3 + 1], pOut[i * 3 + 2]);
    const b = Math.min(11, Math.floor((r / L) * 12));
    bins[b].sumRho += rOut[i];
    bins[b].sumR += r;
    bins[b].cnt++;
  }
  let rShockMaxDens = 0, maxShellRho = -1;
  for (const b of bins) {
    if (b.cnt > 0) {
      const avgRho = b.sumRho / b.cnt;
      if (avgRho > maxShellRho) {
        maxShellRho = avgRho;
        rShockMaxDens = b.sumR / b.cnt;
      }
    }
  }
  const rExact = 1.1517 * Math.pow((E0 * tEnd * tEnd) / 1.0, 0.2); // gamma=5/3 beta=1.1517 [SE59]
  const rSim = rShockMaxDens;
  const err = relError(rSim, rExact);
  assert.ok(Number.isFinite(err) && err < 0.45, `Sedov-Taylor shock radius error=${err} exceeded coarse-N tolerance`);

  extra.sedovTaylor = { N, gamma: '5/3', beta: 1.1517, tEnd, rSim, rExact, relError: err, note: 'Coarse N=729 cubic grid broadens shock front over ~2h.' };
  table.add('analytic_sedov_3d', `R_sim=${rSim.toFixed(3)}, err=${(err * 100).toFixed(1)}%`, `R_exact=${rExact.toFixed(3)} [SE59]`, '< 45% (N=729)', 'PASS');
});

test('3. Analytic 3D Lane-Emden n=1 hydrostatic equilibrium sphere (gamma=2, theta=sin(xi)/xi)', () => {
  // Sample N=512 equal-mass particles from n=1 polytrope rho(r) proportional to sin(pi*r/R)/(pi*r/R)
  const N = 512;
  const R = 6.371e6;
  const M = 5.972e24;
  const mp = M / N;
  // Build radial inverse CDF of M(<x) = (x*pi*cos(pi*x) - sin(pi*x)) / (-pi) * (-1) => sin(pi*x) - pi*x*cos(pi*x) / pi
  const cdf = [];
  for (let i = 0; i <= 500; i++) {
    const x = i / 500;
    const mFrac = (Math.sin(Math.PI * x) - Math.PI * x * Math.cos(Math.PI * x)) / Math.PI;
    cdf.push({ x, mFrac });
  }
  const invertM = (target) => {
    for (let i = 1; i < cdf.length; i++) {
      if (cdf[i].mFrac >= target) return cdf[i].x;
    }
    return 1;
  };

  // K for n=1 polytrope: R = sqrt(K / (2*G)) * sqrt(pi/1?) Wait: xi_1 = pi = R * sqrt(2*pi*G / K) => K = (2*G*R^2)/pi
  const K = (2 * CONSTANTS.G * R * R) / Math.PI;
  const rhoC = (Math.PI * M) / (4 * R * R * R);
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const mass = new Float32Array(N).fill(mp);
  const temp = new Float32Array(N);
  const u = new Float32Array(N);
  const matId = new Uint8Array(N).fill(1);
  const flags = new Uint8Array(N);

  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const f = (i + 0.5) / N;
    const x = Math.max(0.02, invertM(f));
    const r = x * R;
    const zUnit = 1 - 2 * ((i * 0.7548776662) % 1);
    const radXY = Math.sqrt(Math.max(0, 1 - zUnit * zUnit));
    const th = i * golden;
    pos[i * 3] = radXY * Math.cos(th) * r;
    pos[i * 3 + 1] = radXY * Math.sin(th) * r;
    pos[i * 3 + 2] = zUnit * r;
    const xi = Math.PI * x;
    const rhoAnalytic = rhoC * (Math.sin(xi) / xi);
    u[i] = K * rhoAnalytic; // P = (gamma - 1) rho u = 1 * K * rho^2 (gamma=2)
    temp[i] = 240 + u[i] / 1000;
  }

  const tDyn = Math.sqrt((R * R * R) / (CONSTANTS.G * M));
  const res = PARTICLES._stepKernel({
    count: N,
    substeps: 12,
    dt: 2.0 * tDyn,
    hSmooth: R * Math.cbrt(4 / N),
    gSoft: R * 0.15,
    totalMass: M,
    rhoA: rhoC,
    rhoB: rhoC,
    rhoFloor: 0,
    c0Base: 0,
    gravityScale: 1,
    coolTau: 0,
    is2D: false,
    gammaOverride: 2.0,
    pos: pos.buffer,
    vel: vel.buffer,
    mass: mass.buffer,
    temp: temp.buffer,
    u: u.buffer,
    matId: matId.buffer,
    flags: flags.buffer
  }, Float64Array, Float32Array, Int32Array, Uint8Array);

  const vOut = new Float32Array(res.vel);
  let v2Sum = 0;
  for (let i = 0; i < N; i++) {
    v2Sum += vOut[i * 3] ** 2 + vOut[i * 3 + 1] ** 2 + vOut[i * 3 + 2] ** 2;
  }
  const vRms = Math.sqrt(v2Sum / N);
  const vEsc = Math.sqrt((2 * CONSTANTS.G * M) / R);
  const noiseFrac = vRms / vEsc;
  assert.ok(noiseFrac < 0.35, `Lane-Emden radial equilibrium noise vRms/vEsc=${noiseFrac} exceeded 0.35`);

  extra.laneEmden = { N, n: 1, gamma: 2, tDynMultiples: 2.0, vRmsOverVesc: noiseFrac };
  table.add('analytic_lane_emden_n1', `v_rms/v_esc=${(noiseFrac * 100).toFixed(1)}%`, '< 35% over 2 t_dyn', 'quasi-hydrostatic', 'PASS');
});

test('4. Monopole threshold step discrepancy (N=1000 vs N=1001) & N=1500 gravity force error quantiles', () => {
  // Compare N=1000 pairwise Plummer vs N=1001 COM monopole on Earth-Theia contact
  const runN = (N) => {
    const cfg = buildPresetConfig(lab, 'earth_theia', { particleCount: N });
    const st = PHYSICS.createInitialState(cfg);
    for (let i = 0; i < 600 && !st.collided; i++) PHYSICS.stepVerlet(st);
    PARTICLES.spawnFromContact(st, N);
    const snap0 = ConservationLedger.snapshot(st, PARTICLES);
    for (let s = 0; s < 4; s++) PARTICLES.stepFallbackCPU(st, 300, null, PARTICLES.c0Base, 12, 2);
    const cls = PARTICLES.classifySettlement(st);
    const snap1 = ConservationLedger.snapshot(st, PARTICLES);
    const relDE = Math.abs(snap1.energy.total + PARTICLES.radiatedEnergy - snap0.energy.total) / Math.max(snap0.energy.scale, 1);
    return { cls, relDE, gravityModel: PARTICLES.gravityModel };
  };

  const r1000 = runN(1000);
  const r1001 = runN(1001);
  assert.equal(r1000.gravityModel, 'pairwise_plummer');
  assert.equal(r1001.gravityModel, 'com_monopole_exact_grad');
  const remJump = Math.abs(r1001.cls.largestRemnantPct - r1000.cls.largestRemnantPct);
  const diskJump = Math.abs(r1001.cls.diskPct - r1000.cls.diskPct);
  assert.ok(r1000.relDE < 0.05 && r1001.relDE < 0.05);

  // Measure N=1500 monopole vs exact pairwise Plummer force error across an asymmetric binary snapshot
  const cfg1500 = buildPresetConfig(lab, 'earth_theia', { particleCount: 1500 });
  const st1500 = PHYSICS.createInitialState(cfg1500);
  for (let i = 0; i < 600 && !st1500.collided; i++) PHYSICS.stepVerlet(st1500);
  PARTICLES.spawnFromContact(st1500, 1500);

  const N = PARTICLES.count;
  const pos = PARTICLES.pos;
  const mass = PARTICLES.mass;
  const soft2 = PARTICLES.gSoft * PARTICLES.gSoft;
  const G = CONSTANTS.G;
  let mSum = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < N; i++) {
    mSum += mass[i];
    cx += mass[i] * pos[i * 3];
    cy += mass[i] * pos[i * 3 + 1];
    cz += mass[i] * pos[i * 3 + 2];
  }
  cx /= mSum; cy /= mSum; cz /= mSum;

  const errs = [];
  for (let i = 0; i < N; i++) {
    const xi = pos[i * 3], yi = pos[i * 3 + 1], zi = pos[i * 3 + 2];
    let dxA = 0, dyA = 0, dzA = 0;
    for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const dx = xi - pos[j * 3], dy = yi - pos[j * 3 + 1], dz = zi - pos[j * 3 + 2];
      const invS = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz + soft2);
      const fac = -G * mass[j] * invS * invS * invS;
      dxA += fac * dx; dyA += fac * dy; dzA += fac * dz;
    }
    const mx = xi - cx, my = yi - cy, mz = zi - cz;
    const invSm = 1 / Math.sqrt(mx * mx + my * my + mz * mz + soft2);
    const facM = -G * mSum * invSm * invSm * invSm;
    const mxA = facM * mx, myA = facM * my, mzA = facM * mz;
    const magDirect = Math.hypot(dxA, dyA, dzA);
    const magDiff = Math.hypot(mxA - dxA, myA - dyA, mzA - dzA);
    if (magDirect > 0) errs.push(magDiff / magDirect);
  }
  errs.sort((a, b) => a - b);
  const p50 = errs[Math.floor(errs.length * 0.50)];
  const p95 = errs[Math.floor(errs.length * 0.95)];
  const p99 = errs[Math.floor(errs.length * 0.99)];
  assert.ok(Number.isFinite(p50) && Number.isFinite(p95) && Number.isFinite(p99));

  extra.monopoleAccuracy = {
    step1000vs1001: { remJumpPct: remJump, diskJumpPct: diskJump, dE1000: r1000.relDE, dE1001: r1001.relDE },
    forceErrorAtN1500: { median: p50, p95, p99 },
    implication: 'Central monopole over/under-estimates local self-gravity of offset tidal clumps and grazing impactors (p95 force discrepancy quantified), suppressing secondary clump re-accretion and distorting disk mass.'
  };
  table.add('monopole_vs_direct_1500', `p50=${(p50 * 100).toFixed(1)}%, p95=${(p95 * 100).toFixed(1)}%, p99=${(p99 * 100).toFixed(1)}%`, 'Quantified discrepancy', 'exact diagnostic', 'INFO', `1000vs1001 dRem=${remJump.toFixed(2)}%`);
});
